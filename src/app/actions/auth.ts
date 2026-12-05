"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { checkCredentials, confirmEnrollment, LOGIN_ERROR, verifySecondFactor } from "@/lib/server/auth/login";
import { revokeSession, wasRotatedByMfa } from "@/lib/server/auth/sessions";
import { safeNextPath } from "@/lib/domain/auth-rules";
import { completeMfa, endSession, getClientMeta, readSession, startSession } from "@/lib/server/session";

// L'email est normalisé (espaces, majuscules) par checkCredentials : pas de validation de format ici.
const LoginSchema = z.object({ email: z.string().min(1).max(320), password: z.string().min(1).max(1024) });
const CodeSchema = z.string().trim().min(1).max(64);

const SESSION_NOT_RENEWED = "Votre session a expiré ou a déjà été validée. Rechargez la page ou reconnectez-vous.";
const ENROLL_SESSION_NOT_RENEWED =
  "Votre session n'a pas pu être renouvelée : pour continuer, un code de votre application vous sera demandé, ou vous devrez peut-être vous reconnecter.";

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
    // Un autre onglet a déjà validé la 2FA et posé le nouveau cookie : ne pas l'effacer.
    if (result.rotated) redirect(next);
    if (result.sessionRevoked) {
      await endSession();
      redirect("/login?raison=2fa");
    }
    return { error: result.error };
  }
  try {
    await completeMfa(session.sessionId);
  } catch (err) {
    // Session devenue invalide entre la vérification et le renouvellement (deux soumissions
    // simultanées, expiration) : message plutôt qu'une erreur 500.
    if (await wasRotatedByMfa(session.sessionId)) redirect(next);
    console.error("[auth] échec du renouvellement de session après la 2FA", err);
    return { error: SESSION_NOT_RENEWED };
  }
  redirect(next);
}

/** `backupCodes` n'est renvoyé qu'une fois, dans l'état de l'action : jamais dans une URL ni un cookie. */
export type EnrollState = { error?: string; warning?: string; backupCodes?: string[] } | undefined;

export async function confirmEnroll(_prev: EnrollState, formData: FormData): Promise<EnrollState> {
  const session = await readSession();
  if (!session) redirect("/login");
  const code = CodeSchema.safeParse(formData.get("code"));
  if (!code.success) return { error: "Code invalide." };
  const result = await confirmEnrollment(session.userId, session.sessionId, code.data);
  if (!result.ok) return { error: result.error };
  // La session est renouvelée : l'ancien identifiant n'est plus valable après cet appel.
  if (!session.mfaVerified) {
    try {
      await completeMfa(session.sessionId);
    } catch (err) {
      // La 2FA est activée : les codes de secours doivent être affichés malgré tout (ils ne le seront
      // plus jamais). La session n'est pas validée : un code sera redemandé pour continuer.
      console.error("[auth] échec du renouvellement de session après l'enrôlement", err);
      return { backupCodes: result.backupCodes, warning: ENROLL_SESSION_NOT_RENEWED };
    }
  }
  return { backupCodes: result.backupCodes };
}

export async function logout() {
  await endSession();
  redirect("/login");
}
