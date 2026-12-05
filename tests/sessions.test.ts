import "dotenv/config";
import { afterAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/server/db";
import { sha256 } from "@/lib/server/crypto";
import {
  createSessionRecord,
  findSession,
  listActiveSessions,
  markMfaVerifiedAndRotate,
  revokeAllSessions,
  revokeSession,
  revokeSessionByToken,
  SESSION_ABSOLUTE_MS,
  SESSION_IDLE_MS,
} from "@/lib/server/auth/sessions";
import { logSecurityEvent } from "@/lib/server/auth/security-events";
import { defaultOrgSlug, requireOrg } from "@/lib/server/tenant";
import { cleanupTestData, createTestOrg, createTestUser } from "./helpers/factories";

// Cookie de requête simulé et redirect/notFound observables, pour tester requireOrg hors de Next.
const cookieJar = vi.hoisted(() => ({ token: undefined as string | undefined }));
// readSession() appelle connection() : neutralisé hors d'une requête Next.
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => (name === "session" && cookieJar.token ? { name, value: cookieJar.token } : undefined) }),
  headers: async () => new Headers(),
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

const hasDb = !!process.env.DATABASE_URL;
const H = 60 * 60 * 1000;
const meta = { ip: "203.0.113.7", userAgent: "vitest" };

describe.skipIf(!hasDb)("sessions en base", () => {
  afterAll(async () => {
    await cleanupTestData();
    await db.$disconnect();
  });

  it("retrouve une session par son jeton ; seul le SHA-256 est stocké", async () => {
    const { user } = await createTestUser();
    const { token, sessionId } = await createSessionRecord(user.id, meta);
    const row = await db.session.findUniqueOrThrow({ where: { id: sessionId } });
    expect(row.tokenHash).not.toBe(token);
    expect(row.tokenHash).toBe(sha256(token));
    expect(row.ip).toBe(meta.ip);
    expect(row.userAgent).toBe(meta.userAgent);
    expect(await findSession(token)).toEqual({ sessionId, userId: user.id, mfaVerified: false });
  });

  it("une session non validée par 2FA est retrouvée avec mfaVerified false", async () => {
    const { user } = await createTestUser();
    const { token } = await createSessionRecord(user.id, {});
    expect((await findSession(token))?.mfaVerified).toBe(false);
  });

  it("rend null pour un jeton inconnu ou une session révoquée", async () => {
    const { user } = await createTestUser();
    const { token, sessionId } = await createSessionRecord(user.id, meta);
    expect(await findSession("inconnu")).toBeNull();
    await revokeSession(sessionId);
    expect(await findSession(token)).toBeNull();
  });

  it("rend null après 8 h absolues", async () => {
    const { user } = await createTestUser();
    const t0 = new Date("2026-11-27T08:00:00Z");
    const { token } = await createSessionRecord(user.id, meta, t0);
    // Activité régulière : l'inactivité ne joue pas, seule l'expiration absolue.
    for (let h = 1; h <= 8; h++) {
      expect(await findSession(token, new Date(t0.getTime() + h * H - 1000))).not.toBeNull();
    }
    expect(await findSession(token, new Date(t0.getTime() + 8 * H + 1000))).toBeNull();
  });

  it("rend null après 2 h d'inactivité", async () => {
    const { user } = await createTestUser();
    const t0 = new Date("2026-11-27T08:00:00Z");
    const { token } = await createSessionRecord(user.id, meta, t0);
    const t1 = new Date(t0.getTime() + 30 * 60 * 1000);
    expect(await findSession(token, t1)).not.toBeNull(); // met à jour lastSeenAt
    expect(await findSession(token, new Date(t1.getTime() + 2 * H - 1000))).not.toBeNull();
    const t2 = new Date(t1.getTime() + 2 * H - 1000);
    expect(await findSession(token, new Date(t2.getTime() + 2 * H + 1000))).toBeNull();
  });

  it("expiration absolue : valable 1 ms avant la borne, refusée à la borne exacte (8 h)", async () => {
    const { user } = await createTestUser();
    const t0 = new Date("2026-11-27T08:00:00Z");
    const end = t0.getTime() + SESSION_ABSOLUTE_MS;
    for (const [at, valid] of [
      [end - 1, true],
      [end, false],
    ] as const) {
      const { token, sessionId } = await createSessionRecord(user.id, meta, t0);
      // Activité récente : seule l'expiration absolue joue.
      await db.session.update({ where: { id: sessionId }, data: { lastSeenAt: new Date(end - 60_000) } });
      expect(await findSession(token, new Date(at)) !== null, String(at - end)).toBe(valid);
    }
  });

  it("inactivité : valable à exactement 2 h sans passage, refusée 1 ms après", async () => {
    const { user } = await createTestUser();
    const t0 = new Date("2026-11-27T08:00:00Z");
    for (const [idle, valid] of [
      [SESSION_IDLE_MS, true],
      [SESSION_IDLE_MS + 1, false],
    ] as const) {
      const { token } = await createSessionRecord(user.id, meta, t0);
      expect(await findSession(token, new Date(t0.getTime() + idle)) !== null, String(idle)).toBe(valid);
    }
  });

  it("markMfaVerifiedAndRotate conserve l'expiration absolue de la session d'origine", async () => {
    const { user } = await createTestUser();
    const t0 = new Date("2026-11-27T08:00:00Z");
    const { sessionId } = await createSessionRecord(user.id, meta, t0);
    const t1 = new Date(t0.getTime() + 30 * 60 * 1000);
    await db.session.update({ where: { id: sessionId }, data: { lastSeenAt: t1 } });
    const { token } = await markMfaVerifiedAndRotate(sessionId, meta, t1);
    const fresh = await db.session.findUniqueOrThrow({ where: { tokenHash: sha256(token) } });
    expect(fresh.expiresAt).toEqual(new Date(t0.getTime() + SESSION_ABSOLUTE_MS));
    expect(fresh.createdAt).toEqual(t1);
    expect(fresh.mfaVerifiedAt).toEqual(t1);
  });

  it("ne met à jour lastSeenAt qu'après plus d'une minute", async () => {
    const { user } = await createTestUser();
    const t0 = new Date("2026-11-27T08:00:00Z");
    const { token, sessionId } = await createSessionRecord(user.id, meta, t0);
    await findSession(token, new Date(t0.getTime() + 30 * 1000));
    expect((await db.session.findUniqueOrThrow({ where: { id: sessionId } })).lastSeenAt).toEqual(t0);
    const t1 = new Date(t0.getTime() + 61 * 1000);
    await findSession(token, t1);
    expect((await db.session.findUniqueOrThrow({ where: { id: sessionId } })).lastSeenAt).toEqual(t1);
  });

  it("rend null pour un utilisateur désactivé", async () => {
    const { user } = await createTestUser();
    const { token } = await createSessionRecord(user.id, meta);
    await db.user.update({ where: { id: user.id }, data: { disabledAt: new Date() } });
    expect(await findSession(token)).toBeNull();
  });

  it("markMfaVerifiedAndRotate : l'ancien jeton ne marche plus, le nouveau est validé", async () => {
    const { user } = await createTestUser();
    const { token, sessionId } = await createSessionRecord(user.id, meta);
    const { token: fresh } = await markMfaVerifiedAndRotate(sessionId, { ip: "198.51.100.1", userAgent: "nouveau" });
    expect(fresh).not.toBe(token);
    expect(await findSession(token)).toBeNull();
    const info = await findSession(fresh);
    expect(info).toMatchObject({ userId: user.id, mfaVerified: true });
    expect(info!.sessionId).not.toBe(sessionId);
    const row = await db.session.findUniqueOrThrow({ where: { id: info!.sessionId } });
    expect(row.ip).toBe("198.51.100.1");
    expect(row.userAgent).toBe("nouveau");
  });

  it("markMfaVerifiedAndRotate refuse une session révoquée", async () => {
    const { user } = await createTestUser();
    const { sessionId } = await createSessionRecord(user.id, meta);
    await revokeSession(sessionId);
    await expect(markMfaVerifiedAndRotate(sessionId, meta)).rejects.toThrow();
  });

  it("revokeAllSessions(userId, keepId) : seule keepId reste active", async () => {
    const { user } = await createTestUser();
    const a = await createSessionRecord(user.id, meta);
    const b = await createSessionRecord(user.id, meta);
    const c = await createSessionRecord(user.id, meta);
    await revokeAllSessions(user.id, b.sessionId);
    expect(await findSession(a.token)).toBeNull();
    expect(await findSession(b.token)).not.toBeNull();
    expect(await findSession(c.token)).toBeNull();
    const active = await listActiveSessions(user.id);
    expect(active.map((s) => s.id)).toEqual([b.sessionId]);
    expect(active[0]).toMatchObject({ ip: meta.ip, userAgent: meta.userAgent });
  });

  it("revokeAllSessions(…, tx) : la révocation suit la transaction (annulée avec elle)", async () => {
    const { user } = await createTestUser();
    const a = await createSessionRecord(user.id, meta);
    await expect(
      db.$transaction(async (tx) => {
        await revokeAllSessions(user.id, undefined, new Date(), tx);
        throw new Error("annulation");
      }),
    ).rejects.toThrow("annulation");
    expect(await findSession(a.token)).not.toBeNull();
    await db.$transaction((tx) => revokeAllSessions(user.id, undefined, new Date(), tx));
    expect(await findSession(a.token)).toBeNull();
  });

  it("markMfaVerifiedAndRotate refuse un compte désactivé", async () => {
    const { user } = await createTestUser();
    const { sessionId } = await createSessionRecord(user.id, meta);
    await db.user.update({ where: { id: user.id }, data: { disabledAt: new Date() } });
    await expect(markMfaVerifiedAndRotate(sessionId, meta)).rejects.toThrow("Session invalide");
    expect(await db.session.count({ where: { userId: user.id } })).toBe(1);
  });

  it("markMfaVerifiedAndRotate refuse une session inactive depuis plus de 2 h", async () => {
    const { user } = await createTestUser();
    const t0 = new Date();
    const { sessionId } = await createSessionRecord(user.id, meta, t0);
    const later = new Date(t0.getTime() + 2 * H + 1000);
    await expect(markMfaVerifiedAndRotate(sessionId, meta, later)).rejects.toThrow("Session invalide");
    expect(await db.session.count({ where: { userId: user.id } })).toBe(1);
  });

  it("revokeSessionByToken révoque même une session expirée par inactivité", async () => {
    const { user } = await createTestUser();
    const t0 = new Date(Date.now() - 3 * H);
    const { token, sessionId } = await createSessionRecord(user.id, meta, t0);
    expect(await findSession(token)).toBeNull(); // inactive : plus retrouvée…
    await revokeSessionByToken(token);
    // … mais bien révoquée en base.
    expect((await db.session.findUniqueOrThrow({ where: { id: sessionId } })).revokedAt).not.toBeNull();
    await expect(revokeSessionByToken("")).resolves.toBeUndefined();
  });

  it("logSecurityEvent crée une ligne", async () => {
    const { user } = await createTestUser();
    await logSecurityEvent("LOGIN_FAILED", { userId: user.id, meta, metadata: { reason: "mot de passe" } });
    const rows = await db.securityEvent.findMany({ where: { userId: user.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ type: "LOGIN_FAILED", ip: meta.ip, userAgent: meta.userAgent, metadata: { reason: "mot de passe" } });
  });

  describe("requireOrg", () => {
    it("sans session → /login", async () => {
      const org = await createTestOrg();
      cookieJar.token = undefined;
      await expect(requireOrg(org.slug)).rejects.toThrow("REDIRECT:/login");
      cookieJar.token = "jeton-inconnu";
      await expect(requireOrg(org.slug)).rejects.toThrow("REDIRECT:/login");
    });

    it("session sans 2FA validée sur une URL d'agence → /login/2fa, aucune donnée", async () => {
      const org = await createTestOrg();
      const { user } = await createTestUser({ orgId: org.id, role: "OWNER", withTotp: true });
      cookieJar.token = (await createSessionRecord(user.id, meta)).token;
      await expect(requireOrg(org.slug)).rejects.toThrow("REDIRECT:/login/2fa");
    });

    it("session 2FA validée → contexte de l'agence", async () => {
      const org = await createTestOrg();
      const { user } = await createTestUser({ orgId: org.id, role: "ADMIN", withTotp: true });
      const { sessionId } = await createSessionRecord(user.id, meta);
      cookieJar.token = (await markMfaVerifiedAndRotate(sessionId, meta)).token;
      const ctx = await requireOrg(org.slug);
      expect(ctx.org.id).toBe(org.id);
      expect(ctx.user.id).toBe(user.id);
      expect(ctx.role).toBe("ADMIN");
      expect(ctx.can("org.members")).toBe(true);
    });

    it("defaultOrgSlug : ignore les agences supprimées, ordre stable par nom", async () => {
      const { user } = await createTestUser();
      const suffix = Math.random().toString(36).slice(2, 8);
      const mk = (name: string, deleted = false) =>
        db.organization.create({
          data: { name, slug: `test-${name.toLowerCase().replace(/\W/g, "")}-${suffix}`, ...(deleted && { deletedAt: new Date() }) },
        });
      const deleted = await mk(`Aaa supprimée ${suffix}`, true);
      const b = await mk(`Bbb ${suffix}`);
      const c = await mk(`Ccc ${suffix}`);
      for (const org of [c, deleted, b]) {
        await db.membership.create({ data: { userId: user.id, organizationId: org.id, role: "AGENT" } });
      }
      for (let i = 0; i < 3; i++) expect(await defaultOrgSlug(user.id)).toBe(b.slug);
      const alone = await createTestUser();
      await db.membership.create({ data: { userId: alone.user.id, organizationId: deleted.id, role: "AGENT" } });
      expect(await defaultOrgSlug(alone.user.id)).toBeNull();
    });

    it("session 2FA validée mais agence d'un autre → notFound", async () => {
      const other = await createTestOrg();
      const { user } = await createTestUser();
      const { sessionId } = await createSessionRecord(user.id, meta);
      cookieJar.token = (await markMfaVerifiedAndRotate(sessionId, meta)).token;
      await expect(requireOrg(other.slug)).rejects.toThrow("NOT_FOUND");
    });
  });
});
