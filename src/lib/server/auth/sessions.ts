import type { Prisma } from "@/generated/prisma/client";
import { db } from "../db";
import { generateToken, sha256 } from "../crypto";

/**
 * Sessions en base : le cookie porte un jeton aléatoire, seule son empreinte SHA-256 est stockée.
 * Expiration absolue 8 h après la création, expiration d'inactivité après 2 h sans passage.
 * Chaque fonction accepte `now` pour des tests déterministes.
 */
export const SESSION_ABSOLUTE_MS = 8 * 60 * 60 * 1000;
export const SESSION_IDLE_MS = 2 * 60 * 60 * 1000;
const LAST_SEEN_THROTTLE_MS = 60 * 1000;

export type SessionInfo = { sessionId: string; userId: string; mfaVerified: boolean };
export type ClientMeta = { ip?: string; userAgent?: string };

function metaData(meta: ClientMeta) {
  return { ip: meta.ip ?? null, userAgent: meta.userAgent ?? null };
}

export async function createSessionRecord(
  userId: string,
  meta: ClientMeta,
  now: Date = new Date(),
): Promise<{ token: string; sessionId: string }> {
  const token = generateToken();
  const session = await db.session.create({
    data: {
      tokenHash: sha256(token),
      userId,
      createdAt: now,
      lastSeenAt: now,
      expiresAt: new Date(now.getTime() + SESSION_ABSOLUTE_MS),
      ...metaData(meta),
    },
    select: { id: true },
  });
  return { token, sessionId: session.id };
}

export async function findSession(token: string, now: Date = new Date()): Promise<SessionInfo | null> {
  if (!token) return null;
  const session = await db.session.findUnique({
    where: { tokenHash: sha256(token) },
    include: { user: { select: { disabledAt: true } } },
  });
  if (!session || session.revokedAt || session.user.disabledAt) return null;
  if (now.getTime() >= session.expiresAt.getTime()) return null;
  const idle = now.getTime() - session.lastSeenAt.getTime();
  if (idle > SESSION_IDLE_MS) return null;
  if (idle > LAST_SEEN_THROTTLE_MS) {
    await db.session.update({ where: { id: session.id }, data: { lastSeenAt: now } });
  }
  return { sessionId: session.id, userId: session.userId, mfaVerified: session.mfaVerifiedAt !== null };
}

/**
 * Validation de la 2FA : révoque la session courante et en crée une nouvelle (nouveau jeton)
 * avec `mfaVerifiedAt`, pour éviter la fixation de session. L'expiration absolue de la session
 * d'origine est conservée (8 h depuis la connexion, pas depuis la 2FA).
 */
export async function markMfaVerifiedAndRotate(
  sessionId: string,
  meta: ClientMeta,
  now: Date = new Date(),
): Promise<{ token: string }> {
  const token = generateToken();
  await db.$transaction(async (tx) => {
    // Mêmes règles que findSession : révoquée, expirée, inactive depuis plus de 2 h ou compte désactivé.
    const old = await tx.session.findUnique({ where: { id: sessionId }, include: { user: { select: { disabledAt: true } } } });
    if (
      !old ||
      old.revokedAt ||
      old.user.disabledAt ||
      now.getTime() >= old.expiresAt.getTime() ||
      now.getTime() - old.lastSeenAt.getTime() > SESSION_IDLE_MS
    ) {
      throw new Error("Session invalide");
    }
    // Garde contre une double rotation concurrente : une seule révocation réussit.
    const revoked = await tx.session.updateMany({ where: { id: sessionId, revokedAt: null }, data: { revokedAt: now } });
    if (revoked.count !== 1) throw new Error("Session invalide");
    await tx.session.create({
      data: {
        tokenHash: sha256(token),
        userId: old.userId,
        createdAt: now,
        lastSeenAt: now,
        expiresAt: old.expiresAt,
        mfaVerifiedAt: now,
        ...metaData(meta),
      },
    });
  });
  return { token };
}

/**
 * true si la session `sessionId` a été révoquée PAR une rotation 2FA (`markMfaVerifiedAndRotate`) :
 * la rotation révoque l'ancienne session et crée, au même instant exact, une session validée du même
 * utilisateur. Sert à reconnaître la seconde soumission d'un code envoyée depuis un autre onglet.
 */
export async function wasRotatedByMfa(sessionId: string): Promise<boolean> {
  const old = await db.session.findUnique({ where: { id: sessionId }, select: { userId: true, revokedAt: true } });
  if (!old?.revokedAt) return false;
  const successor = await db.session.findFirst({
    where: { userId: old.userId, createdAt: old.revokedAt, mfaVerifiedAt: old.revokedAt },
    select: { id: true },
  });
  return successor !== null;
}

export async function revokeSession(sessionId: string, now: Date = new Date()): Promise<void> {
  await db.session.updateMany({ where: { id: sessionId, revokedAt: null }, data: { revokedAt: now } });
}

/**
 * Déconnexion : révoque la session par l'empreinte du jeton du cookie, même si elle est déjà expirée
 * ou inactive (findSession ne la retrouverait plus). Jeton vide : rien à faire.
 */
export async function revokeSessionByToken(token: string, now: Date = new Date()): Promise<void> {
  if (!token) return;
  await db.session.updateMany({ where: { tokenHash: sha256(token), revokedAt: null }, data: { revokedAt: now } });
}

/**
 * Révoque toutes les sessions actives d'un utilisateur (sauf `exceptSessionId`). Avec `tx`, la
 * révocation fait partie de la transaction de l'appelant : elle est validée (ou annulée) avec le
 * changement qui la motive (2FA réinitialisée, mot de passe changé, compte désactivé…).
 */
export async function revokeAllSessions(
  userId: string,
  exceptSessionId?: string,
  now: Date = new Date(),
  tx: Prisma.TransactionClient = db,
): Promise<void> {
  await tx.session.updateMany({
    where: { userId, revokedAt: null, ...(exceptSessionId && { id: { not: exceptSessionId } }) },
    data: { revokedAt: now },
  });
}

/**
 * Révocation depuis « Mon compte » : la session visée doit appartenir à l'utilisateur et ne pas être
 * la session courante (on se déconnecte autrement). Renvoie true si une session a été révoquée.
 */
export async function revokeOwnSession(
  userId: string,
  currentSessionId: string,
  targetSessionId: string,
  now: Date = new Date(),
): Promise<boolean> {
  if (!targetSessionId || targetSessionId === currentSessionId) return false;
  const res = await db.session.updateMany({
    where: { id: targetSessionId, userId, revokedAt: null },
    data: { revokedAt: now },
  });
  return res.count === 1;
}

export async function listActiveSessions(
  userId: string,
  now: Date = new Date(),
): Promise<{ id: string; createdAt: Date; lastSeenAt: Date; ip: string | null; userAgent: string | null }[]> {
  return db.session.findMany({
    where: {
      userId,
      revokedAt: null,
      expiresAt: { gt: now },
      lastSeenAt: { gte: new Date(now.getTime() - SESSION_IDLE_MS) },
    },
    orderBy: { lastSeenAt: "desc" },
    select: { id: true, createdAt: true, lastSeenAt: true, ip: true, userAgent: true },
  });
}
