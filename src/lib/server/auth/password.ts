import bcrypt from "bcryptjs";
import { checkPassword, ipRateLimitKey, normalizeEmail } from "@/lib/domain/auth-rules";
import { db } from "../db";
import { generateToken, sha256 } from "../crypto";
import { getAppUrl } from "../env";
import { passwordChangedEmail, passwordResetEmail, sendMail } from "../mail";
import { hitRateLimit, LIMITS, resetRateLimit } from "./rate-limit";
import { logSecurityEvent } from "./security-events";
import { revokeAllSessions, type ClientMeta } from "./sessions";

/**
 * Mot de passe oublié (lien par email, 1 h, usage unique) et changement de mot de passe depuis
 * « Mon compte ». La demande ne révèle jamais si un compte existe.
 */
export const RESET_CONFIRMATION = "Si un compte existe pour cette adresse, un email vient d'être envoyé.";
export const RESET_INVALID = "Lien invalide ou expiré. Refaites une demande.";
export const CURRENT_PASSWORD_WRONG = "Mot de passe actuel incorrect.";
export const SAME_PASSWORD = "Le nouveau mot de passe doit être différent de l'actuel.";
const TOO_MANY = "Trop de tentatives, réessayez dans quelques minutes.";
export const RESET_TTL_MS = 60 * 60 * 1000;
const BCRYPT_COST = 12;

type Result = { ok: true } | { ok: false; error: string };

async function safeSend(to: string, template: { subject: string; text: string; html: string }) {
  try {
    await sendMail({ to, ...template });
  } catch (err) {
    console.error("[password] échec de l'envoi d'un email", err);
  }
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Travail différé d'une demande de réinitialisation : ne lève jamais d'exception. */
export type DeferredResetWork = () => Promise<void>;

/**
 * Ne révèle rien : l'appelant affiche toujours `RESET_CONFIRMATION`. Sur le chemin de la requête,
 * seulement ce qui coûte autant que le compte existe ou non : les limites `resetIp` puis
 * `resetEmail` (réservées AVANT toute recherche du compte) et la recherche du compte.
 * L'insertion du jeton, l'envoi de l'email et la journalisation sont renvoyés dans `deferred`,
 * à exécuter après la réponse (`after()` dans l'action) ; les tests l'attendent directement.
 */
export async function requestPasswordReset(
  email: string,
  meta: ClientMeta,
  now: Date = new Date(),
): Promise<{ deferred: DeferredResetWork }> {
  const normalized = normalizeEmail(email);
  const rateLimited = (key: "ip" | "email") => ({
    deferred: guard(() => logSecurityEvent("RATE_LIMITED", { meta, metadata: { action: "password_reset", key } })),
  });
  if (meta.ip) {
    const [ipLimit, ipWindow] = LIMITS.resetIp;
    const byIp = await hitRateLimit(`reset:ip:${ipRateLimitKey(meta.ip)}`, ipLimit, ipWindow, now);
    if (!byIp.allowed) return rateLimited("ip");
  }
  const [emailLimit, emailWindow] = LIMITS.resetEmail;
  const byEmail = await hitRateLimit(`reset:email:${normalized}`, emailLimit, emailWindow, now);
  if (!byEmail.allowed) return rateLimited("email");

  const user = await db.user.findUnique({ where: { email: normalized }, select: { id: true, email: true, disabledAt: true } });
  const eligible = !!user && !user.disabledAt;

  return {
    deferred: guard(async () => {
      if (user && eligible) {
        const token = generateToken();
        await db.passwordResetToken.create({
          data: { userId: user.id, tokenHash: sha256(token), createdAt: now, expiresAt: new Date(now.getTime() + RESET_TTL_MS) },
        });
        await sendMail({ to: user.email, ...passwordResetEmail({ link: `${getAppUrl()}/mot-de-passe/nouveau/${token}` }) });
      }
      await logSecurityEvent("PASSWORD_RESET_REQUESTED", {
        userId: user?.id,
        meta,
        metadata: user ? (eligible ? { sent: true } : { sent: false, reason: "disabled" }) : { sent: false },
      });
    }),
  };
}

/** Enveloppe le travail différé : toute erreur est journalisée (message seul), jamais propagée. */
function guard(work: () => Promise<void>): DeferredResetWork {
  return async () => {
    try {
      await work();
    } catch (err) {
      console.error(`[password] échec du traitement différé de la demande de réinitialisation : ${errorMessage(err)}`);
    }
  };
}

class InvalidReset extends Error {}

/**
 * Nouveau mot de passe à partir d'un lien. Le jeton est consommé de façon conditionnelle dans la
 * transaction (une seule utilisation possible, même en parallèle) ; un mot de passe refusé par la
 * politique ne consomme pas le jeton.
 */
export async function resetPassword(
  token: string,
  newPassword: string,
  meta: ClientMeta,
  now: Date = new Date(),
): Promise<Result> {
  const invalid: Result = { ok: false, error: RESET_INVALID };
  if (!token) return invalid;
  const tokenHash = sha256(token);
  const pre = await db.passwordResetToken.findFirst({
    where: { tokenHash, usedAt: null, expiresAt: { gt: now } },
    include: { user: { select: { id: true, email: true, disabledAt: true } } },
  });
  if (!pre || pre.user.disabledAt) return invalid;

  const pw = checkPassword(newPassword, pre.user.email);
  if (!pw.ok) return { ok: false, error: pw.reason };
  const passwordHash = await bcrypt.hash(newPassword, BCRYPT_COST);
  const userId = pre.user.id;

  try {
    await db.$transaction(async (tx) => {
      const consumed = await tx.passwordResetToken.updateMany({
        where: { tokenHash, usedAt: null, expiresAt: { gt: now } },
        data: { usedAt: now },
      });
      if (consumed.count !== 1) throw new InvalidReset();
      const updated = await tx.user.updateMany({
        where: { id: userId, disabledAt: null },
        data: { passwordHash, passwordChangedAt: now },
      });
      if (updated.count !== 1) throw new InvalidReset();
      // Les autres liens encore valables de l'utilisateur deviennent inutilisables.
      await tx.passwordResetToken.updateMany({ where: { userId, usedAt: null }, data: { usedAt: now } });
      await revokeAllSessions(userId, undefined, now, tx);
    });
  } catch (err) {
    if (err instanceof InvalidReset) return invalid;
    throw err;
  }

  // Connexion possible aussitôt (la 2FA reste exigée).
  await resetRateLimit(`login:email:${normalizeEmail(pre.user.email)}`);
  await safeSend(pre.user.email, passwordChangedEmail());
  await logSecurityEvent("PASSWORD_RESET", { userId, meta });
  return { ok: true };
}

/**
 * Changement depuis « Mon compte » (session 2FA validée, contrôlée par l'appelant). Chaque essai
 * est réservé sur `pwchange:user:<id>` avant la vérification du mot de passe actuel ; remise à
 * zéro dès que le mot de passe actuel est vérifié (même si le nouveau est ensuite refusé). Les autres sessions sont révoquées, pas la courante.
 */
export async function changePassword(userId: string, sessionId: string, current: string, next: string): Promise<Result> {
  const user = await db.user.findUnique({ where: { id: userId }, select: { email: true, passwordHash: true, disabledAt: true } });
  if (!user || user.disabledAt) return { ok: false, error: CURRENT_PASSWORD_WRONG };

  const key = `pwchange:user:${userId}`;
  const [limit, windowSeconds] = LIMITS.loginEmail;
  const hit = await hitRateLimit(key, limit, windowSeconds);
  if (!hit.allowed) {
    await logSecurityEvent("RATE_LIMITED", { userId, metadata: { action: "password_change" } });
    return { ok: false, error: TOO_MANY };
  }

  if (!(await bcrypt.compare(current, user.passwordHash))) return { ok: false, error: CURRENT_PASSWORD_WRONG };
  // Identité prouvée : un nouveau mot de passe refusé par la politique ne doit pas bloquer l'utilisateur.
  await resetRateLimit(key);
  if (next === current) return { ok: false, error: SAME_PASSWORD };
  const pw = checkPassword(next, user.email);
  if (!pw.ok) return { ok: false, error: pw.reason };

  const now = new Date();
  const passwordHash = await bcrypt.hash(next, BCRYPT_COST);
  await db.$transaction(async (tx) => {
    await tx.user.update({ where: { id: userId }, data: { passwordHash, passwordChangedAt: now } });
    // Un lien de réinitialisation demandé avant le changement ne sert plus.
    await tx.passwordResetToken.updateMany({ where: { userId, usedAt: null }, data: { usedAt: now } });
    await revokeAllSessions(userId, sessionId, now, tx);
  });
  await safeSend(user.email, passwordChangedEmail());
  await logSecurityEvent("PASSWORD_CHANGED", { userId });
  return { ok: true };
}
