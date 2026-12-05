import { canManageRole, wouldLeaveNoOwner } from "@/lib/domain/auth-rules";
import { can, type Role } from "@/lib/domain/permissions";
import { isRole } from "@/lib/domain/roles";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "../db";
import { mfaResetByAdminEmail, sendMail } from "../mail";
import { clearUserMfa } from "./admin-accounts";
import { createInvitation, revokeInvitation } from "./invitations";
import { logSecurityEvent } from "./security-events";
import { revokeAllSessions } from "./sessions";

/**
 * Gestion des membres d'une agence (écran Équipe). L'acteur est TOUJOURS construit côté serveur à
 * partir du contexte `requireOrg` ; son rôle est de plus relu en base (dans la transaction quand une
 * règle « dernier propriétaire » est en jeu) : un rôle annoncé plus élevé que le rôle réel est ignoré.
 * Toute cible (membre, invitation) est cherchée dans l'agence `orgId`, jamais ailleurs.
 */
export type Result = { ok: true } | { ok: false; error: string };
export type Actor = { userId: string; role: Role };

export const NOT_ALLOWED = "Vous n'avez pas le droit de gérer l'équipe de cette agence.";
export const MEMBER_NOT_FOUND = "Membre introuvable.";
export const INVITATION_NOT_FOUND = "Invitation introuvable.";
export const LAST_OWNER = "L'agence doit garder au moins un propriétaire.";
export const SELF_ROLE = "Vous ne pouvez pas modifier votre propre rôle.";
export const SELF_REMOVE = "Vous ne pouvez pas vous retirer vous-même de l'agence.";
export const SELF_MFA = "Gérez votre propre double authentification depuis la page Mon compte.";
export const ROLE_NOT_ALLOWED = "Vous ne pouvez pas attribuer ce rôle.";
export const TARGET_NOT_ALLOWED = "Vous ne pouvez pas gérer ce membre.";
export const MULTI_ORG_MFA = "Ce compte appartient aussi à une autre agence : contactez le support Mandato.";

const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });

type Tx = Prisma.TransactionClient;
type MemberRow = { userId: string; role: Role };

/**
 * Verrouille les adhésions de l'agence (SELECT … FOR UPDATE) puis les relit : deux changements
 * concurrents sur la même agence s'exécutent l'un après l'autre, le second voit l'état validé du premier.
 */
async function lockMembers(tx: Tx, orgId: string): Promise<MemberRow[]> {
  await tx.$queryRaw`SELECT id FROM "Membership" WHERE "organizationId" = ${orgId} FOR UPDATE`;
  const rows = await tx.membership.findMany({ where: { organizationId: orgId }, select: { userId: true, role: true } });
  return rows.map((r) => ({ userId: r.userId, role: r.role as Role }));
}

/** Rôle réel de l'acteur dans l'agence, s'il y a le droit `org.members` ; sinon null. */
function effectiveRole(members: MemberRow[], actor: Actor): Role | null {
  const real = members.find((m) => m.userId === actor.userId)?.role;
  if (!real || !can(real, "org.members") || !can(actor.role, "org.members")) return null;
  return real;
}

async function actorRole(orgId: string, actor: Actor): Promise<Role | null> {
  if (!can(actor.role, "org.members")) return null;
  const m = await db.membership.findUnique({
    where: { userId_organizationId: { userId: actor.userId, organizationId: orgId } },
    select: { role: true },
  });
  return m && can(m.role as Role, "org.members") ? (m.role as Role) : null;
}

export async function changeMemberRole(orgId: string, actor: Actor, targetUserId: string, newRole: Role): Promise<Result> {
  if (!can(actor.role, "org.members")) return fail(NOT_ALLOWED);
  if (!isRole(newRole)) return fail("Rôle invalide.");
  if (targetUserId === actor.userId) return fail(SELF_ROLE);

  return db.$transaction(async (tx) => {
    const members = await lockMembers(tx, orgId);
    const role = effectiveRole(members, actor);
    if (!role) return fail(NOT_ALLOWED);
    const target = members.find((m) => m.userId === targetUserId);
    if (!target) return fail(MEMBER_NOT_FOUND);
    // Seul un changement qui retire un propriétaire peut en réduire le nombre.
    if (target.role === "OWNER" && wouldLeaveNoOwner(members, { userId: targetUserId, newRole })) return fail(LAST_OWNER);
    if (!canManageRole(role, target.role)) return fail(TARGET_NOT_ALLOWED);
    if (!canManageRole(role, newRole)) return fail(ROLE_NOT_ALLOWED);
    if (target.role === newRole) return { ok: true } as const;

    await tx.membership.update({
      where: { userId_organizationId: { userId: targetUserId, organizationId: orgId } },
      data: { role: newRole },
    });
    await tx.auditLog.create({
      data: {
        organizationId: orgId,
        userId: actor.userId,
        action: "member.role_changed",
        metadata: { targetUserId, from: target.role, to: newRole },
      },
    });
    return { ok: true } as const;
  });
}

/**
 * Retrait : l'accès tombe immédiatement (requireOrg ne trouve plus l'adhésion). Si la personne
 * n'appartient plus à aucune agence, toutes ses sessions sont révoquées ; sinon elles restent valables.
 * Les invitations encore valables qu'elle a créées dans cette agence sont révoquées dans la même
 * transaction (audit `invitation.revoked` pour chacune).
 */
export async function removeMember(orgId: string, actor: Actor, targetUserId: string): Promise<Result> {
  if (!can(actor.role, "org.members")) return fail(NOT_ALLOWED);
  if (targetUserId === actor.userId) return fail(SELF_REMOVE);

  const outcome = await db.$transaction(async (tx) => {
    const members = await lockMembers(tx, orgId);
    const role = effectiveRole(members, actor);
    if (!role) return fail(NOT_ALLOWED);
    const target = members.find((m) => m.userId === targetUserId);
    if (!target) return fail(MEMBER_NOT_FOUND);
    if (target.role === "OWNER" && wouldLeaveNoOwner(members, { userId: targetUserId, newRole: null })) return fail(LAST_OWNER);
    if (!canManageRole(role, target.role)) return fail(TARGET_NOT_ALLOWED);

    await tx.membership.delete({ where: { userId_organizationId: { userId: targetUserId, organizationId: orgId } } });
    await tx.auditLog.create({
      data: { organizationId: orgId, userId: actor.userId, action: "member.removed", metadata: { targetUserId, role: target.role } },
    });
    // Mise à jour conditionnelle avec RETURNING : seules les invitations réellement révoquées ici sont
    // auditées (une acceptation concurrente déjà validée n'est pas touchée).
    const now = new Date();
    const revoked = await tx.$queryRaw<{ id: string }[]>`
      UPDATE "Invitation" SET "revokedAt" = ${now}::timestamp(3)
      WHERE "organizationId" = ${orgId} AND "invitedById" = ${targetUserId}
        AND "acceptedAt" IS NULL AND "revokedAt" IS NULL AND "expiresAt" > ${now}::timestamp(3)
      RETURNING "id"`;
    if (revoked.length > 0) {
      await tx.auditLog.createMany({
        data: revoked.map((r) => ({
          organizationId: orgId,
          userId: actor.userId,
          action: "invitation.revoked",
          metadata: { invitationId: r.id, reason: "inviter_removed", targetUserId },
        })),
      });
    }
    const remaining = await tx.membership.count({ where: { userId: targetUserId } });
    if (remaining === 0) await revokeAllSessions(targetUserId, undefined, new Date(), tx);
    return { ok: true as const, remaining };
  });
  if (!outcome.ok) return outcome;

  if (outcome.remaining === 0) {
    await logSecurityEvent("SESSION_REVOKED", {
      userId: targetUserId,
      metadata: { reason: "removed_from_last_org", orgId, byUserId: actor.userId },
    });
  }
  return { ok: true };
}

/**
 * Réinitialisation de la 2FA d'un membre (téléphone perdu). Refusée si le compte appartient à une
 * autre agence : le secret TOTP est attaché au compte, une agence ne doit pas affaiblir l'accès à une autre.
 */
export async function resetMemberMfa(orgId: string, actor: Actor, targetUserId: string): Promise<Result> {
  if (!can(actor.role, "org.members")) return fail(NOT_ALLOWED);
  if (targetUserId === actor.userId) return fail(SELF_MFA);

  const outcome = await db.$transaction(async (tx) => {
    const members = await lockMembers(tx, orgId);
    const role = effectiveRole(members, actor);
    if (!role) return fail(NOT_ALLOWED);
    const target = members.find((m) => m.userId === targetUserId);
    if (!target) return fail(MEMBER_NOT_FOUND);
    if (!canManageRole(role, target.role)) return fail(TARGET_NOT_ALLOWED);
    // Verrou sur le compte, puis contrôle des autres adhésions.
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${targetUserId} FOR UPDATE`;
    const others = await tx.membership.count({ where: { userId: targetUserId, organizationId: { not: orgId } } });
    if (others > 0) return fail(MULTI_ORG_MFA);

    const user = await clearUserMfa(tx, targetUserId);
    await revokeAllSessions(targetUserId, undefined, new Date(), tx);
    const org = await tx.organization.findUniqueOrThrow({ where: { id: orgId }, select: { name: true } });
    await tx.auditLog.create({
      data: { organizationId: orgId, userId: actor.userId, action: "member.mfa_reset", metadata: { targetUserId } },
    });
    return { ok: true as const, email: user.email, orgName: org.name };
  });
  if (!outcome.ok) return outcome;

  try {
    await sendMail({ to: outcome.email, ...mfaResetByAdminEmail({ orgName: outcome.orgName }) });
  } catch (err) {
    console.error("[members] échec de l'envoi de l'email de réinitialisation de la 2FA", err);
  }
  await logSecurityEvent("MFA_RESET", { userId: targetUserId, metadata: { byUserId: actor.userId, orgId } });
  return { ok: true };
}

// ---------------------------------------------------------------- Invitations

export type InviteResult = { ok: true; link: string; emailSent: boolean } | { ok: false; error: string };

/** Invitation depuis l'écran Équipe (l'audit `invitation.created` est écrit par createInvitation). */
export async function inviteMember(orgId: string, actor: Actor, email: string, role: Role): Promise<InviteResult> {
  const real = await actorRole(orgId, actor);
  if (!real) return { ok: false, error: NOT_ALLOWED };
  return createInvitation({ orgId, email, role, invitedBy: { userId: actor.userId, role: real } });
}

async function pendingInvitation(orgId: string, invitationId: string) {
  if (!invitationId) return null;
  return db.invitation.findFirst({
    where: { id: invitationId, organizationId: orgId, acceptedAt: null, revokedAt: null },
    select: { id: true, email: true, role: true },
  });
}

/** « Renvoyer » : nouvelle invitation pour le même email et le même rôle (la précédente est révoquée). */
export async function resendInvitation(orgId: string, actor: Actor, invitationId: string): Promise<InviteResult> {
  const real = await actorRole(orgId, actor);
  if (!real) return { ok: false, error: NOT_ALLOWED };
  const inv = await pendingInvitation(orgId, invitationId);
  if (!inv) return { ok: false, error: INVITATION_NOT_FOUND };
  if (!canManageRole(real, inv.role as Role)) return { ok: false, error: ROLE_NOT_ALLOWED };
  return createInvitation({ orgId, email: inv.email, role: inv.role as Role, invitedBy: { userId: actor.userId, role: real } });
}

export async function cancelInvitation(orgId: string, actor: Actor, invitationId: string): Promise<Result> {
  const real = await actorRole(orgId, actor);
  if (!real) return fail(NOT_ALLOWED);
  const inv = await pendingInvitation(orgId, invitationId);
  if (!inv) return fail(INVITATION_NOT_FOUND);
  if (!canManageRole(real, inv.role as Role)) return fail(ROLE_NOT_ALLOWED);
  if (!(await revokeInvitation(orgId, inv.id))) return fail(INVITATION_NOT_FOUND);
  await db.auditLog.create({
    data: { organizationId: orgId, userId: actor.userId, action: "invitation.revoked", metadata: { invitationId: inv.id } },
  });
  return { ok: true };
}

// ---------------------------------------------------------------- Lecture (page Équipe)

export type TeamMember = {
  userId: string;
  name: string | null;
  email: string;
  role: Role;
  mfaEnabled: boolean;
  lastSeenAt: Date | null;
};
export type PendingInvitation = { id: string; email: string; role: Role; expiresAt: Date; createdAt: Date };

export async function listTeam(orgId: string, now: Date = new Date()): Promise<{ members: TeamMember[]; invitations: PendingInvitation[] }> {
  const memberships = await db.membership.findMany({
    where: { organizationId: orgId },
    select: { role: true, user: { select: { id: true, name: true, email: true, totpEnabledAt: true } } },
    orderBy: { user: { email: "asc" } },
  });
  const userIds = memberships.map((m) => m.user.id);
  const lastSeen = userIds.length
    ? await db.session.groupBy({ by: ["userId"], where: { userId: { in: userIds } }, _max: { lastSeenAt: true } })
    : [];
  const lastSeenBy = new Map(lastSeen.map((s) => [s.userId, s._max.lastSeenAt]));

  const invitations = await db.invitation.findMany({
    where: { organizationId: orgId, acceptedAt: null, revokedAt: null, expiresAt: { gt: now } },
    select: { id: true, email: true, role: true, expiresAt: true, createdAt: true },
    orderBy: { createdAt: "desc" },
  });

  return {
    members: memberships.map((m) => ({
      userId: m.user.id,
      name: m.user.name,
      email: m.user.email,
      role: m.role as Role,
      mfaEnabled: m.user.totpEnabledAt !== null,
      lastSeenAt: lastSeenBy.get(m.user.id) ?? null,
    })),
    invitations: invitations.map((i) => ({ ...i, role: i.role as Role })),
  };
}
