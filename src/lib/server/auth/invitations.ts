import bcrypt from "bcryptjs";
import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { canManageRole, checkPassword, ipRateLimitKey, normalizeEmail } from "@/lib/domain/auth-rules";
import type { Role } from "@/lib/domain/permissions";
import { db } from "../db";
import { generateToken, sha256 } from "../crypto";
import { getAppUrl } from "../env";
import { invitationEmail, sendMail } from "../mail";
import { hitRateLimit, LIMITS } from "./rate-limit";
import { logSecurityEvent } from "./security-events";
import type { ClientMeta } from "./sessions";

/**
 * Invitations : seul moyen de créer un compte (pas d'inscription publique). Le lien porte un jeton
 * aléatoire dont seule l'empreinte SHA-256 est stockée ; valable 7 jours, à usage unique.
 * Pas de « server-only » : utilisé aussi par les scripts d'administration (tsx).
 */
export const INVITATION_INVALID = "Invitation invalide ou expirée. Demandez-en une nouvelle à votre agence.";
export const INVITATION_TOO_MANY = "Trop de tentatives, réessayez plus tard.";
export const ALREADY_MEMBER = "Cette personne est déjà membre de l'agence.";
export const INVITE_ROLE_NOT_ALLOWED = "Vous ne pouvez pas inviter quelqu'un avec ce rôle.";
export const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const BCRYPT_COST = 12;

const ROLES = ["OWNER", "ADMIN", "MANAGER", "AGENT", "ACCOUNTANT", "VIEWER"] as const;
const EmailSchema = z.email().max(320);
const NameSchema = z.string().trim().min(1).max(100);

type Fail = { ok: false; error: string };
const invalid = (): Fail => ({ ok: false, error: INVITATION_INVALID });

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
}

/** Condition « invitation encore utilisable » (à combiner avec l'id ou l'empreinte). */
function activeWhere(now: Date) {
  return { acceptedAt: null, revokedAt: null, expiresAt: { gt: now }, organization: { deletedAt: null } };
}

/**
 * Réserve un essai sur la limite `invitationIp` (20 / heure), AVANT toute recherche du jeton :
 * à appeler à chaque action d'acceptation (pas à l'affichage de la page : plusieurs personnes d'un
 * même bureau ouvrent leur lien en même temps). IP inconnue → pas de limite.
 */
export async function reserveInvitationAttempt(meta: ClientMeta): Promise<boolean> {
  if (!meta.ip) return true;
  const [limit, windowSeconds] = LIMITS.invitationIp;
  const { allowed } = await hitRateLimit(`invitation:ip:${ipRateLimitKey(meta.ip)}`, limit, windowSeconds);
  if (!allowed) await logSecurityEvent("RATE_LIMITED", { meta, metadata: { action: "invitation" } });
  return allowed;
}

export async function createInvitation(input: {
  orgId: string;
  email: string;
  role: Role;
  /** null : réservé au script d'administration (invitation du propriétaire). */
  invitedBy: { userId: string; role: Role } | null;
}): Promise<{ ok: true; link: string; emailSent: boolean } | Fail> {
  const email = normalizeEmail(input.email);
  if (!EmailSchema.safeParse(email).success) return { ok: false, error: "Adresse email invalide." };
  if (!ROLES.includes(input.role)) return { ok: false, error: "Rôle invalide." };
  if (input.invitedBy && !canManageRole(input.invitedBy.role, input.role)) {
    return { ok: false, error: INVITE_ROLE_NOT_ALLOWED };
  }

  const org = await db.organization.findFirst({ where: { id: input.orgId, deletedAt: null }, select: { id: true, name: true } });
  if (!org) return { ok: false, error: "Agence introuvable." };
  const member = await db.membership.findFirst({ where: { organizationId: org.id, user: { email } }, select: { id: true } });
  if (member) return { ok: false, error: ALREADY_MEMBER };

  const token = generateToken();
  const now = new Date();
  const outcome = await db.$transaction(async (tx) => {
    // Une seule invitation active par email et par agence : la précédente est révoquée. L'acteur doit
    // pouvoir gérer le rôle de chaque invitation encore valable qu'il remplace (un ADMIN ne peut pas
    // annuler ou rétrograder une invitation OWNER/ADMIN en réinvitant la même adresse).
    const previous = await tx.invitation.findMany({
      where: { organizationId: org.id, email, acceptedAt: null, revokedAt: null },
      select: { id: true, role: true, expiresAt: true },
    });
    const invitedBy = input.invitedBy;
    if (invitedBy && previous.some((p) => p.expiresAt > now && !canManageRole(invitedBy.role, p.role as Role))) {
      return false;
    }
    if (previous.length > 0) {
      await tx.invitation.updateMany({
        where: { id: { in: previous.map((p) => p.id) }, revokedAt: null },
        data: { revokedAt: now },
      });
    }
    const created = await tx.invitation.create({
      data: {
        organizationId: org.id,
        email,
        role: input.role,
        tokenHash: sha256(token),
        invitedById: input.invitedBy?.userId ?? null,
        expiresAt: new Date(now.getTime() + INVITATION_TTL_MS),
      },
      select: { id: true },
    });
    await tx.auditLog.create({
      data: {
        organizationId: org.id,
        userId: input.invitedBy?.userId ?? null,
        action: "invitation.created",
        metadata: { invitationId: created.id, email, role: input.role },
      },
    });
    if (previous.length > 0) {
      await tx.auditLog.createMany({
        data: previous.map((p) => ({
          organizationId: org.id,
          userId: input.invitedBy?.userId ?? null,
          action: "invitation.revoked",
          metadata: { invitationId: p.id, replacedBy: created.id },
        })),
      });
    }
    return true;
  });
  if (!outcome) return { ok: false, error: INVITE_ROLE_NOT_ALLOWED };

  const link = `${getAppUrl()}/invitation/${token}`;
  const inviter = input.invitedBy
    ? await db.user.findUnique({ where: { id: input.invitedBy.userId }, select: { name: true } })
    : null;
  let emailSent = true;
  try {
    await sendMail({ to: email, ...invitationEmail({ orgName: org.name, inviterName: inviter?.name ?? undefined, role: input.role, link }) });
  } catch (err) {
    // L'invitation reste valable : le lien est renvoyé à l'appelant, qui peut le transmettre autrement.
    emailSent = false;
    console.error("[invitations] échec de l'envoi de l'email d'invitation", err);
  }
  return { ok: true, link, emailSent };
}

export async function lookupInvitation(
  token: string,
): Promise<{ id: string; orgName: string; email: string; role: Role; accountExists: boolean } | null> {
  if (!token) return null;
  const inv = await db.invitation.findFirst({
    where: { tokenHash: sha256(token), ...activeWhere(new Date()) },
    include: { organization: { select: { name: true } } },
  });
  if (!inv) return null;
  const user = await db.user.findUnique({ where: { email: inv.email }, select: { id: true } });
  return { id: inv.id, orgName: inv.organization.name, email: inv.email, role: inv.role as Role, accountExists: !!user };
}

/**
 * Création du compte à l'acceptation : utilisateur, adhésion et invitation consommée dans une
 * même transaction. L'invitation est marquée acceptée de façon conditionnelle (une seule
 * acceptation possible, même en parallèle). Si un compte existe déjà pour l'email, message générique :
 * la page aurait dû proposer le parcours « compte existant ».
 */
export async function acceptInvitationNewAccount(
  token: string,
  input: { name: string; password: string },
  meta: ClientMeta,
): Promise<{ ok: true; userId: string } | Fail> {
  if (!token) return invalid();
  const tokenHash = sha256(token);
  const pre = await db.invitation.findFirst({ where: { tokenHash, ...activeWhere(new Date()) } });
  if (!pre) return invalid();

  const name = NameSchema.safeParse(input.name);
  if (!name.success) return { ok: false, error: "Indiquez votre nom (100 caractères au plus)." };
  const pw = checkPassword(input.password, pre.email);
  if (!pw.ok) return { ok: false, error: pw.reason };
  const passwordHash = await bcrypt.hash(input.password, BCRYPT_COST);

  let result: { ok: true; userId: string; orgId: string } | Fail;
  try {
    result = await db.$transaction(async (tx) => {
      const now = new Date();
      if (await tx.user.findUnique({ where: { email: pre.email }, select: { id: true } })) return invalid();
      const marked = await tx.invitation.updateMany({ where: { id: pre.id, ...activeWhere(now) }, data: { acceptedAt: now } });
      if (marked.count !== 1) return invalid();
      const user = await tx.user.create({
        data: {
          email: pre.email,
          name: name.data,
          passwordHash,
          memberships: { create: { organizationId: pre.organizationId, role: pre.role } },
        },
        select: { id: true },
      });
      await tx.auditLog.create({
        data: { organizationId: pre.organizationId, userId: user.id, action: "invitation.accepted", metadata: { invitationId: pre.id, role: pre.role, newAccount: true } },
      });
      return { ok: true as const, userId: user.id, orgId: pre.organizationId };
    });
  } catch (err) {
    // Compte créé entre-temps pour le même email : la transaction est annulée.
    if (isUniqueViolation(err)) return invalid();
    throw err;
  }
  if (!result.ok) return result;

  await logSecurityEvent("INVITATION_ACCEPTED", {
    userId: result.userId,
    meta,
    metadata: { organizationId: result.orgId, invitationId: pre.id, newAccount: true },
  });
  return { ok: true, userId: result.userId };
}

/**
 * Compte existant : `userId` doit provenir d'une session dont la 2FA est validée (contrôlé par
 * l'action appelante). L'email du compte doit être celui de l'invitation. Si la personne est déjà
 * membre (adhésion ajoutée entre-temps), l'invitation est consommée et le rôle existant est conservé.
 */
export async function acceptInvitationExistingAccount(
  token: string,
  userId: string,
): Promise<{ ok: true; orgSlug: string } | Fail> {
  if (!token) return invalid();
  const tokenHash = sha256(token);
  const pre = await db.invitation.findFirst({
    where: { tokenHash, ...activeWhere(new Date()) },
    include: { organization: { select: { slug: true } } },
  });
  if (!pre) return invalid();
  const user = await db.user.findUnique({ where: { id: userId }, select: { id: true, email: true, disabledAt: true } });
  if (!user || user.disabledAt) return invalid();
  if (normalizeEmail(user.email) !== pre.email) {
    return { ok: false, error: "Cette invitation est destinée à une autre adresse email que celle de votre compte." };
  }

  const result = await db.$transaction(async (tx) => {
    const now = new Date();
    const marked = await tx.invitation.updateMany({ where: { id: pre.id, ...activeWhere(now) }, data: { acceptedAt: now } });
    if (marked.count !== 1) return false;
    // ON CONFLICT DO NOTHING : déjà membre → rôle inchangé (une invitation ne modifie pas un rôle existant).
    const created = await tx.membership.createMany({
      data: [{ userId: user.id, organizationId: pre.organizationId, role: pre.role }],
      skipDuplicates: true,
    });
    await tx.auditLog.create({
      data: {
        organizationId: pre.organizationId,
        userId: user.id,
        action: "invitation.accepted",
        metadata: { invitationId: pre.id, role: pre.role, newAccount: false, alreadyMember: created.count === 0 },
      },
    });
    return true;
  });
  if (!result) return invalid();

  await logSecurityEvent("INVITATION_ACCEPTED", {
    userId: user.id,
    metadata: { organizationId: pre.organizationId, invitationId: pre.id, newAccount: false },
  });
  return { ok: true, orgSlug: pre.organization.slug };
}

/**
 * Annule une invitation en attente, uniquement si elle appartient à l'agence indiquée.
 * Renvoie true si une invitation a été annulée (l'appelant écrit l'audit).
 */
export async function revokeInvitation(orgId: string, invitationId: string): Promise<boolean> {
  const res = await db.invitation.updateMany({
    where: { id: invitationId, organizationId: orgId, acceptedAt: null, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  return res.count === 1;
}

/**
 * Script `agence:creer --renvoyer` : révoque les invitations de propriétaire encore en attente de
 * l'agence (quel que soit l'email), sauf celle dont l'empreinte est `keepTokenHash`, et écrit un
 * audit `invitation.revoked` pour chacune. Renvoie le nombre d'invitations remplacées.
 */
export async function replaceOtherOwnerInvitations(orgId: string, keepTokenHash: string): Promise<number> {
  return db.$transaction(async (tx) => {
    const now = new Date();
    const keep = await tx.invitation.findUnique({ where: { tokenHash: keepTokenHash }, select: { id: true } });
    const others = await tx.invitation.findMany({
      where: { organizationId: orgId, role: "OWNER", acceptedAt: null, revokedAt: null, tokenHash: { not: keepTokenHash } },
      select: { id: true },
    });
    if (others.length === 0) return 0;
    await tx.invitation.updateMany({ where: { id: { in: others.map((o) => o.id) }, revokedAt: null }, data: { revokedAt: now } });
    await tx.auditLog.createMany({
      data: others.map((o) => ({
        organizationId: orgId,
        userId: null,
        action: "invitation.revoked",
        metadata: { invitationId: o.id, replacedBy: keep?.id ?? null },
      })),
    });
    return others.length;
  });
}
