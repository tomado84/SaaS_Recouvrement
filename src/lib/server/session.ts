import "server-only";
import { cookies, headers } from "next/headers";
import { connection } from "next/server";
import { clientIpFromForwardedFor } from "@/lib/domain/auth-rules";
import { getTrustedProxyHops } from "./env";
import {
  createSessionRecord,
  findSession,
  markMfaVerifiedAndRotate,
  revokeSessionByToken,
  type ClientMeta,
  type SessionInfo,
} from "./auth/sessions";

/**
 * Couche cookie des sessions en base (voir `auth/sessions.ts`). Le cookie contient le jeton brut ;
 * la base n'en garde que l'empreinte. `startSession`, `completeMfa` et `endSession` écrivent le
 * cookie : à appeler uniquement depuis une Server Function ou un Route Handler.
 */
const COOKIE = "session";
const MAX_AGE_S = 60 * 60 * 8; // journée de travail, aligné sur l'expiration absolue

export type { ClientMeta, SessionInfo };

async function setCookie(token: string) {
  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: MAX_AGE_S,
  });
}

export async function getClientMeta(): Promise<ClientMeta> {
  const h = await headers();
  const ip = clientIpFromForwardedFor(h.get("x-forwarded-for"), getTrustedProxyHops());
  const userAgent = h.get("user-agent") || undefined;
  return { ip, userAgent };
}

/** Ouvre une session (2FA en attente) et pose le cookie. */
export async function startSession(userId: string): Promise<void> {
  const { token } = await createSessionRecord(userId, await getClientMeta());
  await setCookie(token);
}

export async function readSession(): Promise<SessionInfo | null> {
  // findSession calcule l'heure courante (expiration, lastSeenAt) : connection() marque d'abord le
  // rendu comme lié à la requête, sinon Next signale une valeur instable lors du prérendu.
  await connection();
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  return findSession(token);
}

/** 2FA validée : renouvelle la session (nouveau jeton) et remplace le cookie. */
export async function completeMfa(sessionId: string): Promise<void> {
  const { token } = await markMfaVerifiedAndRotate(sessionId, await getClientMeta());
  await setCookie(token);
}

/** Déconnexion : révoque la session en base (même expirée ou inactive) et supprime le cookie. */
export async function endSession(): Promise<void> {
  const store = await cookies();
  const token = store.get(COOKIE)?.value;
  if (token) await revokeSessionByToken(token);
  store.delete(COOKIE);
}
