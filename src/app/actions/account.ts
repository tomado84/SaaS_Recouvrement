"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { z } from "zod";
import { regenerateBackupCodes } from "@/lib/server/auth/login";
import {
  changePassword,
  RESET_CONFIRMATION,
  RESET_INVALID,
  requestPasswordReset,
  resetPassword,
} from "@/lib/server/auth/password";
import { revokeOwnSession } from "@/lib/server/auth/sessions";
import { logSecurityEvent } from "@/lib/server/auth/security-events";
import { getClientMeta, readSession } from "@/lib/server/session";

const PasswordField = z.string().max(1024);
const MISMATCH = "Les deux mots de passe ne correspondent pas.";

/** Session dont la 2FA est validée, sinon redirection (même règle que la page /compte). */
async function requireVerifiedSession() {
  const session = await readSession();
  if (!session) redirect("/login");
  if (!session.mfaVerified) redirect("/login/2fa");
  return session;
}

// ---------------------------------------------------------------- Mot de passe oublié (public)

export type ForgotState = { message?: string } | undefined;

/**
 * Réponse toujours identique, que le compte existe ou non, et même si la limite est atteinte.
 * Jeton, email et journalisation sont exécutés après la réponse : le temps de réponse ne dépend
 * pas de l'existence du compte.
 */
export async function forgotPassword(_prev: ForgotState, formData: FormData): Promise<ForgotState> {
  const email = z.string().min(1).max(320).safeParse(formData.get("email"));
  if (email.success) {
    const { deferred } = await requestPasswordReset(email.data, await getClientMeta());
    after(deferred);
  }
  return { message: RESET_CONFIRMATION };
}

export type ResetState = { error?: string } | undefined;

export async function submitNewPassword(_prev: ResetState, formData: FormData): Promise<ResetState> {
  const parsed = z
    .object({ token: z.string().min(1).max(128), password: PasswordField, confirm: PasswordField })
    .safeParse({ token: formData.get("token"), password: formData.get("password"), confirm: formData.get("confirm") });
  if (!parsed.success) return { error: RESET_INVALID };
  if (parsed.data.password !== parsed.data.confirm) return { error: MISMATCH };
  const result = await resetPassword(parsed.data.token, parsed.data.password, await getClientMeta());
  if (!result.ok) return { error: result.error };
  redirect("/login?raison=mot-de-passe");
}

// ---------------------------------------------------------------- Mon compte (2FA validée)

export type ChangePasswordState = { error?: string; success?: string } | undefined;

export async function changePasswordAction(_prev: ChangePasswordState, formData: FormData): Promise<ChangePasswordState> {
  const session = await requireVerifiedSession();
  const parsed = z
    .object({ current: PasswordField, password: PasswordField, confirm: PasswordField })
    .safeParse({ current: formData.get("current"), password: formData.get("password"), confirm: formData.get("confirm") });
  if (!parsed.success) return { error: "Formulaire invalide." };
  if (parsed.data.password !== parsed.data.confirm) return { error: MISMATCH };
  const result = await changePassword(session.userId, session.sessionId, parsed.data.current, parsed.data.password);
  if (!result.ok) return { error: result.error };
  refresh();
  return { success: "Mot de passe modifié. Vos autres sessions ont été fermées." };
}

/** Les codes ne transitent que par l'état de l'action : affichés une seule fois. */
export type BackupCodesState = { error?: string; codes?: string[] } | undefined;

export async function regenerateBackupCodesAction(): Promise<BackupCodesState> {
  const session = await requireVerifiedSession();
  try {
    return { codes: await regenerateBackupCodes(session.userId) };
  } catch {
    return { error: "Impossible de régénérer les codes de secours." };
  }
}

export async function revokeSessionAction(formData: FormData): Promise<void> {
  const session = await requireVerifiedSession();
  const target = z.string().min(1).max(64).safeParse(formData.get("sessionId"));
  if (!target.success) return;
  // Limité aux sessions de l'utilisateur courant, jamais la session courante.
  const revoked = await revokeOwnSession(session.userId, session.sessionId, target.data);
  if (revoked) {
    await logSecurityEvent("SESSION_REVOKED", {
      userId: session.userId,
      meta: await getClientMeta(),
      metadata: { reason: "user_revoked", sessionId: target.data },
    });
  }
  refresh();
}
