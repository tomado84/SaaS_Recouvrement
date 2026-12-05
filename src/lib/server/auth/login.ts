import bcrypt from "bcryptjs";
import { db } from "../db";
import { decrypt, encrypt, sha256 } from "../crypto";
import { mfaLockedEmail, sendMail } from "../mail";
import { generateBackupCodes, ipRateLimitKey, normalizeBackupCode, normalizeEmail } from "@/lib/domain/auth-rules";
import { hitRateLimit, LIMITS, resetRateLimit } from "./rate-limit";
import { logSecurityEvent } from "./security-events";
import { revokeSession, type ClientMeta } from "./sessions";
import { generateTotpSecret, totpQrDataUrl, totpUri, verifyTotp } from "./totp";

/**
 * Parcours de connexion : mot de passe, puis second facteur (TOTP ou code de secours),
 * ou enrôlement TOTP pour un compte qui n'en a pas encore.
 * Les messages ne révèlent jamais si un compte existe.
 */
export const LOGIN_ERROR = "Email ou mot de passe invalide.";
const TOO_MANY = " Trop de tentatives, réessayez dans quelques minutes.";
const MFA_ERROR = "Code invalide.";
const MFA_LOCKED = `${MFA_ERROR}${TOO_MANY}`;
export const MFA_ALREADY_VERIFIED = "La double authentification est déjà validée pour cette session.";
const MFA_SESSION_REVOKED = "Trop de codes erronés : la session a été fermée. Reconnectez-vous.";
export const MFA_MAX_ATTEMPTS_PER_SESSION = 5;

// Empreinte bcrypt (coût 12, comme les vrais comptes) comparée quand l'email est inconnu,
// pour que le temps de réponse ne révèle pas l'existence du compte. Empreinte fixe d'un mot de passe
// jetable : aucun compte ne l'utilise et elle ne protège rien.
const DUMMY_HASH = "$2b$12$F32wWAduUCBv6Q9C37uPveyRhRnJu6NnRzEddtJ5yrHrMbbXMg8G.";

export async function checkCredentials(
  email: string,
  password: string,
  meta: ClientMeta,
): Promise<{ ok: true; userId: string; needsEnrollment: boolean } | { ok: false; error: string }> {
  const normalized = normalizeEmail(email);
  const emailKey = `login:email:${normalized}`;
  const ipKey = meta.ip ? `login:ip:${ipRateLimitKey(meta.ip)}` : null;
  const [emailLimit, emailWindow] = LIMITS.loginEmail;
  const [ipLimit, ipWindow] = LIMITS.loginIp;

  const user = await db.user.findUnique({
    where: { email: normalized },
    select: { id: true, passwordHash: true, totpEnabledAt: true, disabledAt: true },
  });

  // Réservation AVANT la vérification : chaque tentative est comptée de façon atomique, si bien que
  // des requêtes parallèles ne peuvent pas dépasser la limite (pas de « vérifier puis agir »).
  // La clé IP passe en premier : une IP déjà bloquée n'entame pas le compteur de l'email visé.
  const byIp = ipKey ? await hitRateLimit(ipKey, ipLimit, ipWindow) : { allowed: true };
  const byEmail = byIp.allowed ? await hitRateLimit(emailKey, emailLimit, emailWindow) : { allowed: false };
  if (!byIp.allowed || !byEmail.allowed) {
    await logSecurityEvent("RATE_LIMITED", { userId: user?.id, meta, metadata: { action: "login" } });
    return { ok: false, error: `${LOGIN_ERROR}${TOO_MANY}` };
  }

  const match = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !match || user.disabledAt) {
    await logSecurityEvent("LOGIN_FAILED", {
      userId: user?.id,
      meta,
      metadata: { reason: !user ? "unknown_email" : !match ? "bad_password" : "disabled" },
    });
    return { ok: false, error: LOGIN_ERROR };
  }

  await resetRateLimit(emailKey);
  if (user.totpEnabledAt === null) {
    // Nouvelle connexion d'un compte sans 2FA : un secret en attente (affiché lors d'une connexion
    // précédente, peut-être par un tiers qui connaît le mot de passe) est abandonné. Il n'est réutilisé
    // qu'à l'intérieur d'une même connexion (rechargement de la page d'enrôlement).
    await db.user.updateMany({ where: { id: user.id, totpEnabledAt: null }, data: { totpSecretEnc: null, totpLastStep: null } });
  }
  await logSecurityEvent("LOGIN_SUCCESS", { userId: user.id, meta });
  return { ok: true, userId: user.id, needsEnrollment: user.totpEnabledAt === null };
}

async function sendMfaLockedAlert(email: string) {
  try {
    await sendMail({ to: email, ...mfaLockedEmail() });
  } catch (err) {
    console.error("[login] échec de l'envoi de l'alerte de blocage 2FA", err);
  }
}

/**
 * Second facteur. Chaque essai est RÉSERVÉ avant la vérification du code (compteur de la session
 * puis compteur du compte, tous deux atomiques) : des requêtes parallèles ne peuvent pas obtenir
 * plus de 5 vérifications par session ni plus de 10 par heure et par compte.
 */
export async function verifySecondFactor(
  sessionId: string,
  userId: string,
  code: string,
  meta: ClientMeta,
): Promise<{ ok: true } | { ok: false; error: string; sessionRevoked: boolean }> {
  const now = new Date();
  const session = await db.session.findUnique({ where: { id: sessionId } });
  if (!session || session.userId !== userId) return { ok: false, error: MFA_ERROR, sessionRevoked: false };
  // Session déjà validée : aucun essai ne doit être consommé ni aucun code de secours dépensé.
  if (session.mfaVerifiedAt) return { ok: false, error: MFA_ALREADY_VERIFIED, sessionRevoked: false };
  if (session.revokedAt || now.getTime() >= session.expiresAt.getTime()) {
    return { ok: false, error: MFA_SESSION_REVOKED, sessionRevoked: true };
  }
  const user = await db.user.findUnique({ where: { id: userId } });
  if (!user || user.disabledAt || !user.totpEnabledAt || !user.totpSecretEnc) {
    return { ok: false, error: MFA_ERROR, sessionRevoked: false };
  }

  // (a) Réserve un essai sur la session (au plus 5) ; RETURNING donne le rang de cet essai.
  const reserved = await db.$queryRaw<{ mfaAttempts: number }[]>`
    UPDATE "Session" SET "mfaAttempts" = "mfaAttempts" + 1
    WHERE "id" = ${sessionId} AND "userId" = ${userId} AND "revokedAt" IS NULL
      AND "mfaAttempts" < ${MFA_MAX_ATTEMPTS_PER_SESSION}
    RETURNING "mfaAttempts"`;
  if (reserved.length === 0) {
    await revokeSession(sessionId, now);
    return { ok: false, error: MFA_SESSION_REVOKED, sessionRevoked: true };
  }
  const attempt = reserved[0].mfaAttempts;
  const lastAttempt = attempt >= MFA_MAX_ATTEMPTS_PER_SESSION;

  const fail = async (error: string): Promise<{ ok: false; error: string; sessionRevoked: boolean }> => {
    if (lastAttempt) {
      await revokeSession(sessionId, now);
      await logSecurityEvent("SESSION_REVOKED", { userId, meta, metadata: { reason: "mfa_attempts" } });
      return { ok: false, error: MFA_SESSION_REVOKED, sessionRevoked: true };
    }
    return { ok: false, error, sessionRevoked: false };
  };

  // (b) Réserve un essai sur le compte (10 par heure).
  const mfaKey = `mfa:user:${userId}`;
  const [mfaLimit, mfaWindow] = LIMITS.mfaUser;
  const byUser = await hitRateLimit(mfaKey, mfaLimit, mfaWindow);
  if (!byUser.allowed) {
    await logSecurityEvent("RATE_LIMITED", { userId, meta, metadata: { action: "mfa" } });
    return fail(MFA_LOCKED);
  }

  // (c) Vérification du code. TOTP : anti-rejeu par mise à jour conditionnelle de totpLastStep.
  let method: "totp" | "backup_code" | null = null;
  const totp = verifyTotp(decrypt(user.totpSecretEnc), code, user.totpLastStep, now);
  if (totp.ok) {
    const updated = await db.user.updateMany({
      where: { id: userId, OR: [{ totpLastStep: null }, { totpLastStep: { lt: totp.step } }] },
      data: { totpLastStep: totp.step },
    });
    if (updated.count === 1) method = "totp";
  } else {
    // Code de secours non utilisé, marqué utilisé de façon atomique.
    const backup = await db.backupCode.findFirst({
      where: { userId, usedAt: null, codeHash: sha256(normalizeBackupCode(code)) },
      select: { id: true },
    });
    if (backup) {
      const used = await db.backupCode.updateMany({ where: { id: backup.id, usedAt: null }, data: { usedAt: now } });
      if (used.count === 1) method = "backup_code";
    }
  }

  // (d) Succès : remise à zéro du compteur du compte. Échec : l'essai est déjà compté.
  if (method) {
    await resetRateLimit(mfaKey);
    if (method === "backup_code") await logSecurityEvent("BACKUP_CODE_USED", { userId, meta });
    await logSecurityEvent("MFA_SUCCESS", { userId, meta, metadata: { method } });
    return { ok: true };
  }
  await logSecurityEvent("MFA_FAILED", { userId, meta, metadata: { sessionAttempts: attempt } });
  // L'essai qui a pris exactement la dernière place (rang unique) et a échoué bloque le compte :
  // un seul email d'alerte par blocage.
  if (byUser.count === mfaLimit) await sendMfaLockedAlert(user.email);
  return fail(byUser.count >= mfaLimit ? MFA_LOCKED : MFA_ERROR);
}

/**
 * Démarre l'enrôlement : génère un secret, le stocke chiffré (`totpEnabledAt` reste null tant que
 * l'utilisateur n'a pas confirmé un code). Un secret déjà en attente est réutilisé : recharger la page
 * après avoir scanné le QR code ne doit pas rendre l'application d'authentification inutilisable.
 * Refusé si la 2FA est déjà activée : sinon, connaître le mot de passe suffirait à enregistrer un
 * nouvel authentificateur et à contourner la 2FA.
 */
export async function beginEnrollment(userId: string): Promise<{ secret: string; qrDataUrl: string; uri: string }> {
  const user = await db.user.findUnique({ where: { id: userId }, select: { email: true, disabledAt: true } });
  if (!user || user.disabledAt) throw new Error("Compte introuvable");
  // Écriture conditionnelle (aucun secret en attente) : deux onglets ouverts en même temps finissent
  // par afficher le même secret.
  const fresh = generateTotpSecret();
  const created = await db.user.updateMany({
    where: { id: userId, totpEnabledAt: null, totpSecretEnc: null },
    data: { totpSecretEnc: encrypt(fresh), totpLastStep: null },
  });
  let secret = fresh;
  if (created.count !== 1) {
    const current = await db.user.findUnique({ where: { id: userId }, select: { totpEnabledAt: true, totpSecretEnc: true } });
    if (!current || current.totpEnabledAt || !current.totpSecretEnc) throw new Error("La double authentification est déjà activée");
    secret = decrypt(current.totpSecretEnc);
  }
  const uri = totpUri(secret, user.email);
  return { secret, qrDataUrl: await totpQrDataUrl(uri), uri };
}

function hashBackupCodes(userId: string, codes: string[]) {
  return codes.map((code) => ({ userId, codeHash: sha256(normalizeBackupCode(code)) }));
}

export async function confirmEnrollment(
  userId: string,
  code: string,
): Promise<{ ok: true; backupCodes: string[] } | { ok: false; error: string }> {
  const user = await db.user.findUnique({ where: { id: userId } });
  if (!user || user.disabledAt || user.totpEnabledAt || !user.totpSecretEnc) {
    return { ok: false, error: "Aucun enrôlement en cours. Rechargez la page." };
  }
  const totp = verifyTotp(decrypt(user.totpSecretEnc), code, null);
  if (!totp.ok) return { ok: false, error: MFA_ERROR };

  const backupCodes = generateBackupCodes();
  const enrolled = await db.$transaction(async (tx) => {
    // Conditionnel : ni déjà activé, ni secret remplacé entre-temps par un autre onglet.
    const updated = await tx.user.updateMany({
      where: { id: userId, totpEnabledAt: null, totpSecretEnc: user.totpSecretEnc },
      data: { totpEnabledAt: new Date(), totpLastStep: totp.step },
    });
    if (updated.count !== 1) return false;
    await tx.backupCode.deleteMany({ where: { userId } });
    await tx.backupCode.createMany({ data: hashBackupCodes(userId, backupCodes) });
    return true;
  });
  if (!enrolled) return { ok: false, error: "Aucun enrôlement en cours. Rechargez la page." };
  await logSecurityEvent("MFA_ENROLLED", { userId });
  return { ok: true, backupCodes };
}

/** Remplace tous les codes de secours (les anciens deviennent inutilisables) ; renvoie les nouveaux en clair, une seule fois. */
export async function regenerateBackupCodes(userId: string): Promise<string[]> {
  const user = await db.user.findUnique({ where: { id: userId }, select: { totpEnabledAt: true } });
  if (!user?.totpEnabledAt) throw new Error("La double authentification n'est pas activée");
  const codes = generateBackupCodes();
  await db.$transaction([
    db.backupCode.deleteMany({ where: { userId } }),
    db.backupCode.createMany({ data: hashBackupCodes(userId, codes) }),
  ]);
  await logSecurityEvent("BACKUP_CODES_REGENERATED", { userId });
  return codes;
}
