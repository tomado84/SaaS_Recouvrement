import "dotenv/config";
import { randomBytes } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Role } from "@/lib/domain/permissions";
import { db } from "@/lib/server/db";
import { createSessionRecord, findSession } from "@/lib/server/auth/sessions";
import {
  cancelInvitation,
  changeMemberRole,
  inviteMember,
  LAST_OWNER,
  listTeam,
  MEMBER_NOT_FOUND,
  MULTI_ORG_MFA,
  removeMember,
  resendInvitation,
  resetMemberMfa,
} from "@/lib/server/auth/members";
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
const rnd = () => randomBytes(6).toString("hex");
const freshEmail = () => `membre-${rnd()}@test.invalid`;

const actorOf = (user: { id: string }, role: Role) => ({ userId: user.id, role });

async function roleOf(orgId: string, userId: string) {
  return (await db.membership.findUnique({ where: { userId_organizationId: { userId, organizationId: orgId } } }))?.role ?? null;
}

async function auditOf(orgId: string, action: string) {
  return db.auditLog.findMany({ where: { organizationId: orgId, action }, orderBy: { createdAt: "asc" } });
}

describe.skipIf(!hasDb)("membres de l'agence", () => {
  beforeEach(() => {
    sent.mails = [];
  });

  afterAll(async () => {
    await cleanupTestData();
  });

  describe("changeMemberRole", () => {
    it("un ADMIN passe un AGENT en MANAGER (audit member.role_changed)", async () => {
      const org = await createTestOrg();
      const { user: admin } = await createTestUser({ orgId: org.id, role: "ADMIN" });
      const { user: agent } = await createTestUser({ orgId: org.id, role: "AGENT" });

      const r = await changeMemberRole(org.id, actorOf(admin, "ADMIN"), agent.id, "MANAGER");
      expect(r).toEqual({ ok: true });
      expect(await roleOf(org.id, agent.id)).toBe("MANAGER");
      const logs = await auditOf(org.id, "member.role_changed");
      expect(logs).toHaveLength(1);
      expect(logs[0].userId).toBe(admin.id);
      expect(logs[0].metadata).toEqual({ targetUserId: agent.id, from: "AGENT", to: "MANAGER" });
    });

    it("un ADMIN ne peut pas passer un AGENT en ADMIN", async () => {
      const org = await createTestOrg();
      const { user: admin } = await createTestUser({ orgId: org.id, role: "ADMIN" });
      const { user: agent } = await createTestUser({ orgId: org.id, role: "AGENT" });

      const r = await changeMemberRole(org.id, actorOf(admin, "ADMIN"), agent.id, "ADMIN");
      expect(r.ok).toBe(false);
      expect(await roleOf(org.id, agent.id)).toBe("AGENT");
      expect(await auditOf(org.id, "member.role_changed")).toHaveLength(0);
    });

    it("un ADMIN ne peut pas toucher un OWNER ni un autre ADMIN", async () => {
      const org = await createTestOrg();
      const { user: admin } = await createTestUser({ orgId: org.id, role: "ADMIN" });
      const { user: admin2 } = await createTestUser({ orgId: org.id, role: "ADMIN" });
      const { user: owner } = await createTestUser({ orgId: org.id, role: "OWNER" });
      await createTestUser({ orgId: org.id, role: "OWNER" });

      expect((await changeMemberRole(org.id, actorOf(admin, "ADMIN"), owner.id, "AGENT")).ok).toBe(false);
      expect((await changeMemberRole(org.id, actorOf(admin, "ADMIN"), admin2.id, "AGENT")).ok).toBe(false);
      expect(await roleOf(org.id, owner.id)).toBe("OWNER");
      expect(await roleOf(org.id, admin2.id)).toBe("ADMIN");
    });

    it("un OWNER peut promouvoir un AGENT en OWNER", async () => {
      const org = await createTestOrg();
      const { user: owner } = await createTestUser({ orgId: org.id, role: "OWNER" });
      const { user: agent } = await createTestUser({ orgId: org.id, role: "AGENT" });
      expect(await changeMemberRole(org.id, actorOf(owner, "OWNER"), agent.id, "OWNER")).toEqual({ ok: true });
      expect(await roleOf(org.id, agent.id)).toBe("OWNER");
    });

    it("le seul OWNER qui se rétrograde est refusé (règle « soi-même »)", async () => {
      const org = await createTestOrg();
      const { user: owner } = await createTestUser({ orgId: org.id, role: "OWNER" });
      const r = await changeMemberRole(org.id, actorOf(owner, "OWNER"), owner.id, "ADMIN");
      expect(r).toEqual({ ok: false, error: "Vous ne pouvez pas modifier votre propre rôle." });
      expect(await roleOf(org.id, owner.id)).toBe("OWNER");
    });

    it("un OWNER rétrogradé qui rétrograde le dernier OWNER restant est refusé par la règle du dernier propriétaire", async () => {
      const org = await createTestOrg();
      const { user: a } = await createTestUser({ orgId: org.id, role: "OWNER" });
      const { user: b } = await createTestUser({ orgId: org.id, role: "OWNER" });

      // B retire à A son statut de propriétaire ; A agit ensuite avec un contexte périmé (rôle OWNER).
      expect(await changeMemberRole(org.id, actorOf(b, "OWNER"), a.id, "ADMIN")).toEqual({ ok: true });
      const r = await changeMemberRole(org.id, actorOf(a, "OWNER"), b.id, "ADMIN");
      expect(r).toEqual({ ok: false, error: LAST_OWNER });
      expect(await roleOf(org.id, b.id)).toBe("OWNER");
    });

    it("deux rétrogradations simultanées des deux derniers OWNER : une seule réussit", async () => {
      const org = await createTestOrg();
      const { user: a } = await createTestUser({ orgId: org.id, role: "OWNER" });
      const { user: b } = await createTestUser({ orgId: org.id, role: "OWNER" });

      const results = await Promise.all([
        changeMemberRole(org.id, actorOf(a, "OWNER"), b.id, "ADMIN"),
        changeMemberRole(org.id, actorOf(b, "OWNER"), a.id, "ADMIN"),
      ]);
      expect(results.filter((r) => r.ok)).toHaveLength(1);
      const owners = await db.membership.count({ where: { organizationId: org.id, role: "OWNER" } });
      expect(owners).toBe(1);
    });

    it("retrait et rétrogradation simultanés des deux derniers OWNER : il reste un OWNER", async () => {
      const org = await createTestOrg();
      const { user: a } = await createTestUser({ orgId: org.id, role: "OWNER" });
      const { user: b } = await createTestUser({ orgId: org.id, role: "OWNER" });

      const results = await Promise.all([
        removeMember(org.id, actorOf(a, "OWNER"), b.id),
        changeMemberRole(org.id, actorOf(b, "OWNER"), a.id, "AGENT"),
      ]);
      expect(results.filter((r) => r.ok)).toHaveLength(1);
      expect(await db.membership.count({ where: { organizationId: org.id, role: "OWNER" } })).toBe(1);
    });

    it("rôle invalide refusé", async () => {
      const org = await createTestOrg();
      const { user: owner } = await createTestUser({ orgId: org.id, role: "OWNER" });
      const { user: agent } = await createTestUser({ orgId: org.id, role: "AGENT" });
      const r = await changeMemberRole(org.id, actorOf(owner, "OWNER"), agent.id, "SUPERADMIN" as Role);
      expect(r.ok).toBe(false);
      expect(await roleOf(org.id, agent.id)).toBe("AGENT");
    });
  });

  describe("removeMember", () => {
    it("retrait d'un membre sans autre agence : adhésion supprimée, sessions révoquées, audit", async () => {
      const org = await createTestOrg();
      const { user: owner } = await createTestUser({ orgId: org.id, role: "OWNER" });
      const { user: agent } = await createTestUser({ orgId: org.id, role: "AGENT" });
      const { token } = await createSessionRecord(agent.id, {});

      expect(await removeMember(org.id, actorOf(owner, "OWNER"), agent.id)).toEqual({ ok: true });
      expect(await roleOf(org.id, agent.id)).toBeNull();
      expect(await findSession(token)).toBeNull();
      const logs = await auditOf(org.id, "member.removed");
      expect(logs).toHaveLength(1);
      expect(logs[0].metadata).toEqual({ targetUserId: agent.id, role: "AGENT" });
    });

    it("retrait : les invitations en attente créées par la personne retirée sont révoquées et auditées", async () => {
      const org = await createTestOrg();
      const other = await createTestOrg();
      const { user: owner } = await createTestUser({ orgId: org.id, role: "OWNER" });
      const { user: admin } = await createTestUser({ orgId: org.id, role: "ADMIN" });
      await db.membership.create({ data: { userId: admin.id, organizationId: other.id, role: "ADMIN" } });

      const invite = async (orgId: string, actor: { id: string }, role: Role, as: Role) => {
        const email = freshEmail();
        expect((await inviteMember(orgId, actorOf(actor, as), email, role)).ok).toBe(true);
        return db.invitation.findFirstOrThrow({ where: { organizationId: orgId, email } });
      };
      const pendingRow = await invite(org.id, admin, "AGENT", "ADMIN");
      const acceptedRow = await invite(org.id, admin, "MANAGER", "ADMIN");
      const byOwnerRow = await invite(org.id, owner, "AGENT", "OWNER");
      const elsewhereRow = await invite(other.id, admin, "AGENT", "ADMIN");
      await db.invitation.update({ where: { id: acceptedRow.id }, data: { acceptedAt: new Date() } });
      const expired = await db.invitation.create({
        data: { organizationId: org.id, email: freshEmail(), role: "AGENT", tokenHash: rnd(), invitedById: admin.id, expiresAt: new Date(Date.now() - 1000) },
      });

      expect(await removeMember(org.id, actorOf(owner, "OWNER"), admin.id)).toEqual({ ok: true });

      const after = async (id: string) => (await db.invitation.findUniqueOrThrow({ where: { id } })).revokedAt;
      expect(await after(pendingRow.id)).not.toBeNull();
      expect(await after(acceptedRow.id)).toBeNull();
      expect(await after(byOwnerRow.id)).toBeNull();
      expect(await after(elsewhereRow.id)).toBeNull();
      expect(await after(expired.id)).toBeNull();
      const logs = await auditOf(org.id, "invitation.revoked");
      expect(logs.map((l) => [l.userId, l.metadata])).toEqual([
        [owner.id, { invitationId: pendingRow.id, reason: "inviter_removed", targetUserId: admin.id }],
      ]);
    });

    it("retrait d'un membre d'une autre agence : sessions conservées", async () => {
      const org = await createTestOrg();
      const other = await createTestOrg();
      const { user: owner } = await createTestUser({ orgId: org.id, role: "OWNER" });
      const { user: agent } = await createTestUser({ orgId: org.id, role: "AGENT" });
      await db.membership.create({ data: { userId: agent.id, organizationId: other.id, role: "AGENT" } });
      const { token } = await createSessionRecord(agent.id, {});

      expect(await removeMember(org.id, actorOf(owner, "OWNER"), agent.id)).toEqual({ ok: true });
      expect(await roleOf(org.id, agent.id)).toBeNull();
      expect(await roleOf(other.id, agent.id)).toBe("AGENT");
      expect(await findSession(token)).not.toBeNull();
    });

    it("on ne peut pas se retirer soi-même", async () => {
      const org = await createTestOrg();
      const { user: owner } = await createTestUser({ orgId: org.id, role: "OWNER" });
      await createTestUser({ orgId: org.id, role: "OWNER" });
      const r = await removeMember(org.id, actorOf(owner, "OWNER"), owner.id);
      expect(r).toEqual({ ok: false, error: "Vous ne pouvez pas vous retirer vous-même de l'agence." });
      expect(await roleOf(org.id, owner.id)).toBe("OWNER");
    });

    it("un ADMIN ne peut pas retirer un OWNER", async () => {
      const org = await createTestOrg();
      const { user: admin } = await createTestUser({ orgId: org.id, role: "ADMIN" });
      const { user: owner } = await createTestUser({ orgId: org.id, role: "OWNER" });
      await createTestUser({ orgId: org.id, role: "OWNER" });
      expect((await removeMember(org.id, actorOf(admin, "ADMIN"), owner.id)).ok).toBe(false);
      expect(await roleOf(org.id, owner.id)).toBe("OWNER");
    });

    it("un OWNER rétrogradé ne peut pas retirer le dernier OWNER", async () => {
      const org = await createTestOrg();
      const { user: a } = await createTestUser({ orgId: org.id, role: "OWNER" });
      const { user: b } = await createTestUser({ orgId: org.id, role: "OWNER" });
      expect(await changeMemberRole(org.id, actorOf(b, "OWNER"), a.id, "ADMIN")).toEqual({ ok: true });
      expect(await removeMember(org.id, actorOf(a, "OWNER"), b.id)).toEqual({ ok: false, error: LAST_OWNER });
      expect(await roleOf(org.id, b.id)).toBe("OWNER");
    });
  });

  describe("resetMemberMfa", () => {
    it("membre multi-agences : refusé avec le message exact, rien n'est modifié", async () => {
      const org = await createTestOrg();
      const other = await createTestOrg();
      const { user: owner } = await createTestUser({ orgId: org.id, role: "OWNER" });
      const { user: agent } = await createTestUser({ orgId: org.id, role: "AGENT", withTotp: true });
      await db.membership.create({ data: { userId: agent.id, organizationId: other.id, role: "VIEWER" } });
      const { token } = await createSessionRecord(agent.id, {});

      const r = await resetMemberMfa(org.id, actorOf(owner, "OWNER"), agent.id);
      expect(r).toEqual({ ok: false, error: "Ce compte appartient aussi à une autre agence : contactez le support Mandato." });
      expect(MULTI_ORG_MFA).toBe("Ce compte appartient aussi à une autre agence : contactez le support Mandato.");
      const after = await db.user.findUniqueOrThrow({ where: { id: agent.id } });
      expect(after.totpSecretEnc).not.toBeNull();
      expect(after.totpEnabledAt).not.toBeNull();
      expect(await findSession(token)).not.toBeNull();
    });

    it("sinon : TOTP et codes de secours effacés, sessions révoquées, email, événement et audit", async () => {
      const org = await createTestOrg();
      const { user: admin } = await createTestUser({ orgId: org.id, role: "ADMIN" });
      const { user: agent } = await createTestUser({ orgId: org.id, role: "AGENT", withTotp: true });
      await db.user.update({ where: { id: agent.id }, data: { totpLastStep: 123 } });
      await db.backupCode.createMany({ data: [{ userId: agent.id, codeHash: "h1" }, { userId: agent.id, codeHash: "h2" }] });
      const { token } = await createSessionRecord(agent.id, {});

      expect(await resetMemberMfa(org.id, actorOf(admin, "ADMIN"), agent.id)).toEqual({ ok: true });
      const after = await db.user.findUniqueOrThrow({ where: { id: agent.id } });
      expect(after.totpSecretEnc).toBeNull();
      expect(after.totpEnabledAt).toBeNull();
      expect(after.totpLastStep).toBeNull();
      expect(await db.backupCode.count({ where: { userId: agent.id } })).toBe(0);
      expect(await findSession(token)).toBeNull();
      expect(sent.mails.map((m) => m.to)).toEqual([agent.email]);
      expect(sent.mails[0].text).toContain(org.name);

      const events = await db.securityEvent.findMany({ where: { userId: agent.id, type: "MFA_RESET" } });
      expect(events).toHaveLength(1);
      expect(events[0].metadata).toEqual({ byUserId: admin.id, orgId: org.id });
      const logs = await auditOf(org.id, "member.mfa_reset");
      expect(logs).toHaveLength(1);
      expect(logs[0].metadata).toEqual({ targetUserId: agent.id });
    });

    it("un ADMIN ne peut pas réinitialiser la 2FA d'un OWNER ni la sienne", async () => {
      const org = await createTestOrg();
      const { user: admin } = await createTestUser({ orgId: org.id, role: "ADMIN", withTotp: true });
      const { user: owner } = await createTestUser({ orgId: org.id, role: "OWNER", withTotp: true });
      expect((await resetMemberMfa(org.id, actorOf(admin, "ADMIN"), owner.id)).ok).toBe(false);
      expect((await resetMemberMfa(org.id, actorOf(admin, "ADMIN"), admin.id)).ok).toBe(false);
      expect((await db.user.findUniqueOrThrow({ where: { id: owner.id } })).totpSecretEnc).not.toBeNull();
      expect((await db.user.findUniqueOrThrow({ where: { id: admin.id } })).totpSecretEnc).not.toBeNull();
    });
  });

  describe("invitations depuis l'écran Équipe", () => {
    it("inviteMember crée l'invitation, renvoie le lien et audite invitation.created avec l'id", async () => {
      const org = await createTestOrg();
      const { user: admin } = await createTestUser({ orgId: org.id, role: "ADMIN" });
      const email = freshEmail();
      const r = await inviteMember(org.id, actorOf(admin, "ADMIN"), email, "AGENT");
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.link).toContain("/invitation/");
      const inv = await db.invitation.findFirstOrThrow({ where: { organizationId: org.id, email } });
      expect(inv.invitedById).toBe(admin.id);
      const logs = await auditOf(org.id, "invitation.created");
      expect(logs).toHaveLength(1);
      expect(logs[0].metadata).toEqual({ invitationId: inv.id, email, role: "AGENT" });
    });

    it("un ADMIN ne peut pas inviter un ADMIN", async () => {
      const org = await createTestOrg();
      const { user: admin } = await createTestUser({ orgId: org.id, role: "ADMIN" });
      expect((await inviteMember(org.id, actorOf(admin, "ADMIN"), freshEmail(), "ADMIN")).ok).toBe(false);
    });

    it("resendInvitation remplace l'invitation (l'ancienne est révoquée)", async () => {
      const org = await createTestOrg();
      const { user: owner } = await createTestUser({ orgId: org.id, role: "OWNER" });
      const email = freshEmail();
      await inviteMember(org.id, actorOf(owner, "OWNER"), email, "MANAGER");
      const first = await db.invitation.findFirstOrThrow({ where: { organizationId: org.id, email } });

      const r = await resendInvitation(org.id, actorOf(owner, "OWNER"), first.id);
      expect(r.ok).toBe(true);
      const all = await db.invitation.findMany({ where: { organizationId: org.id, email }, orderBy: { createdAt: "asc" } });
      expect(all).toHaveLength(2);
      expect(all[0].revokedAt).not.toBeNull();
      expect(all[1].revokedAt).toBeNull();
      expect(all[1].role).toBe("MANAGER");
      const logs = await auditOf(org.id, "invitation.revoked");
      expect(logs).toHaveLength(1);
      expect(logs[0].metadata).toEqual({ invitationId: first.id, replacedBy: all[1].id });
    });

    it("cancelInvitation révoque et audite invitation.revoked", async () => {
      const org = await createTestOrg();
      const { user: admin } = await createTestUser({ orgId: org.id, role: "ADMIN" });
      const email = freshEmail();
      await inviteMember(org.id, actorOf(admin, "ADMIN"), email, "AGENT");
      const inv = await db.invitation.findFirstOrThrow({ where: { organizationId: org.id, email } });

      expect(await cancelInvitation(org.id, actorOf(admin, "ADMIN"), inv.id)).toEqual({ ok: true });
      expect((await db.invitation.findUniqueOrThrow({ where: { id: inv.id } })).revokedAt).not.toBeNull();
      const logs = await auditOf(org.id, "invitation.revoked");
      expect(logs).toHaveLength(1);
      expect(logs[0].metadata).toEqual({ invitationId: inv.id });
      // Deuxième annulation : plus rien à annuler.
      expect((await cancelInvitation(org.id, actorOf(admin, "ADMIN"), inv.id)).ok).toBe(false);
    });

    it("un ADMIN ne peut ni annuler ni renvoyer une invitation OWNER", async () => {
      const org = await createTestOrg();
      const { user: owner } = await createTestUser({ orgId: org.id, role: "OWNER" });
      const { user: admin } = await createTestUser({ orgId: org.id, role: "ADMIN" });
      const email = freshEmail();
      await inviteMember(org.id, actorOf(owner, "OWNER"), email, "OWNER");
      const inv = await db.invitation.findFirstOrThrow({ where: { organizationId: org.id, email } });
      expect((await cancelInvitation(org.id, actorOf(admin, "ADMIN"), inv.id)).ok).toBe(false);
      expect((await resendInvitation(org.id, actorOf(admin, "ADMIN"), inv.id)).ok).toBe(false);
      expect((await db.invitation.findUniqueOrThrow({ where: { id: inv.id } })).revokedAt).toBeNull();
    });
  });

  describe("droits", () => {
    it("un AGENT est refusé sur chacune des fonctions", async () => {
      const org = await createTestOrg();
      const { user: agent } = await createTestUser({ orgId: org.id, role: "AGENT" });
      const { user: viewer } = await createTestUser({ orgId: org.id, role: "VIEWER", withTotp: true });
      const { user: owner } = await createTestUser({ orgId: org.id, role: "OWNER" });
      await inviteMember(org.id, actorOf(owner, "OWNER"), freshEmail(), "VIEWER");
      const inv = await db.invitation.findFirstOrThrow({ where: { organizationId: org.id } });
      const me = actorOf(agent, "AGENT");

      expect((await changeMemberRole(org.id, me, viewer.id, "AGENT")).ok).toBe(false);
      expect((await removeMember(org.id, me, viewer.id)).ok).toBe(false);
      expect((await resetMemberMfa(org.id, me, viewer.id)).ok).toBe(false);
      expect((await inviteMember(org.id, me, freshEmail(), "VIEWER")).ok).toBe(false);
      expect((await resendInvitation(org.id, me, inv.id)).ok).toBe(false);
      expect((await cancelInvitation(org.id, me, inv.id)).ok).toBe(false);

      expect(await roleOf(org.id, viewer.id)).toBe("VIEWER");
      expect((await db.user.findUniqueOrThrow({ where: { id: viewer.id } })).totpSecretEnc).not.toBeNull();
      expect((await db.invitation.findUniqueOrThrow({ where: { id: inv.id } })).revokedAt).toBeNull();
      expect(await db.invitation.count({ where: { organizationId: org.id } })).toBe(1);
    });

    it("un acteur qui annonce un rôle ADMIN sans l'avoir en base est refusé", async () => {
      const org = await createTestOrg();
      const { user: agent } = await createTestUser({ orgId: org.id, role: "AGENT" });
      const { user: viewer } = await createTestUser({ orgId: org.id, role: "VIEWER" });
      expect((await changeMemberRole(org.id, actorOf(agent, "ADMIN"), viewer.id, "AGENT")).ok).toBe(false);
      expect(await roleOf(org.id, viewer.id)).toBe("VIEWER");
    });

    it("un ADMIN de l'agence A ne peut pas agir sur un membre ou une invitation de l'agence B", async () => {
      const orgA = await createTestOrg();
      const orgB = await createTestOrg();
      const { user: adminA } = await createTestUser({ orgId: orgA.id, role: "ADMIN" });
      const { user: ownerB } = await createTestUser({ orgId: orgB.id, role: "OWNER" });
      const { user: agentB } = await createTestUser({ orgId: orgB.id, role: "AGENT", withTotp: true });
      const { token } = await createSessionRecord(agentB.id, {});
      await inviteMember(orgB.id, actorOf(ownerB, "OWNER"), freshEmail(), "AGENT");
      const invB = await db.invitation.findFirstOrThrow({ where: { organizationId: orgB.id } });
      const me = actorOf(adminA, "ADMIN");

      // Avec l'id de son agence : la cible n'en est pas membre.
      expect(await changeMemberRole(orgA.id, me, agentB.id, "MANAGER")).toEqual({ ok: false, error: MEMBER_NOT_FOUND });
      expect(await removeMember(orgA.id, me, agentB.id)).toEqual({ ok: false, error: MEMBER_NOT_FOUND });
      expect(await resetMemberMfa(orgA.id, me, agentB.id)).toEqual({ ok: false, error: MEMBER_NOT_FOUND });
      expect((await cancelInvitation(orgA.id, me, invB.id)).ok).toBe(false);
      expect((await resendInvitation(orgA.id, me, invB.id)).ok).toBe(false);
      // Avec l'id de l'autre agence : l'acteur n'en est pas membre.
      expect((await changeMemberRole(orgB.id, me, agentB.id, "MANAGER")).ok).toBe(false);
      expect((await removeMember(orgB.id, me, agentB.id)).ok).toBe(false);
      expect((await resetMemberMfa(orgB.id, me, agentB.id)).ok).toBe(false);
      expect((await cancelInvitation(orgB.id, me, invB.id)).ok).toBe(false);
      expect((await inviteMember(orgB.id, me, freshEmail(), "AGENT")).ok).toBe(false);

      expect(await roleOf(orgB.id, agentB.id)).toBe("AGENT");
      expect((await db.user.findUniqueOrThrow({ where: { id: agentB.id } })).totpSecretEnc).not.toBeNull();
      expect(await findSession(token)).not.toBeNull();
      expect((await db.invitation.findUniqueOrThrow({ where: { id: invB.id } })).revokedAt).toBeNull();
      expect(await db.invitation.count({ where: { organizationId: orgB.id } })).toBe(1);
    });
  });

  describe("listTeam", () => {
    it("membres avec 2FA et dernière activité, invitations en attente uniquement", async () => {
      const org = await createTestOrg();
      const { user: owner } = await createTestUser({ orgId: org.id, role: "OWNER", withTotp: true });
      const { user: agent } = await createTestUser({ orgId: org.id, role: "AGENT" });
      const t1 = new Date("2026-11-01T10:00:00Z");
      const t2 = new Date("2026-11-02T10:00:00Z");
      await createSessionRecord(owner.id, {}, t1);
      await createSessionRecord(owner.id, {}, t2);

      const pending = freshEmail();
      await inviteMember(org.id, actorOf(owner, "OWNER"), pending, "AGENT");
      const revoked = freshEmail();
      await inviteMember(org.id, actorOf(owner, "OWNER"), revoked, "AGENT");
      const rev = await db.invitation.findFirstOrThrow({ where: { email: revoked } });
      await cancelInvitation(org.id, actorOf(owner, "OWNER"), rev.id);
      const expired = freshEmail();
      await inviteMember(org.id, actorOf(owner, "OWNER"), expired, "AGENT");
      await db.invitation.updateMany({ where: { email: expired }, data: { expiresAt: new Date(Date.now() - 1000) } });
      const accepted = freshEmail();
      await inviteMember(org.id, actorOf(owner, "OWNER"), accepted, "AGENT");
      await db.invitation.updateMany({ where: { email: accepted }, data: { acceptedAt: new Date() } });

      const team = await listTeam(org.id);
      const o = team.members.find((m) => m.userId === owner.id)!;
      const a = team.members.find((m) => m.userId === agent.id)!;
      expect(team.members).toHaveLength(2);
      expect(o).toMatchObject({ role: "OWNER", email: owner.email, mfaEnabled: true });
      expect(o.lastSeenAt?.toISOString()).toBe(t2.toISOString());
      expect(a).toMatchObject({ role: "AGENT", mfaEnabled: false, lastSeenAt: null });
      expect(team.invitations.map((i) => i.email)).toEqual([pending]);
    });
  });
});
