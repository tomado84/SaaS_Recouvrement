import "dotenv/config";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/server/db";
import { sha256 } from "@/lib/server/crypto";
import {
  createSessionRecord,
  findSession,
  markMfaVerifiedAndRotate,
  revokeSession,
  wasRotatedByMfa,
} from "@/lib/server/auth/sessions";
import { currentTotp } from "@/lib/server/auth/totp";
import { hitRateLimit, LIMITS } from "@/lib/server/auth/rate-limit";
import { normalizeBackupCode } from "@/lib/domain/auth-rules";
import {
  beginEnrollment,
  checkCredentials,
  confirmEnrollment,
  enrollmentSecret,
  MFA_ALREADY_VERIFIED,
  regenerateBackupCodes,
  verifySecondFactor,
} from "@/lib/server/auth/login";
import { cleanupTestData, createTestUser } from "./helpers/factories";

// Envoi d'email observable (pas de console ni d'appel Brevo pendant les tests).
const sent = vi.hoisted(() => ({ mails: [] as { to: string; subject: string }[] }));
vi.mock("@/lib/server/mail", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/server/mail")>()),
  sendMail: async (msg: { to: string; subject: string }) => {
    sent.mails.push({ to: msg.to, subject: msg.subject });
  },
}));

const hasDb = !!process.env.DATABASE_URL;
const GENERIC = "Email ou mot de passe invalide.";

// Une IP différente par appel : le compteur par IP ne déborde pas d'un test à l'autre.
const usedIps: string[] = [];
function freshMeta() {
  const n = usedIps.length;
  const ip = `10.${Math.floor(Math.random() * 250) + 1}.${Math.floor(n / 250)}.${(n % 250) + 1}`;
  usedIps.push(ip);
  return { ip, userAgent: "vitest" };
}

/** Un code à 6 chiffres qui n'est valide ni au pas courant ni aux pas voisins. */
function wrongCode(secret: string): string {
  const now = Date.now();
  const valid = new Set([-30_000, 0, 30_000].map((d) => currentTotp(secret, new Date(now + d))));
  for (let i = 0; ; i++) {
    const c = String(i).padStart(6, "0");
    if (!valid.has(c)) return c;
  }
}

const randomHex = () => Math.floor(Math.random() * 0xffff).toString(16);

async function events(userId: string, type: string) {
  return db.securityEvent.count({ where: { userId, type } });
}

describe.skipIf(!hasDb)("connexion en deux étapes", () => {
  beforeEach(() => {
    sent.mails = [];
  });

  afterAll(async () => {
    await db.rateLimit.deleteMany({ where: { key: { in: usedIps.map((ip) => `login:ip:${ip}`) } } });
    await cleanupTestData();
    await db.$disconnect();
  });

  describe("checkCredentials", () => {
    it("bon mot de passe : ok, needsEnrollment vrai sans TOTP, faux avec TOTP", async () => {
      const a = await createTestUser();
      const ra = await checkCredentials(a.user.email, a.password, freshMeta());
      expect(ra).toEqual({ ok: true, userId: a.user.id, needsEnrollment: true });
      const b = await createTestUser({ withTotp: true });
      const rb = await checkCredentials(b.user.email, b.password, freshMeta());
      expect(rb).toEqual({ ok: true, userId: b.user.id, needsEnrollment: false });
      expect(await events(a.user.id, "LOGIN_SUCCESS")).toBe(1);
    });

    it("mauvais mot de passe et email inconnu : même message exact", async () => {
      const { user } = await createTestUser();
      const wrong = await checkCredentials(user.email, "pas-le-bon-mot-de-passe", freshMeta());
      const unknown = await checkCredentials("personne-123@test.invalid", "pas-le-bon-mot-de-passe", freshMeta());
      expect(wrong).toEqual({ ok: false, error: GENERIC });
      expect(unknown).toEqual({ ok: false, error: GENERIC });
      expect(await events(user.id, "LOGIN_FAILED")).toBe(1);
    });

    it("l'email avec majuscules et espaces retrouve le compte", async () => {
      const { user, password } = await createTestUser();
      const r = await checkCredentials(`  ${user.email.toUpperCase()} `, password, freshMeta());
      expect(r).toMatchObject({ ok: true, userId: user.id });
    });

    it("un compte désactivé est refusé avec le message générique, même avec le bon mot de passe", async () => {
      const { user, password } = await createTestUser();
      await db.user.update({ where: { id: user.id }, data: { disabledAt: new Date() } });
      expect(await checkCredentials(user.email, password, freshMeta())).toEqual({ ok: false, error: GENERIC });
    });

    it("6e tentative après 5 échecs en 15 min sur le même email : refusée même avec le bon mot de passe", async () => {
      const { user, password } = await createTestUser();
      for (let i = 0; i < 5; i++) {
        expect(await checkCredentials(user.email, "mauvais-mot-de-passe", freshMeta())).toEqual({ ok: false, error: GENERIC });
      }
      const blocked = await checkCredentials(`  ${user.email.toUpperCase()}`, password, freshMeta());
      expect(blocked.ok).toBe(false);
      if (!blocked.ok) {
        expect(blocked.error).toContain(GENERIC);
        expect(blocked.error).toContain("Trop de tentatives");
      }
      expect(await events(user.id, "RATE_LIMITED")).toBeGreaterThanOrEqual(1);
    });

    it("une connexion réussie remet à zéro le compteur de l'email", async () => {
      const { user, password } = await createTestUser();
      for (let i = 0; i < 4; i++) await checkCredentials(user.email, "mauvais-mot-de-passe", freshMeta());
      expect((await checkCredentials(user.email, password, freshMeta())).ok).toBe(true);
      for (let i = 0; i < 4; i++) await checkCredentials(user.email, "mauvais-mot-de-passe", freshMeta());
      expect((await checkCredentials(user.email, password, freshMeta())).ok).toBe(true);
    });

    it("20 mauvais mots de passe en parallèle sur un email : au plus 5 vérifications", async () => {
      const { user, password } = await createTestUser();
      const results = await Promise.all(
        Array.from({ length: 20 }, () => checkCredentials(user.email, "mauvais-mot-de-passe", freshMeta())),
      );
      expect(results.filter((r) => !r.ok && r.error === GENERIC)).toHaveLength(5);
      expect(await events(user.id, "LOGIN_FAILED")).toBe(5);
      const after = await checkCredentials(user.email, password, freshMeta());
      expect(after.ok).toBe(false);
    });

    it("une IP qui a atteint sa limite est refusée même avec le bon mot de passe", async () => {
      const { user, password } = await createTestUser();
      const meta = freshMeta();
      const [limit, window] = LIMITS.loginIp;
      for (let i = 0; i < limit; i++) await hitRateLimit(`login:ip:${meta.ip}`, limit, window);
      const r = await checkCredentials(user.email, password, meta);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toContain("Trop de tentatives");
    });

    it("IPv6 : les adresses d'un même /64 partagent le compteur par IP", async () => {
      const { user, password } = await createTestUser();
      const prefix = `2001:db8:${randomHex()}:${randomHex()}`;
      const key = `login:ip:${prefix}::/64`;
      const [limit, window] = LIMITS.loginIp;
      try {
        for (let i = 0; i < limit; i++) await hitRateLimit(key, limit, window);
        const r = await checkCredentials(user.email, password, { ip: `${prefix}:1:2:3:4`, userAgent: "vitest" });
        expect(r.ok).toBe(false);
        if (!r.ok) expect(r.error).toContain("Trop de tentatives");
      } finally {
        await db.rateLimit.deleteMany({ where: { key } });
      }
    });

    it("compte existant avec un mot de passe de plus de 72 octets : la connexion fonctionne toujours", async () => {
      const long = "Phrase-de-passe-tres-longue-".repeat(4); // 112 caractères, créé avant la limite
      const { user } = await createTestUser({ password: long });
      expect(await checkCredentials(user.email, long, freshMeta())).toMatchObject({ ok: true });
    });

    it("une IP déjà bloquée n'entame pas le compteur de l'email visé (clé IP vérifiée d'abord)", async () => {
      const { user, password } = await createTestUser();
      const meta = freshMeta();
      const [limit, window] = LIMITS.loginIp;
      for (let i = 0; i < limit; i++) await hitRateLimit(`login:ip:${meta.ip}`, limit, window);
      for (let i = 0; i < 6; i++) expect((await checkCredentials(user.email, "mauvais-mot-de-passe", meta)).ok).toBe(false);
      expect(await db.rateLimit.findUnique({ where: { key: `login:email:${user.email}` } })).toBeNull();
      // Depuis une autre IP, le titulaire se connecte normalement.
      expect((await checkCredentials(user.email, password, freshMeta())).ok).toBe(true);
    });

    it("IP inconnue : pas de clé IP, la limite par email s'applique", async () => {
      const { user, password } = await createTestUser();
      const noIp = { userAgent: "vitest" };
      expect(await checkCredentials(user.email, password, noIp)).toMatchObject({ ok: true });
      for (let i = 0; i < 5; i++) await checkCredentials(user.email, "mauvais-mot-de-passe", noIp);
      const blocked = await checkCredentials(user.email, password, noIp);
      expect(blocked.ok).toBe(false);
      if (!blocked.ok) expect(blocked.error).toContain("Trop de tentatives");
      expect(await db.rateLimit.count({ where: { key: { startsWith: "login:ip:undefined" } } })).toBe(0);
      const rows = await db.securityEvent.findMany({ where: { userId: user.id } });
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.every((r) => r.ip === null)).toBe(true);
    });
  });

  describe("verifySecondFactor", () => {
    it("refuse une session déjà validée, sans consommer d'essai ni de code de secours", async () => {
      const { user, totpSecret } = await createTestUser({ withTotp: true });
      const [backup] = await regenerateBackupCodes(user.id);
      const s = await createSessionRecord(user.id, {});
      await db.session.update({ where: { id: s.sessionId }, data: { mfaVerifiedAt: new Date() } });
      for (const code of [currentTotp(totpSecret!), backup]) {
        expect(await verifySecondFactor(s.sessionId, user.id, code, freshMeta())).toEqual({
          ok: false,
          error: MFA_ALREADY_VERIFIED,
          sessionRevoked: false,
        });
      }
      expect((await db.session.findUniqueOrThrow({ where: { id: s.sessionId } })).mfaAttempts).toBe(0);
      expect(await db.backupCode.count({ where: { userId: user.id, usedAt: { not: null } } })).toBe(0);
      expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).totpLastStep).toBeNull();
      expect(await db.rateLimit.findUnique({ where: { key: `mfa:user:${user.id}` } })).toBeNull();
    });

    it("deux onglets : la seconde soumission après la rotation n'est ni une erreur de code ni une révocation", async () => {
      const { user, totpSecret } = await createTestUser({ withTotp: true });
      const s = await createSessionRecord(user.id, {});
      expect(await verifySecondFactor(s.sessionId, user.id, currentTotp(totpSecret!), freshMeta())).toEqual({ ok: true });
      const { token } = await markMfaVerifiedAndRotate(s.sessionId, {});
      const second = await verifySecondFactor(s.sessionId, user.id, wrongCode(totpSecret!), freshMeta());
      expect(second).toEqual({ ok: false, error: MFA_ALREADY_VERIFIED, sessionRevoked: false, rotated: true });
      expect(await wasRotatedByMfa(s.sessionId)).toBe(true);
      expect(await findSession(token)).toMatchObject({ mfaVerified: true });
      expect(await events(user.id, "MFA_FAILED")).toBe(0);
      // Une session simplement révoquée n'est pas prise pour une rotation.
      const plain = await createSessionRecord(user.id, {});
      await revokeSession(plain.sessionId);
      expect(await wasRotatedByMfa(plain.sessionId)).toBe(false);
      expect(await verifySecondFactor(plain.sessionId, user.id, currentTotp(totpSecret!), freshMeta())).toMatchObject({
        sessionRevoked: true,
      });
    });

    it("utilisateur désactivé : code refusé même bon, aucun essai consommé", async () => {
      const { user, totpSecret } = await createTestUser({ withTotp: true });
      const s = await createSessionRecord(user.id, {});
      await db.user.update({ where: { id: user.id }, data: { disabledAt: new Date() } });
      const r = await verifySecondFactor(s.sessionId, user.id, currentTotp(totpSecret!), freshMeta());
      expect(r).toMatchObject({ ok: false });
      expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).totpLastStep).toBeNull();
      expect(await events(user.id, "MFA_SUCCESS")).toBe(0);
    });

    it("IP inconnue : le code est vérifié normalement, événement sans IP", async () => {
      const { user, totpSecret } = await createTestUser({ withTotp: true });
      const s = await createSessionRecord(user.id, {});
      expect(await verifySecondFactor(s.sessionId, user.id, currentTotp(totpSecret!), {})).toEqual({ ok: true });
      const ev = await db.securityEvent.findFirstOrThrow({ where: { userId: user.id, type: "MFA_SUCCESS" } });
      expect(ev.ip).toBeNull();
    });

    it("code TOTP courant accepté ; le même code rejoué est refusé", async () => {
      const { user, totpSecret } = await createTestUser({ withTotp: true });
      const code = currentTotp(totpSecret!);
      const s1 = await createSessionRecord(user.id, {});
      expect(await verifySecondFactor(s1.sessionId, user.id, code, freshMeta())).toEqual({ ok: true });
      expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).totpLastStep).not.toBeNull();
      const s2 = await createSessionRecord(user.id, {});
      const replay = await verifySecondFactor(s2.sessionId, user.id, code, freshMeta());
      expect(replay).toMatchObject({ ok: false, sessionRevoked: false });
      expect(await events(user.id, "MFA_SUCCESS")).toBe(1);
      expect(await events(user.id, "MFA_FAILED")).toBe(1);
    });

    it("code de secours accepté une fois puis refusé", async () => {
      const { user } = await createTestUser({ withTotp: true });
      const [code] = await regenerateBackupCodes(user.id);
      const s1 = await createSessionRecord(user.id, {});
      expect(await verifySecondFactor(s1.sessionId, user.id, ` ${code.toUpperCase()} `, freshMeta())).toEqual({ ok: true });
      expect(await events(user.id, "BACKUP_CODE_USED")).toBe(1);
      const s2 = await createSessionRecord(user.id, {});
      expect(await verifySecondFactor(s2.sessionId, user.id, code, freshMeta())).toMatchObject({ ok: false });
    });

    it("5 mauvais codes : session révoquée et findSession rend null", async () => {
      const { user, totpSecret } = await createTestUser({ withTotp: true });
      const { token, sessionId } = await createSessionRecord(user.id, {});
      const bad = wrongCode(totpSecret!);
      for (let i = 0; i < 4; i++) {
        expect(await verifySecondFactor(sessionId, user.id, bad, freshMeta())).toMatchObject({ ok: false, sessionRevoked: false });
      }
      expect(await verifySecondFactor(sessionId, user.id, bad, freshMeta())).toMatchObject({ ok: false, sessionRevoked: true });
      expect(await findSession(token)).toBeNull();
      // Une session révoquée n'accepte plus rien, même un bon code.
      const after = await verifySecondFactor(sessionId, user.id, currentTotp(totpSecret!), freshMeta());
      expect(after).toMatchObject({ ok: false, sessionRevoked: true });
    });

    it("10 mauvais codes sur 3 sessions : le 11e est refusé même bon ; un seul email d'alerte", async () => {
      const { user, totpSecret } = await createTestUser({ withTotp: true });
      const bad = wrongCode(totpSecret!);
      for (const n of [4, 4, 2]) {
        const { sessionId } = await createSessionRecord(user.id, {});
        for (let i = 0; i < n; i++) await verifySecondFactor(sessionId, user.id, bad, freshMeta());
      }
      const { sessionId } = await createSessionRecord(user.id, {});
      const r = await verifySecondFactor(sessionId, user.id, currentTotp(totpSecret!), freshMeta());
      expect(r).toMatchObject({ ok: false });
      if (!r.ok) expect(r.error).toContain("Trop de tentatives");
      // Refusé avant toute vérification : le bon code n'a pas été consommé.
      expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).totpLastStep).toBeNull();
      expect(sent.mails.filter((m) => m.to === user.email)).toHaveLength(1);
      expect(await events(user.id, "RATE_LIMITED")).toBeGreaterThanOrEqual(1);
    });

    it("un succès remet à zéro le compteur du compte", async () => {
      const { user, totpSecret } = await createTestUser({ withTotp: true });
      const bad = wrongCode(totpSecret!);
      for (const n of [4, 4]) {
        const { sessionId } = await createSessionRecord(user.id, {});
        for (let i = 0; i < n; i++) await verifySecondFactor(sessionId, user.id, bad, freshMeta());
      }
      const s = await createSessionRecord(user.id, {});
      expect(await verifySecondFactor(s.sessionId, user.id, currentTotp(totpSecret!), freshMeta())).toEqual({ ok: true });
      expect(await db.rateLimit.findUnique({ where: { key: `mfa:user:${user.id}` } })).toBeNull();
    });

    it("20 mauvais codes en parallèle sur une session : au plus 5 vérifications, session révoquée", async () => {
      const { user, totpSecret } = await createTestUser({ withTotp: true });
      const { token, sessionId } = await createSessionRecord(user.id, {});
      const bad = wrongCode(totpSecret!);
      const results = await Promise.all(
        Array.from({ length: 20 }, () => verifySecondFactor(sessionId, user.id, bad, freshMeta())),
      );
      expect(results.every((r) => !r.ok)).toBe(true);
      expect(await events(user.id, "MFA_FAILED")).toBeLessThanOrEqual(5);
      expect(await events(user.id, "MFA_FAILED")).toBe(5);
      const row = await db.session.findUniqueOrThrow({ where: { id: sessionId } });
      expect(row.mfaAttempts).toBe(5);
      expect(row.revokedAt).not.toBeNull();
      expect(await findSession(token)).toBeNull();
      expect(results.filter((r) => !r.ok && r.sessionRevoked).length).toBeGreaterThanOrEqual(15);
    });

    it("le même code TOTP envoyé en parallèle sur plusieurs sessions ne réussit qu'une fois", async () => {
      const { user, totpSecret } = await createTestUser({ withTotp: true });
      const code = currentTotp(totpSecret!);
      const sessions = await Promise.all(Array.from({ length: 8 }, () => createSessionRecord(user.id, {})));
      const results = await Promise.all(sessions.map((s) => verifySecondFactor(s.sessionId, user.id, code, freshMeta())));
      expect(results.filter((r) => r.ok)).toHaveLength(1);
    });

    it("le même code de secours envoyé en parallèle ne réussit qu'une fois", async () => {
      const { user } = await createTestUser({ withTotp: true });
      const [code] = await regenerateBackupCodes(user.id);
      const sessions = await Promise.all(Array.from({ length: 8 }, () => createSessionRecord(user.id, {})));
      const results = await Promise.all(sessions.map((s) => verifySecondFactor(s.sessionId, user.id, code, freshMeta())));
      expect(results.filter((r) => r.ok)).toHaveLength(1);
      expect(await events(user.id, "BACKUP_CODE_USED")).toBe(1);
    });

    it("refuse une session d'un autre utilisateur ou déjà révoquée", async () => {
      const { user, totpSecret } = await createTestUser({ withTotp: true });
      const other = await createTestUser({ withTotp: true });
      const foreign = await createSessionRecord(other.user.id, {});
      expect(await verifySecondFactor(foreign.sessionId, user.id, currentTotp(totpSecret!), freshMeta())).toMatchObject({ ok: false });
      const own = await createSessionRecord(user.id, {});
      await revokeSession(own.sessionId);
      expect(await verifySecondFactor(own.sessionId, user.id, currentTotp(totpSecret!), freshMeta())).toMatchObject({
        ok: false,
        sessionRevoked: true,
      });
      expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).totpLastStep).toBeNull();
    });
  });

  describe("enrôlement", () => {
    async function sessionOf(userId: string) {
      return (await createSessionRecord(userId, {})).sessionId;
    }

    it("confirmEnrollment avec un bon code : 10 codes renvoyés, 10 lignes hashées sans code en clair", async () => {
      const { user } = await createTestUser();
      const sid = await sessionOf(user.id);
      const { secret, qrDataUrl, uri } = await beginEnrollment(user.id, sid);
      expect(qrDataUrl).toMatch(/^data:image\/png;base64,/);
      expect(uri).toContain(secret);
      expect(secret).toMatch(/^[A-Z2-7]{32}$/);
      // Rien n'est écrit tant que l'enrôlement n'est pas confirmé.
      const pending = await db.user.findUniqueOrThrow({ where: { id: user.id } });
      expect(pending.totpEnabledAt).toBeNull();
      expect(pending.totpSecretEnc).toBeNull();

      const r = await confirmEnrollment(user.id, sid, currentTotp(secret));
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.backupCodes).toHaveLength(10);
      const rows = await db.backupCode.findMany({ where: { userId: user.id } });
      expect(rows).toHaveLength(10);
      for (const row of rows) {
        for (const code of r.backupCodes) {
          expect(row.codeHash).not.toContain(code);
          expect(row.codeHash).not.toContain(code.replace("-", ""));
        }
      }
      expect(rows.map((x) => x.codeHash).sort()).toEqual(r.backupCodes.map((c) => sha256(normalizeBackupCode(c))).sort());
      const enabled = await db.user.findUniqueOrThrow({ where: { id: user.id } });
      expect(enabled.totpEnabledAt).not.toBeNull();
      expect(enabled.totpLastStep).not.toBeNull();
      expect(enabled.totpSecretEnc).not.toBeNull();
      expect(enabled.totpSecretEnc).not.toContain(secret);
      expect(await events(user.id, "MFA_ENROLLED")).toBe(1);
      expect(await checkCredentials(user.email, "Cheval-Agrafe-Batterie-9", freshMeta())).toMatchObject({ ok: true, needsEnrollment: false });
      // Le secret enregistré est bien celui affiché : la 2FA fonctionne ensuite avec lui.
      const next = await sessionOf(user.id);
      expect(await verifySecondFactor(next, user.id, currentTotp(secret, new Date(Date.now() + 30_000)), freshMeta())).toEqual({ ok: true });
    });

    it("confirmEnrollment refuse un mauvais code", async () => {
      const { user } = await createTestUser();
      const sid = await sessionOf(user.id);
      const { secret } = await beginEnrollment(user.id, sid);
      expect((await confirmEnrollment(user.id, sid, wrongCode(secret))).ok).toBe(false);
      expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).totpEnabledAt).toBeNull();
    });

    it("même session : le secret est stable (rechargement, plusieurs onglets) et rien n'est écrit", async () => {
      const { user } = await createTestUser();
      const sid = await sessionOf(user.id);
      const results = await Promise.all(Array.from({ length: 5 }, () => beginEnrollment(user.id, sid)));
      expect(new Set(results.map((r) => r.secret)).size).toBe(1);
      expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).totpSecretEnc).toBeNull();
      expect((await confirmEnrollment(user.id, sid, currentTotp(results[0].secret))).ok).toBe(true);
    });

    it("une seconde session (ouverte avant ou après) n'obtient pas le secret de la première", async () => {
      const { user } = await createTestUser();
      const attacker = await sessionOf(user.id);
      const holder = await sessionOf(user.id);
      const holderSecret = (await beginEnrollment(user.id, holder)).secret;
      const attackerSecret = (await beginEnrollment(user.id, attacker)).secret;
      expect(attackerSecret).not.toBe(holderSecret);
      // L'affichage par une autre session ne change pas le secret du titulaire.
      expect((await beginEnrollment(user.id, holder)).secret).toBe(holderSecret);
      const later = await sessionOf(user.id);
      expect((await beginEnrollment(user.id, later)).secret).not.toBe(holderSecret);
    });

    it("confirmation depuis une autre session : le secret d'une autre session est refusé", async () => {
      const { user } = await createTestUser();
      const holder = await sessionOf(user.id);
      const attacker = await sessionOf(user.id);
      const holderSecret = (await beginEnrollment(user.id, holder)).secret;
      expect(await confirmEnrollment(user.id, attacker, currentTotp(holderSecret))).toMatchObject({ ok: false });
      expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).totpEnabledAt).toBeNull();
      // Une session d'un autre utilisateur, révoquée ou déjà validée ne permet pas l'enrôlement.
      const other = await createTestUser();
      const foreign = await sessionOf(other.user.id);
      expect(await confirmEnrollment(user.id, foreign, currentTotp(enrollmentSecret(user.id, foreign)))).toMatchObject({ ok: false });
      await expect(beginEnrollment(user.id, foreign)).rejects.toThrow();
      const revoked = await sessionOf(user.id);
      await revokeSession(revoked);
      expect(await confirmEnrollment(user.id, revoked, currentTotp(enrollmentSecret(user.id, revoked)))).toMatchObject({ ok: false });
      await expect(beginEnrollment(user.id, revoked)).rejects.toThrow();
      expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).totpEnabledAt).toBeNull();
    });

    it("à la confirmation, les autres sessions non validées du compte sont révoquées", async () => {
      const { user } = await createTestUser();
      const holder = await createSessionRecord(user.id, {});
      const attacker = await createSessionRecord(user.id, {});
      const other = await createTestUser();
      const foreign = await createSessionRecord(other.user.id, {});
      const { secret } = await beginEnrollment(user.id, holder.sessionId);
      expect((await confirmEnrollment(user.id, holder.sessionId, currentTotp(secret))).ok).toBe(true);
      expect(await findSession(attacker.token)).toBeNull();
      expect(await findSession(holder.token)).not.toBeNull();
      expect(await findSession(foreign.token)).not.toBeNull();
    });

    it("un compte dont la 2FA est déjà activée ne peut pas se ré-enrôler (contournement)", async () => {
      const { user, totpSecret } = await createTestUser({ withTotp: true });
      const sid = await sessionOf(user.id);
      await expect(beginEnrollment(user.id, sid)).rejects.toThrow();
      expect((await confirmEnrollment(user.id, sid, currentTotp(enrollmentSecret(user.id, sid)))).ok).toBe(false);
      expect((await confirmEnrollment(user.id, sid, currentTotp(totpSecret!))).ok).toBe(false);
      const row = await db.user.findUniqueOrThrow({ where: { id: user.id } });
      expect(row.totpSecretEnc).toBe(user.totpSecretEnc);
      expect(await db.backupCode.count({ where: { userId: user.id } })).toBe(0);
    });

    it("un ancien secret en attente (format précédent) est ignoré", async () => {
      const { user } = await createTestUser();
      await db.user.update({ where: { id: user.id }, data: { totpSecretEnc: "ancien.secret.attente" } });
      const sid = await sessionOf(user.id);
      const { secret } = await beginEnrollment(user.id, sid);
      expect((await confirmEnrollment(user.id, sid, currentTotp(secret))).ok).toBe(true);
    });
  });

  describe("regenerateBackupCodes", () => {
    it("remplace tous les codes : les anciens ne marchent plus, les nouveaux oui", async () => {
      const { user } = await createTestUser({ withTotp: true });
      const old = await regenerateBackupCodes(user.id);
      const fresh = await regenerateBackupCodes(user.id);
      expect(fresh).toHaveLength(10);
      expect(fresh.some((c) => old.includes(c))).toBe(false);
      expect(await db.backupCode.count({ where: { userId: user.id } })).toBe(10);
      expect(await events(user.id, "BACKUP_CODES_REGENERATED")).toBe(2);
      const s1 = await createSessionRecord(user.id, {});
      expect(await verifySecondFactor(s1.sessionId, user.id, old[0], freshMeta())).toMatchObject({ ok: false });
      const s2 = await createSessionRecord(user.id, {});
      expect(await verifySecondFactor(s2.sessionId, user.id, fresh[0], freshMeta())).toEqual({ ok: true });
    });

    it("refuse un compte sans 2FA activée", async () => {
      const { user } = await createTestUser();
      await expect(regenerateBackupCodes(user.id)).rejects.toThrow();
    });
  });
});
