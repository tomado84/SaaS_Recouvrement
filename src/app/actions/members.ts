"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { isRole } from "@/lib/domain/roles";
import {
  cancelInvitation,
  changeMemberRole,
  inviteMember,
  removeMember,
  resendInvitation,
  resetMemberMfa,
  type InviteResult,
} from "@/lib/server/auth/members";
import { requireOrg } from "@/lib/server/tenant";

/**
 * Actions de l'écran Équipe. Chacune résout elle-même l'agence et l'utilisateur (requireOrg) et
 * vérifie le droit `org.members` : l'acteur n'est jamais lu dans le formulaire. Les identifiants
 * de cible reçus sont ensuite cherchés uniquement dans l'agence courante (members.ts).
 */
export type TeamActionState = { error?: string; success?: string; link?: string } | undefined;

const Id = z.string().min(1).max(64);
const Slug = z.string().min(1).max(100);
const CONFIRM_REQUIRED = "Cochez la case de confirmation pour continuer.";

async function context(formData: FormData) {
  const slug = Slug.safeParse(formData.get("orgSlug"));
  if (!slug.success) return null;
  const ctx = await requireOrg(slug.data);
  ctx.assert("org.members");
  return { ctx, actor: { userId: ctx.user.id, role: ctx.role } };
}

const INVALID_FORM: TeamActionState = { error: "Formulaire invalide." };

/** Lien affiché à l'écran si l'email n'est pas parti, ou hors production (Brevo pas encore configuré). */
function withLink(r: Extract<InviteResult, { ok: true }>, success: string): TeamActionState {
  const showLink = !r.emailSent || process.env.NODE_ENV !== "production";
  return {
    success: r.emailSent ? success : "Invitation créée, mais l'email n'a pas pu être envoyé : transmettez le lien ci-dessous.",
    ...(showLink && { link: r.link }),
  };
}

export async function inviteMemberAction(_prev: TeamActionState, formData: FormData): Promise<TeamActionState> {
  const c = await context(formData);
  if (!c) return INVALID_FORM;
  const email = z.string().min(1).max(320).safeParse(formData.get("email"));
  const role = formData.get("role");
  if (!email.success || !isRole(role)) return INVALID_FORM;
  const r = await inviteMember(c.ctx.org.id, c.actor, email.data, role);
  if (!r.ok) return { error: r.error };
  refresh();
  return withLink(r, "Invitation envoyée.");
}

export async function resendInvitationAction(_prev: TeamActionState, formData: FormData): Promise<TeamActionState> {
  const c = await context(formData);
  const id = Id.safeParse(formData.get("invitationId"));
  if (!c || !id.success) return INVALID_FORM;
  const r = await resendInvitation(c.ctx.org.id, c.actor, id.data);
  if (!r.ok) return { error: r.error };
  refresh();
  return withLink(r, "Invitation renvoyée.");
}

export async function cancelInvitationAction(_prev: TeamActionState, formData: FormData): Promise<TeamActionState> {
  const c = await context(formData);
  const id = Id.safeParse(formData.get("invitationId"));
  if (!c || !id.success) return INVALID_FORM;
  const r = await cancelInvitation(c.ctx.org.id, c.actor, id.data);
  if (!r.ok) return { error: r.error };
  refresh();
  return { success: "Invitation annulée." };
}

export async function changeRoleAction(_prev: TeamActionState, formData: FormData): Promise<TeamActionState> {
  const c = await context(formData);
  const userId = Id.safeParse(formData.get("userId"));
  const role = formData.get("role");
  if (!c || !userId.success || !isRole(role)) return INVALID_FORM;
  const r = await changeMemberRole(c.ctx.org.id, c.actor, userId.data, role);
  if (!r.ok) return { error: r.error };
  refresh();
  return { success: "Rôle modifié." };
}

export async function removeMemberAction(_prev: TeamActionState, formData: FormData): Promise<TeamActionState> {
  const c = await context(formData);
  const userId = Id.safeParse(formData.get("userId"));
  if (!c || !userId.success) return INVALID_FORM;
  if (formData.get("confirm") !== "oui") return { error: CONFIRM_REQUIRED };
  const r = await removeMember(c.ctx.org.id, c.actor, userId.data);
  if (!r.ok) return { error: r.error };
  refresh();
  return { success: "Membre retiré de l'agence." };
}

export async function resetMfaAction(_prev: TeamActionState, formData: FormData): Promise<TeamActionState> {
  const c = await context(formData);
  const userId = Id.safeParse(formData.get("userId"));
  if (!c || !userId.success) return INVALID_FORM;
  if (formData.get("confirm") !== "oui") return { error: CONFIRM_REQUIRED };
  const r = await resetMemberMfa(c.ctx.org.id, c.actor, userId.data);
  if (!r.ok) return { error: r.error };
  refresh();
  return { success: "Double authentification réinitialisée. Le membre devra la configurer à sa prochaine connexion." };
}
