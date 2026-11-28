"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import {
  acceptInvitationExistingAccount,
  acceptInvitationNewAccount,
  INVITATION_INVALID,
  INVITATION_TOO_MANY,
  reserveInvitationAttempt,
} from "@/lib/server/auth/invitations";
import { revokeSession } from "@/lib/server/auth/sessions";
import { getClientMeta, readSession, startSession } from "@/lib/server/session";

const TokenSchema = z.string().min(1).max(128);
const NewAccountSchema = z.object({
  token: TokenSchema,
  name: z.string().max(200),
  password: z.string().max(1024),
  confirm: z.string().max(1024),
});

export type InvitationState = { error?: string } | undefined;

/** Compte inexistant : création du compte, ouverture d'une session (2FA en attente) puis enrôlement TOTP. */
export async function acceptNewAccount(_prev: InvitationState, formData: FormData): Promise<InvitationState> {
  const parsed = NewAccountSchema.safeParse({
    token: formData.get("token"),
    name: formData.get("name"),
    password: formData.get("password"),
    confirm: formData.get("confirm"),
  });
  if (!parsed.success) return { error: INVITATION_INVALID };
  const { token, name, password, confirm } = parsed.data;

  const meta = await getClientMeta();
  // Réservation AVANT la recherche du jeton (limite par IP).
  if (!(await reserveInvitationAttempt(meta))) return { error: INVITATION_TOO_MANY };
  if (password !== confirm) return { error: "Les deux mots de passe ne correspondent pas." };

  const result = await acceptInvitationNewAccount(token, { name, password }, meta);
  if (!result.ok) return { error: result.error };

  // Une éventuelle session d'un autre compte sur ce navigateur est fermée avant d'ouvrir la nouvelle.
  const previous = await readSession();
  if (previous) await revokeSession(previous.sessionId);
  await startSession(result.userId);
  redirect("/compte/2fa/activer");
}

/** Compte existant, connecté avec 2FA validée : ajoute l'adhésion à l'agence. */
export async function joinOrganization(_prev: InvitationState, formData: FormData): Promise<InvitationState> {
  const token = TokenSchema.safeParse(formData.get("token"));
  if (!token.success) return { error: INVITATION_INVALID };
  const back = `/invitation/${token.data}`;

  const session = await readSession();
  if (!session) redirect(`/login?next=${encodeURIComponent(back)}`);
  if (!session.mfaVerified) redirect(`/login/2fa?next=${encodeURIComponent(back)}`);

  if (!(await reserveInvitationAttempt(await getClientMeta()))) return { error: INVITATION_TOO_MANY };
  const result = await acceptInvitationExistingAccount(token.data, session.userId);
  if (!result.ok) return { error: result.error };
  redirect(`/app/${result.orgSlug}`);
}
