import "server-only";
import { notFound, redirect } from "next/navigation";
import type { Prisma } from "@/generated/prisma/client";
import { can, type Action, type Role } from "@/lib/domain/permissions";
import { db } from "./db";
import { readSession } from "./session";

export class ForbiddenError extends Error {}

/**
 * Point d'entrée UNIQUE pour toute donnée métier : résout l'organisation depuis l'URL,
 * vérifie l'appartenance de l'utilisateur et renvoie un contexte à utiliser dans chaque requête
 * (`where: { organizationId: ctx.org.id }`). Ne jamais faire confiance à un id envoyé par le client.
 */
export async function requireOrg(slug: string) {
  const session = await readSession();
  if (!session) redirect("/login");
  // 2FA obligatoire : aucune donnée d'agence tant qu'elle n'est pas validée sur cette session.
  if (!session.mfaVerified) redirect("/login/2fa");
  const membership = await db.membership.findFirst({
    where: { userId: session.userId, organization: { slug, deletedAt: null } },
    include: { organization: true, user: { select: { id: true, name: true, email: true } } },
  });
  if (!membership) notFound();
  const role = membership.role as Role;
  return {
    org: membership.organization,
    user: membership.user,
    role,
    can: (action: Action) => can(role, action),
    assert(action: Action) {
      if (!can(role, action)) throw new ForbiddenError(`Action non autorisée : ${action}`);
    },
  };
}

export type TenantContext = Awaited<ReturnType<typeof requireOrg>>;

/**
 * Agence d'arrivée sur `/app` : la première (par nom puis slug, ordre stable) parmi celles, non
 * supprimées, dont l'utilisateur est membre ; null s'il n'en a aucune.
 */
export async function defaultOrgSlug(userId: string): Promise<string | null> {
  const membership = await db.membership.findFirst({
    where: { userId, organization: { deletedAt: null } },
    orderBy: [{ organization: { name: "asc" } }, { organization: { slug: "asc" } }],
    select: { organization: { select: { slug: true } } },
  });
  return membership?.organization.slug ?? null;
}

export async function audit(ctx: TenantContext, action: string, metadata?: Prisma.InputJsonValue) {
  await db.auditLog.create({
    data: { organizationId: ctx.org.id, userId: ctx.user.id, action, metadata },
  });
}
