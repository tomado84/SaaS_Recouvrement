import "dotenv/config";
import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/server/db";
import { sha256 } from "@/lib/server/crypto";
import { getAppUrl } from "@/lib/server/env";
import {
  acceptInvitationExistingAccount,
  acceptInvitationNewAccount,
  createInvitation,
  INVITATION_INVALID,
  lookupInvitation,
  replaceOtherOwnerInvitations,
  reserveInvitationAttempt,
  revokeInvitation,
} from "@/lib/server/auth/invitations";
import { cleanupTestData, createTestOrg, createTestUser } from "./helpers/factories";

// Envoi d'email observable (pas de console ni d'appel Brevo pendant les tests).
const sent = vi.hoisted(() => ({ mails: [] as { to: string; subject: string; text: string }[] }));
vi.mock("@/lib/server/mail", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/server/mail")>()),
  sendMail: async (msg: { to: string; subject: string; text: string }) => {
    sent.mails.push(msg);
  },
}));

const hasDb = !!process.env.DATABASE_URL;
const GENERIC = "Invitation invalide ou expirée. Demandez-en une nouvelle à votre agence.";
const PASSWORD = "Cheval-Agrafe-Batterie-9";

const rnd = () => randomBytes(6).toString("hex");
const freshEmail = () => `invite-${rnd()}@test.invalid`;
const usedIps: string[] = [];
function freshMeta() {
  const ip = `10.${200 + (usedIps.length % 50)}.${Math.floor(Math.random() * 250)}.${(usedIps.length % 250) + 1}`;
  usedIps.push(ip);
  return { ip, userAgent: "vitest" };
}
const tokenOf = (link: string) => link.split("/invitation/")[1];

async function invite(orgId: string, email: string, role: "OWNER" | "ADMIN" | "AGENT" = "AGENT") {
  const r = await createInvitation({ orgId, email, role, invitedBy: null });
  if (!r.ok) throw new Error(r.error);
  return tokenOf(r.link);
}

describe.skipIf(!hasDb)("invitations", () => {
  beforeEach(() => {
    sent.mails = [];
  });

  afterAll(async () => {
    await db.rateLimit.deleteMany({ where: { key: { in: usedIps.map((ip) => `invitation:ip:${ip}`) } } });
    await cleanupTestData();
  });

  describe("createInvitation", () => {
    it("un ADMIN ne peut pas inviter un OWNER, un OWNER le peut", async () => {
      const org = await createTestOrg();
      const { user: admin } = await createTestUser({ orgId: org.id, role: "ADMIN" });
      const { user: owner } = await createTestUser({ orgId: org.id, role: "OWNER" });

      const refused = await createInvitation({ orgId: org.id, email: freshEmail(), role: "OWNER", invitedBy: { userId: admin.id, role: "ADMIN" } });
      expect(refused.ok).toBe(false);

      const accepted = await createInvitation({ orgId: org.id, email: freshEmail(), role: "OWNER", invitedBy: { userId: owner.id, role: "OWNER" } });
      expect(accepted.ok).toBe(true);
      if (accepted.ok) expect(accepted.link.startsWith(`${getAppUrl()}/invitation/`)).toBe(true);
    });

    it("un ADMIN peut inviter un AGENT", async () => {
      const org = await createTestOrg();
      const { user: admin } = await createTestUser({ orgId: org.id, role: "ADMIN" });
      const r = await createInvitation({ orgId: org.id, email: freshEmail(), role: "AGENT", invitedBy: { userId: admin.id, role: "ADMIN" } });
      expect(r.ok).toBe(true);
    });

    it("refuse un email déjà membre de l'agence (après normalisation)", async () => {
      const org = await createTestOrg();
      const { user } = await createTestUser({ orgId: org.id, role: "AGENT" });
      const r = await createInvitation({ orgId: org.id, email: `  ${user.email.toUpperCase()} `, role: "VIEWER", invitedBy: null });
      expect(r).toEqual({ ok: false, error: "Cette personne est déjà membre de l'agence." });
    });

    it("stocke seulement l'empreinte du jeton, normalise l'email, expire à 7 jours et envoie l'email", async () => {
      const org = await createTestOrg();
      const email = freshEmail();
      const before = Date.now();
      const token = await invite(org.id, `  ${email.toUpperCase()} `);
      const row = await db.invitation.findUniqueOrThrow({ where: { tokenHash: sha256(token) } });
      expect(row.email).toBe(email);
      expect(row.tokenHash).not.toContain(token);
      expect(row.invitedById).toBeNull();
      const ttl = row.expiresAt.getTime() - before;
      expect(ttl).toBeGreaterThanOrEqual(7 * 86_400_000 - 5_000);
      expect(ttl).toBeLessThanOrEqual(7 * 86_400_000 + 5_000);
      expect(sent.mails).toHaveLength(1);
      expect(sent.mails[0].to).toBe(email);
      expect(sent.mails[0].text).toContain(`/invitation/${token}`);
    });

    it("réinviter le même email invalide l'ancien jeton", async () => {
      const org = await createTestOrg();
      const email = freshEmail();
      const first = await invite(org.id, email);
      const second = await invite(org.id, email.toUpperCase());
      expect(await lookupInvitation(first)).toBeNull();
      expect(await lookupInvitation(second)).not.toBeNull();
      const old = await db.invitation.findUniqueOrThrow({ where: { tokenHash: sha256(first) } });
      expect(old.revokedAt).not.toBeNull();
      const res = await acceptInvitationNewAccount(first, { name: "Ancien", password: PASSWORD }, freshMeta());
      expect(res).toEqual({ ok: false, error: GENERIC });
    });

    it("un ADMIN qui réinvite l'email d'une invitation OWNER en attente est refusé ; l'invitation OWNER reste valable", async () => {
      const org = await createTestOrg();
      const { user: admin } = await createTestUser({ orgId: org.id, role: "ADMIN" });
      const email = freshEmail();
      const ownerToken = await invite(org.id, email, "OWNER");

      const r = await createInvitation({ orgId: org.id, email: email.toUpperCase(), role: "AGENT", invitedBy: { userId: admin.id, role: "ADMIN" } });
      expect(r).toEqual({ ok: false, error: "Vous ne pouvez pas inviter quelqu'un avec ce rôle." });
      expect(await lookupInvitation(ownerToken)).toMatchObject({ email, role: "OWNER" });
      expect(await db.invitation.count({ where: { organizationId: org.id, email } })).toBe(1);
    });

    it("un OWNER qui réinvite le même email remplace l'invitation et audite invitation.revoked", async () => {
      const org = await createTestOrg();
      const { user: owner } = await createTestUser({ orgId: org.id, role: "OWNER" });
      const email = freshEmail();
      const first = await invite(org.id, email, "ADMIN");
      const old = await db.invitation.findUniqueOrThrow({ where: { tokenHash: sha256(first) } });

      const r = await createInvitation({ orgId: org.id, email, role: "AGENT", invitedBy: { userId: owner.id, role: "OWNER" } });
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(await lookupInvitation(first)).toBeNull();
      const created = await db.invitation.findUniqueOrThrow({ where: { tokenHash: sha256(tokenOf(r.link)) } });
      const logs = await db.auditLog.findMany({ where: { organizationId: org.id, action: "invitation.revoked" } });
      expect(logs).toHaveLength(1);
      expect(logs[0].userId).toBe(owner.id);
      expect(logs[0].metadata).toEqual({ invitationId: old.id, replacedBy: created.id });
    });

    it("refuse une adresse email invalide", async () => {
      const org = await createTestOrg();
      const r = await createInvitation({ orgId: org.id, email: "pas-un-email", role: "AGENT", invitedBy: null });
      expect(r.ok).toBe(false);
    });
  });

  describe("lookupInvitation", () => {
    it("renvoie l'agence, l'email, le rôle et l'existence du compte", async () => {
      const org = await createTestOrg();
      const { user } = await createTestUser();
      const forNew = await invite(org.id, freshEmail(), "ADMIN");
      const forExisting = await invite(org.id, user.email);
      expect(await lookupInvitation(forNew)).toMatchObject({ orgName: org.name, role: "ADMIN", accountExists: false });
      expect(await lookupInvitation(forExisting)).toMatchObject({ email: user.email, accountExists: true });
    });

    it("renvoie null pour un jeton inconnu ou expiré", async () => {
      const org = await createTestOrg();
      expect(await lookupInvitation("inconnu")).toBeNull();
      expect(await lookupInvitation("")).toBeNull();
      const token = await invite(org.id, freshEmail());
      await db.invitation.update({ where: { tokenHash: sha256(token) }, data: { expiresAt: new Date(Date.now() - 1000) } });
      expect(await lookupInvitation(token)).toBeNull();
    });
  });

  describe("acceptInvitationNewAccount", () => {
    it("crée l'utilisateur et l'adhésion, puis refuse une deuxième utilisation", async () => {
      const org = await createTestOrg();
      const email = freshEmail();
      const token = await invite(org.id, email, "ADMIN");

      const res = await acceptInvitationNewAccount(token, { name: "  Camille Martin ", password: PASSWORD }, freshMeta());
      expect(res.ok).toBe(true);
      if (!res.ok) return;
      const user = await db.user.findUniqueOrThrow({ where: { id: res.userId }, include: { memberships: true } });
      expect(user.email).toBe(email);
      expect(user.name).toBe("Camille Martin");
      expect(user.totpEnabledAt).toBeNull();
      expect(user.passwordHash.startsWith("$2b$12$")).toBe(true);
      expect(await bcrypt.compare(PASSWORD, user.passwordHash)).toBe(true);
      expect(user.memberships).toEqual([expect.objectContaining({ organizationId: org.id, role: "ADMIN" })]);

      const inv = await db.invitation.findUniqueOrThrow({ where: { tokenHash: sha256(token) } });
      expect(inv.acceptedAt).not.toBeNull();
      expect(await db.auditLog.count({ where: { organizationId: org.id, action: "invitation.accepted", userId: user.id } })).toBe(1);
      expect(await db.securityEvent.count({ where: { userId: user.id, type: "INVITATION_ACCEPTED" } })).toBe(1);

      const again = await acceptInvitationNewAccount(token, { name: "Autre", password: PASSWORD }, freshMeta());
      expect(again).toEqual({ ok: false, error: GENERIC });
      expect(await lookupInvitation(token)).toBeNull();
    });

    it("jeton expiré → message générique, aucun compte créé", async () => {
      const org = await createTestOrg();
      const email = freshEmail();
      const token = await invite(org.id, email);
      await db.invitation.update({ where: { tokenHash: sha256(token) }, data: { expiresAt: new Date(Date.now() - 1000) } });
      const res = await acceptInvitationNewAccount(token, { name: "Camille", password: PASSWORD }, freshMeta());
      expect(res).toEqual({ ok: false, error: GENERIC });
      expect(await db.user.count({ where: { email } })).toBe(0);
    });

    it("jeton révoqué ou inconnu → message générique", async () => {
      const org = await createTestOrg();
      const token = await invite(org.id, freshEmail());
      const inv = await db.invitation.findUniqueOrThrow({ where: { tokenHash: sha256(token) } });
      await revokeInvitation(org.id, inv.id);
      expect(await acceptInvitationNewAccount(token, { name: "Camille", password: PASSWORD }, freshMeta())).toEqual({ ok: false, error: GENERIC });
      expect(await acceptInvitationNewAccount("inconnu", { name: "Camille", password: PASSWORD }, freshMeta())).toEqual({ ok: false, error: GENERIC });
    });

    it("applique la règle de mot de passe avec l'email de l'invitation, sans consommer le jeton", async () => {
      const org = await createTestOrg();
      const email = freshEmail();
      const token = await invite(org.id, email);
      const local = email.split("@")[0];
      const weak = await acceptInvitationNewAccount(token, { name: "Camille", password: `${local}-Zebre-42` }, freshMeta());
      expect(weak.ok).toBe(false);
      if (!weak.ok) expect(weak.error).toContain("partie locale");
      const short = await acceptInvitationNewAccount(token, { name: "Camille", password: "court" }, freshMeta());
      expect(short.ok).toBe(false);
      const noName = await acceptInvitationNewAccount(token, { name: "   ", password: PASSWORD }, freshMeta());
      expect(noName.ok).toBe(false);
      expect(await lookupInvitation(token)).not.toBeNull();
    });

    it("refuse avec le message générique si un compte existe déjà pour cet email", async () => {
      const org = await createTestOrg();
      const { user } = await createTestUser();
      const token = await invite(org.id, user.email);
      const res = await acceptInvitationNewAccount(token, { name: "Pirate", password: PASSWORD }, freshMeta());
      expect(res).toEqual({ ok: false, error: GENERIC });
      expect(await db.membership.count({ where: { userId: user.id, organizationId: org.id } })).toBe(0);
      expect(await lookupInvitation(token)).not.toBeNull();
    });

    it("deux acceptations concurrentes : une seule réussit", async () => {
      const org = await createTestOrg();
      const email = freshEmail();
      const token = await invite(org.id, email);
      const results = await Promise.all([
        acceptInvitationNewAccount(token, { name: "A", password: PASSWORD }, freshMeta()),
        acceptInvitationNewAccount(token, { name: "B", password: PASSWORD }, freshMeta()),
      ]);
      expect(results.filter((r) => r.ok)).toHaveLength(1);
      expect(results.filter((r) => !r.ok)).toEqual([{ ok: false, error: GENERIC }]);
      expect(await db.user.count({ where: { email } })).toBe(1);
    });
  });

  describe("acceptInvitationExistingAccount", () => {
    it("invitation pour Dirigeant@… acceptée par le compte dirigeant@… ; refusée pour un autre compte", async () => {
      const org = await createTestOrg();
      const { user } = await createTestUser();
      const email = `dirigeant-${rnd()}@test.invalid`;
      await db.user.update({ where: { id: user.id }, data: { email } });
      const { user: other } = await createTestUser();
      const mixedCase = `  Dirigeant-${email.slice("dirigeant-".length, email.indexOf("@"))}@Test.INVALID `;
      const token = await invite(org.id, mixedCase, "OWNER");

      const wrong = await acceptInvitationExistingAccount(token, other.id);
      expect(wrong.ok).toBe(false);
      if (!wrong.ok) expect(wrong.error).not.toBe(GENERIC);
      expect(await db.membership.count({ where: { userId: other.id, organizationId: org.id } })).toBe(0);
      expect(await lookupInvitation(token)).not.toBeNull();

      const ok = await acceptInvitationExistingAccount(token, user.id);
      expect(ok).toEqual({ ok: true, orgSlug: org.slug });
      const m = await db.membership.findUniqueOrThrow({ where: { userId_organizationId: { userId: user.id, organizationId: org.id } } });
      expect(m.role).toBe("OWNER");
      expect(await db.auditLog.count({ where: { organizationId: org.id, action: "invitation.accepted", userId: user.id } })).toBe(1);

      const again = await acceptInvitationExistingAccount(token, user.id);
      expect(again).toEqual({ ok: false, error: GENERIC });
    });

    it("déjà membre au moment de l'acceptation → invitation consommée, rôle inchangé (idempotent)", async () => {
      const org = await createTestOrg();
      const { user } = await createTestUser();
      const token = await invite(org.id, user.email, "ADMIN");
      await db.membership.create({ data: { userId: user.id, organizationId: org.id, role: "VIEWER" } });
      const res = await acceptInvitationExistingAccount(token, user.id);
      expect(res).toEqual({ ok: true, orgSlug: org.slug });
      const m = await db.membership.findUniqueOrThrow({ where: { userId_organizationId: { userId: user.id, organizationId: org.id } } });
      expect(m.role).toBe("VIEWER");
      expect(await lookupInvitation(token)).toBeNull();
    });

    it("jeton expiré ou compte désactivé → refus", async () => {
      const org = await createTestOrg();
      const { user } = await createTestUser();
      const token = await invite(org.id, user.email);
      await db.user.update({ where: { id: user.id }, data: { disabledAt: new Date() } });
      expect((await acceptInvitationExistingAccount(token, user.id)).ok).toBe(false);
      await db.user.update({ where: { id: user.id }, data: { disabledAt: null } });
      await db.invitation.update({ where: { tokenHash: sha256(token) }, data: { expiresAt: new Date(Date.now() - 1000) } });
      expect(await acceptInvitationExistingAccount(token, user.id)).toEqual({ ok: false, error: GENERIC });
    });
  });

  describe("revokeInvitation", () => {
    it("est limitée à l'agence indiquée", async () => {
      const org = await createTestOrg();
      const otherOrg = await createTestOrg();
      const token = await invite(org.id, freshEmail());
      const inv = await db.invitation.findUniqueOrThrow({ where: { tokenHash: sha256(token) } });
      await revokeInvitation(otherOrg.id, inv.id);
      expect(await lookupInvitation(token)).not.toBeNull();
      await revokeInvitation(org.id, inv.id);
      expect(await lookupInvitation(token)).toBeNull();
    });
  });

  describe("replaceOtherOwnerInvitations (script --renvoyer)", () => {
    it("révoque les autres invitations OWNER en attente et audite chacune", async () => {
      const org = await createTestOrg();
      const oldOwner = await invite(org.id, freshEmail(), "OWNER");
      const agent = await invite(org.id, freshEmail(), "AGENT");
      const kept = await invite(org.id, freshEmail(), "OWNER");
      const oldRow = await db.invitation.findUniqueOrThrow({ where: { tokenHash: sha256(oldOwner) } });
      const keptRow = await db.invitation.findUniqueOrThrow({ where: { tokenHash: sha256(kept) } });

      expect(await replaceOtherOwnerInvitations(org.id, sha256(kept))).toBe(1);
      expect(await lookupInvitation(oldOwner)).toBeNull();
      expect(await lookupInvitation(agent)).not.toBeNull();
      expect(await lookupInvitation(kept)).not.toBeNull();
      const logs = await db.auditLog.findMany({ where: { organizationId: org.id, action: "invitation.revoked" } });
      expect(logs.map((l) => l.metadata)).toEqual([{ invitationId: oldRow.id, replacedBy: keptRow.id }]);
    });
  });

  describe("reserveInvitationAttempt", () => {
    it("autorise 20 essais par heure et par IP, puis refuse", async () => {
      const meta = freshMeta();
      for (let i = 0; i < 20; i++) expect(await reserveInvitationAttempt(meta)).toBe(true);
      expect(await reserveInvitationAttempt(meta)).toBe(false);
      expect(await reserveInvitationAttempt(freshMeta())).toBe(true);
    });

    it("ignore la limite quand l'IP est inconnue", async () => {
      for (let i = 0; i < 25; i++) expect(await reserveInvitationAttempt({ userAgent: "vitest" })).toBe(true);
    });
  });

  it("le message générique est exporté tel quel", () => {
    expect(INVITATION_INVALID).toBe(GENERIC);
  });
});
