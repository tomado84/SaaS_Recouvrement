"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { checkCredentials, confirmEnrollment, LOGIN_ERROR, verifySecondFactor } from "@/lib/server/auth/login";
import { revokeSession } from "@/lib/server/auth/sessions";
import { safeNextPath } from "@/lib/domain/auth-rules";
import { completeMfa, endSession, getClientMeta, readSession, startSession } from "@/lib/server/session";

// L'email est normalisé (espaces, majuscules) par checkCredentials : pas de validation de format ici.
const LoginSchema = z.object({ email: z.string().min(1).max(320), password: z.string().min(1).max(1024) });
const CodeSchema = z.string().trim().min(1).max(64);

export type LoginState = { error?: string } | undefined;

export async function login(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const parsed = LoginSchema.safeParse({ email: formData.get("email"), password: formData.get("password") });
  if (!parsed.success) return { error: LOGIN_ERROR };
  const result = await checkCredentials(parsed.data.email, parsed.data.password, await getClientMeta());
  if (!result.ok) return { error: result.error };
  // Une éventuelle session précédente sur ce navigateur est fermée avant d'en ouvrir une nouvelle.
  const previous = await readSession();
  if (previous) await revokeSession(previous.sessionId);
  await startSession(result.userId);
  if (result.needsEnrollment) redirect("/compte/2fa/activer");
  // `next` (ex. retour vers une invitation) est revalidé ici et de nouveau sur /login/2fa.
  const next = safeNextPath(formData.get("next"));
  redirect(next ? `/login/2fa?next=${encodeURIComponent(next)}` : "/login/2fa");
}

export type MfaState = { error?: string } | undefined;

export async function submitMfa(_prev: MfaState, formData: FormData): Promise<MfaState> {
  const session = await readSession();
  if (!session) redirect("/login");
  const next = safeNextPath(formData.get("next")) ?? "/app";
  if (session.mfaVerified) redirect(next);
  const code = CodeSchema.safeParse(formData.get("code"));
  if (!code.success) return { error: "Code invalide." };
  const result = await verifySecondFactor(session.sessionId, session.userId, code.data, await getClientMeta());
  if (!result.ok) {
    if (result.sessionRevoked) {
      await endSession();
      redirect("/login?raison=2fa");
    }
    return { error: result.error };
  }
  await completeMfa(session.sessionId);
  redirect(next);
}

/** `backupCodes` n'est renvoyé qu'une fois, dans l'état de l'action : jamais dans une URL ni un cookie. */
export type EnrollState = { error?: string; backupCodes?: string[] } | undefined;

export async function confirmEnroll(_prev: EnrollState, formData: FormData): Promise<EnrollState> {
  const session = await readSession();
  if (!session) redirect("/login");
  const code = CodeSchema.safeParse(formData.get("code"));
  if (!code.success) return { error: "Code invalide." };
  const result = await confirmEnrollment(session.userId, code.data);
  if (!result.ok) return { error: result.error };
  // La session est renouvelée : l'ancien identifiant n'est plus valable après cet appel.
  if (!session.mfaVerified) await completeMfa(session.sessionId);
  return { backupCodes: result.backupCodes };
}

export async function logout() {
  await endSession();
  redirect("/login");
}
