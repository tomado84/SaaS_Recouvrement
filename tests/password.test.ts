import "dotenv/config";
import bcrypt from "bcryptjs";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/server/db";
import { sha256 } from "@/lib/server/crypto";
import { createSessionRecord, findSession, revokeOwnSession } from "@/lib/server/auth/sessions";
import { checkCredentials } from "@/lib/server/auth/login";
import { LIMITS } from "@/lib/server/auth/rate-limit";
import {
  changePassword,
  CURRENT_PASSWORD_WRONG,
  requestPasswordReset,
  RESET_INVALID,
  RESET_TTL_MS,
  resetPassword,
  SAME_PASSWORD,
} from "@/lib/server/auth/password";
import { cleanupTestData, createTestUser } from "./helpers/factories";

// Envoi d'email observable : on garde le texte pour en extraire le lien.
const sent = vi.hoisted(() => ({ mails: [] as { to: string; subject: string; text: string }[] }));
const failNextSend = vi.hoisted(() => ({ value: false }));
vi.mock("@/lib/server/mail", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/server/mail")>()),
  sendMail: async (msg: { to: string; subject: string; text: string }) => {
    if (failNextSend.value) throw new Error("panne simulée de l'envoi");
    sent.mails.push({ to: msg.to, subject: msg.subject, text: msg.text });
  },
}));

const hasDb = !!process.env.DATABASE_URL;
const NEW_PASSWORD = "Lampadaire-Tortue-Velours-42";
const OTHER_PASSWORD = "Parapluie-Gravier-Citron-77";

const usedIps: string[] = [];
function freshMeta() {
  const n = usedIps.length;
  const ip = `10.${Math.floor(Math.random() * 250) + 1}.${Math.floor(n / 250)}.${(n % 250) + 1}`;
  usedIps.push(ip);
  return { ip, userAgent: "vitest" };
}

function mailsTo(email: string) {
  return sent.mails.filter((m) => m.to === email);
}

/** Jeton extrait du dernier email de réinitialisation envoyé à `email`. */
function lastResetToken(email: string): string {
  const mail = mailsTo(email).filter((m) => m.subject.includes("Réinitialisation")).at(-1);
  const m = mail?.text.match(/\/mot-de-passe\/nouveau\/([A-Za-z0-9_-]+)/);
  if (!m) throw new Error("aucun lien de réinitialisation envoyé");
  return m[1];
}

/** Demande complète : chemin de la requête puis travail différé (exécuté par `after()` en production). */
async function requestReset(email: string, meta: { ip?: string; userAgent?: string }) {
  const { deferred } = await requestPasswordReset(email, meta);
  await deferred();
}

async function events(userId: string, type: string) {
  return db.securityEvent.count({ where: { userId, type } });
}

async function activeSessions(userId: string) {
  return db.session.count({ where: { userId, revokedAt: null } });
}

describe.skipIf(!hasDb)("mot de passe oublié et changement de mot de passe", () => {
  beforeEach(() => {
    sent.mails = [];
  });

  afterAll(async () => {
    await db.rateLimit.deleteMany({ where: { key: { in: usedIps.flatMap((ip) => [`reset:ip:${ip}`, `login:ip:${ip}`]) } } });
    await cleanupTestData();
    await db.$disconnect();
  });

  describe("requestPasswordReset", () => {
    it("email inconnu : aucune ligne créée, aucune erreur, aucun email", async () => {
      const before = await db.passwordResetToken.count();
      const { deferred } = await requestPasswordReset("personne-inconnue@test.invalid", freshMeta());
      await expect(deferred()).resolves.toBeUndefined();
      expect(await db.passwordResetToken.count()).toBe(before);
      expect(sent.mails).toHaveLength(0);
    });

    it("compte existant : jeton stocké haché, valable 1 h, lien envoyé, événement journalisé", async () => {
      const { user } = await createTestUser();
      const t0 = Date.now();
      await requestReset(`  ${user.email.toUpperCase()} `, freshMeta());
      const token = lastResetToken(user.email);
      const rows = await db.passwordResetToken.findMany({ where: { userId: user.id } });
      expect(rows).toHaveLength(1);
      expect(rows[0].tokenHash).toBe(sha256(token));
      expect(rows[0].tokenHash).not.toBe(token);
      const ttl = rows[0].expiresAt.getTime() - t0;
      expect(ttl).toBeGreaterThan(RESET_TTL_MS - 5000);
      expect(ttl).toBeLessThanOrEqual(RESET_TTL_MS + 5000);
      expect(mailsTo(user.email)[0].text).toContain(`/mot-de-passe/nouveau/${token}`);
      expect(await events(user.id, "PASSWORD_RESET_REQUESTED")).toBe(1);
    });

    it("compte existant : ni jeton ni email ni événement avant l'exécution du travail différé", async () => {
      const { user } = await createTestUser();
      const { deferred } = await requestPasswordReset(user.email, freshMeta());
      expect(sent.mails).toHaveLength(0);
      expect(await db.passwordResetToken.count({ where: { userId: user.id } })).toBe(0);
      expect(await events(user.id, "PASSWORD_RESET_REQUESTED")).toBe(0);
      await deferred();
      expect(mailsTo(user.email)).toHaveLength(1);
      expect(await db.passwordResetToken.count({ where: { userId: user.id } })).toBe(1);
      expect(await events(user.id, "PASSWORD_RESET_REQUESTED")).toBe(1);
    });

    it("le travail différé ne lève jamais d'exception (échec d'envoi journalisé, message seul)", async () => {
      const { user } = await createTestUser();
      const { deferred } = await requestPasswordReset(user.email, freshMeta());
      const spy = vi.spyOn(console, "error").mockImplementation(() => {});
      failNextSend.value = true;
      try {
        await expect(deferred()).resolves.toBeUndefined();
        expect(spy).toHaveBeenCalledTimes(1);
        expect(String(spy.mock.calls[0][0])).toContain("panne simulée");
        expect(spy.mock.calls[0]).toHaveLength(1);
      } finally {
        failNextSend.value = false;
        spy.mockRestore();
      }
    });

    it("compte désactivé : aucun email ni jeton", async () => {
      const { user } = await createTestUser();
      await db.user.update({ where: { id: user.id }, data: { disabledAt: new Date() } });
      await requestReset(user.email, freshMeta());
      expect(mailsTo(user.email)).toHaveLength(0);
      expect(await db.passwordResetToken.count({ where: { userId: user.id } })).toBe(0);
    });

    it("4e demande en 1 h pour le même email : aucun email supplémentaire, RATE_LIMITED journalisé", async () => {
      const { user } = await createTestUser();
      const [limit] = LIMITS.resetEmail;
      for (let i = 0; i < limit; i++) await requestReset(user.email, freshMeta());
      expect(mailsTo(user.email)).toHaveLength(limit);
      const rateLimitedBefore = await db.securityEvent.count({ where: { type: "RATE_LIMITED" } });
      await requestReset(user.email, freshMeta());
      expect(mailsTo(user.email)).toHaveLength(limit);
      expect(await db.passwordResetToken.count({ where: { userId: user.id } })).toBe(limit);
      expect(await db.securityEvent.count({ where: { type: "RATE_LIMITED" } })).toBe(rateLimitedBefore + 1);
    });

    it("4e demande en 1 h depuis la même IP : aucun email, même pour un autre compte", async () => {
      const meta = freshMeta();
      const [limit] = LIMITS.resetIp;
      const users = await Promise.all(Array.from({ length: limit + 1 }, () => createTestUser()));
      for (let i = 0; i < limit; i++) await requestReset(users[i].user.email, meta);
      await requestReset(users[limit].user.email, meta);
      expect(mailsTo(users[limit].user.email)).toHaveLength(0);
      expect(sent.mails).toHaveLength(limit);
    });
  });

  describe("requestPasswordReset : IP inconnue", () => {
    it("pas de clé IP, la limite par email s'applique, événement sans IP", async () => {
      const { user } = await createTestUser();
      const noIp = { userAgent: "vitest" };
      const [limit] = LIMITS.resetEmail;
      for (let i = 0; i <= limit; i++) await requestReset(user.email, noIp);
      expect(mailsTo(user.email)).toHaveLength(limit);
      expect(await db.rateLimit.count({ where: { key: { startsWith: "reset:ip:undefined" } } })).toBe(0);
      const ev = await db.securityEvent.findMany({ where: { userId: user.id, type: "PASSWORD_RESET_REQUESTED" } });
      expect(ev).toHaveLength(limit);
      expect(ev.every((e) => e.ip === null)).toBe(true);
    });
  });

  describe("resetPassword", () => {
    it("ancien mot de passe refusé, nouveau accepté, toutes les sessions révoquées, email envoyé", async () => {
      const { user, password } = await createTestUser();
      const s1 = await createSessionRecord(user.id, freshMeta());
      await createSessionRecord(user.id, freshMeta());
      await requestReset(user.email, freshMeta());
      const token = lastResetToken(user.email);

      expect(await resetPassword(token, NEW_PASSWORD, freshMeta())).toEqual({ ok: true });

      expect(await activeSessions(user.id)).toBe(0);
      expect(await findSession(s1.token)).toBeNull();
      expect((await checkCredentials(user.email, password, freshMeta())).ok).toBe(false);
      expect(await checkCredentials(user.email, NEW_PASSWORD, freshMeta())).toMatchObject({ ok: true, userId: user.id });
      const updated = await db.user.findUniqueOrThrow({ where: { id: user.id } });
      expect(updated.passwordChangedAt).not.toBeNull();
      expect(bcrypt.getRounds(updated.passwordHash)).toBe(12);
      expect(mailsTo(user.email).some((m) => m.subject.includes("a été modifié"))).toBe(true);
      expect(await events(user.id, "PASSWORD_RESET")).toBe(1);
    });

    it("réutilisation du jeton : message générique", async () => {
      const { user } = await createTestUser();
      await requestReset(user.email, freshMeta());
      const token = lastResetToken(user.email);
      expect(await resetPassword(token, NEW_PASSWORD, freshMeta())).toEqual({ ok: true });
      expect(await resetPassword(token, OTHER_PASSWORD, freshMeta())).toEqual({ ok: false, error: RESET_INVALID });
      expect((await checkCredentials(user.email, NEW_PASSWORD, freshMeta())).ok).toBe(true);
    });

    it("jeton de plus d'1 h : message générique (borne exacte comprise)", async () => {
      const { user } = await createTestUser();
      await requestReset(user.email, freshMeta());
      const token = lastResetToken(user.email);
      const row = await db.passwordResetToken.findUniqueOrThrow({ where: { tokenHash: sha256(token) } });
      expect(await resetPassword(token, NEW_PASSWORD, freshMeta(), row.expiresAt)).toEqual({ ok: false, error: RESET_INVALID });
      expect(await resetPassword(token, NEW_PASSWORD, freshMeta(), new Date(row.expiresAt.getTime() + 1))).toEqual({
        ok: false,
        error: RESET_INVALID,
      });
      // Juste avant l'échéance : accepté.
      expect(await resetPassword(token, NEW_PASSWORD, freshMeta(), new Date(row.expiresAt.getTime() - 1000))).toEqual({ ok: true });
    });

    it("jeton inconnu ou vide : message générique", async () => {
      expect(await resetPassword("jeton-qui-n-existe-pas", NEW_PASSWORD, freshMeta())).toEqual({ ok: false, error: RESET_INVALID });
      expect(await resetPassword("", NEW_PASSWORD, freshMeta())).toEqual({ ok: false, error: RESET_INVALID });
    });

    it("mot de passe refusé par la politique : message de la politique, jeton NON consommé", async () => {
      const { user } = await createTestUser();
      await requestReset(user.email, freshMeta());
      const token = lastResetToken(user.email);
      const short = await resetPassword(token, "court", freshMeta());
      expect(short.ok).toBe(false);
      if (!short.ok) expect(short.error).toContain("au moins 12");
      const local = user.email.split("@")[0];
      const withLocal = await resetPassword(token, `${local}-Zebre-Pivoine`, freshMeta());
      expect(withLocal.ok).toBe(false);
      expect(await resetPassword(token, NEW_PASSWORD, freshMeta())).toEqual({ ok: true });
    });

    it("compte désactivé entre la demande et l'utilisation : message générique, mot de passe inchangé", async () => {
      const { user, password } = await createTestUser();
      await requestReset(user.email, freshMeta());
      const token = lastResetToken(user.email);
      await db.user.update({ where: { id: user.id }, data: { disabledAt: new Date() } });
      expect(await resetPassword(token, NEW_PASSWORD, freshMeta())).toEqual({ ok: false, error: RESET_INVALID });
      const after = await db.user.findUniqueOrThrow({ where: { id: user.id } });
      expect(await bcrypt.compare(password, after.passwordHash)).toBe(true);
    });

    it("tous les autres jetons de l'utilisateur deviennent inutilisables", async () => {
      const { user } = await createTestUser();
      await requestReset(user.email, freshMeta());
      const first = lastResetToken(user.email);
      await requestReset(user.email, freshMeta());
      const second = lastResetToken(user.email);
      expect(first).not.toBe(second);
      expect(await resetPassword(first, NEW_PASSWORD, freshMeta())).toEqual({ ok: true });
      expect(await resetPassword(second, OTHER_PASSWORD, freshMeta())).toEqual({ ok: false, error: RESET_INVALID });
      expect(await db.passwordResetToken.count({ where: { userId: user.id, usedAt: null } })).toBe(0);
    });

    it("deux réinitialisations simultanées avec le même jeton : une seule réussit", async () => {
      const { user } = await createTestUser();
      await requestReset(user.email, freshMeta());
      const token = lastResetToken(user.email);
      const results = await Promise.all([
        resetPassword(token, NEW_PASSWORD, freshMeta()),
        resetPassword(token, OTHER_PASSWORD, freshMeta()),
      ]);
      expect(results.filter((r) => r.ok)).toHaveLength(1);
      expect(results.filter((r) => !r.ok)).toEqual([{ ok: false, error: RESET_INVALID }]);
      expect(await events(user.id, "PASSWORD_RESET")).toBe(1);
    });

    it("la limite de connexion de l'email est remise à zéro : connexion possible aussitôt", async () => {
      const { user } = await createTestUser();
      const [limit] = LIMITS.loginEmail;
      for (let i = 0; i < limit; i++) await checkCredentials(user.email, "mauvais-mot-de-passe", freshMeta());
      await requestReset(user.email, freshMeta());
      expect(await resetPassword(lastResetToken(user.email), NEW_PASSWORD, freshMeta())).toEqual({ ok: true });
      expect(await checkCredentials(user.email, NEW_PASSWORD, freshMeta())).toMatchObject({ ok: true, needsEnrollment: true });
    });
  });

  describe("changePassword", () => {
    it("mauvais mot de passe actuel : refusé, rien ne change", async () => {
      const { user, password } = await createTestUser();
      const current = await createSessionRecord(user.id, freshMeta());
      const other = await createSessionRecord(user.id, freshMeta());
      expect(await changePassword(user.id, current.sessionId, "pas-le-bon-mot-de-passe", NEW_PASSWORD)).toEqual({
        ok: false,
        error: CURRENT_PASSWORD_WRONG,
      });
      expect(await findSession(other.token)).not.toBeNull();
      expect((await checkCredentials(user.email, password, freshMeta())).ok).toBe(true);
    });

    it("bon mot de passe actuel : autres sessions révoquées, pas la courante ; email et événement", async () => {
      const { user, password } = await createTestUser();
      const current = await createSessionRecord(user.id, freshMeta());
      const other = await createSessionRecord(user.id, freshMeta());
      expect(await changePassword(user.id, current.sessionId, password, NEW_PASSWORD)).toEqual({ ok: true });
      expect(await findSession(current.token)).not.toBeNull();
      expect(await findSession(other.token)).toBeNull();
      expect((await checkCredentials(user.email, password, freshMeta())).ok).toBe(false);
      expect((await checkCredentials(user.email, NEW_PASSWORD, freshMeta())).ok).toBe(true);
      expect(mailsTo(user.email).some((m) => m.subject.includes("a été modifié"))).toBe(true);
      expect(await events(user.id, "PASSWORD_CHANGED")).toBe(1);
      const updated = await db.user.findUniqueOrThrow({ where: { id: user.id } });
      expect(updated.passwordChangedAt).not.toBeNull();
      expect(bcrypt.getRounds(updated.passwordHash)).toBe(12);
    });

    it("nouveau mot de passe identique à l'actuel ou hors politique : refusé", async () => {
      const { user, password } = await createTestUser();
      const s = await createSessionRecord(user.id, freshMeta());
      const same = await changePassword(user.id, s.sessionId, password, password);
      expect(same.ok).toBe(false);
      const short = await changePassword(user.id, s.sessionId, password, "court");
      expect(short.ok).toBe(false);
      if (!short.ok) expect(short.error).toContain("au moins 12");
      expect((await checkCredentials(user.email, password, freshMeta())).ok).toBe(true);
    });

    it("6e essai après 5 mauvais mots de passe actuels : refusé même avec le bon ; un succès remet à zéro", async () => {
      const { user, password } = await createTestUser();
      const s = await createSessionRecord(user.id, freshMeta());
      const [limit] = LIMITS.loginEmail;
      for (let i = 0; i < limit; i++) {
        expect((await changePassword(user.id, s.sessionId, "mauvais", NEW_PASSWORD)).ok).toBe(false);
      }
      const blocked = await changePassword(user.id, s.sessionId, password, NEW_PASSWORD);
      expect(blocked.ok).toBe(false);
      if (!blocked.ok) expect(blocked.error).not.toBe(CURRENT_PASSWORD_WRONG);
      expect(await db.securityEvent.count({ where: { userId: user.id, type: "RATE_LIMITED" } })).toBeGreaterThanOrEqual(1);

      // Un autre compte, succès puis compteur à zéro.
      const b = await createTestUser();
      const sb = await createSessionRecord(b.user.id, freshMeta());
      await changePassword(b.user.id, sb.sessionId, "mauvais", NEW_PASSWORD);
      expect(await changePassword(b.user.id, sb.sessionId, b.password, NEW_PASSWORD)).toEqual({ ok: true });
      expect(await db.rateLimit.count({ where: { key: `pwchange:user:${b.user.id}` } })).toBe(0);
    });
  });

  describe("changePassword : compteur remis à zéro dès le mot de passe actuel vérifié", () => {
    it("bon mot de passe actuel puis 6 nouveaux mots de passe refusés : pas de blocage, le 7e essai valide passe", async () => {
      const { user, password } = await createTestUser();
      const s = await createSessionRecord(user.id, freshMeta());
      const [limit] = LIMITS.loginEmail;
      for (let i = 0; i <= limit; i++) {
        const r = await changePassword(user.id, s.sessionId, password, "court");
        expect(r.ok).toBe(false);
        if (!r.ok) expect(r.error).toContain("au moins 12");
      }
      expect(await changePassword(user.id, s.sessionId, password, password)).toEqual({ ok: false, error: SAME_PASSWORD });
      expect(await db.rateLimit.count({ where: { key: `pwchange:user:${user.id}` } })).toBe(0);
      expect(await changePassword(user.id, s.sessionId, password, NEW_PASSWORD)).toEqual({ ok: true });
    });
  });

  describe("revokeOwnSession", () => {
    it("révoque une autre session de l'utilisateur", async () => {
      const { user } = await createTestUser();
      const current = await createSessionRecord(user.id, freshMeta());
      const other = await createSessionRecord(user.id, freshMeta());
      expect(await revokeOwnSession(user.id, current.sessionId, other.sessionId)).toBe(true);
      expect(await findSession(other.token)).toBeNull();
      expect(await findSession(current.token)).not.toBeNull();
    });

    it("refuse la session courante", async () => {
      const { user } = await createTestUser();
      const current = await createSessionRecord(user.id, freshMeta());
      expect(await revokeOwnSession(user.id, current.sessionId, current.sessionId)).toBe(false);
      expect(await findSession(current.token)).not.toBeNull();
    });

    it("refuse l'identifiant de session d'un autre utilisateur", async () => {
      const a = await createTestUser();
      const b = await createTestUser();
      const sa = await createSessionRecord(a.user.id, freshMeta());
      const sb = await createSessionRecord(b.user.id, freshMeta());
      expect(await revokeOwnSession(a.user.id, sa.sessionId, sb.sessionId)).toBe(false);
      expect(await findSession(sb.token)).not.toBeNull();
    });
  });
});
