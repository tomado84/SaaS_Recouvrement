import { db } from "@/lib/server/db";

export const LIMITS = {
  loginEmail: [5, 900],
  loginIp: [30, 900],
  mfaUser: [10, 3600],
  resetEmail: [3, 3600],
  resetIp: [3, 3600],
  invitationIp: [20, 3600],
} as const;

const PURGE_AFTER_MS = 24 * 3600 * 1000;
const PURGE_PROBABILITY = 1 / 100;

/** Supprime les lignes dont la fenêtre a démarré il y a plus de 24 h. */
export async function purgeExpiredRateLimits(now: Date = new Date()): Promise<void> {
  const cutoff = new Date(now.getTime() - PURGE_AFTER_MS);
  await db.$executeRaw`DELETE FROM "RateLimit" WHERE "windowStart" < ${cutoff}`;
}

/**
 * Enregistre une tentative (une seule requête SQL atomique) et indique si elle reste sous la limite.
 * Le compteur repart à 1 lorsque la fenêtre est échue. `count` est la valeur après cet appel.
 */
export async function hitRateLimit(
  key: string,
  limit: number,
  windowSeconds: number,
  now: Date = new Date(),
): Promise<{ allowed: boolean; retryAfterSeconds: number; count: number }> {
  const rows = await db.$queryRaw<{ count: number; windowStart: Date }[]>`
    INSERT INTO "RateLimit" ("key", "windowStart", "count")
    VALUES (${key}, ${now}, 1)
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE
        WHEN "RateLimit"."windowStart" + make_interval(secs => ${windowSeconds}::double precision) <= ${now}
        THEN 1 ELSE "RateLimit"."count" + 1 END,
      "windowStart" = CASE
        WHEN "RateLimit"."windowStart" + make_interval(secs => ${windowSeconds}::double precision) <= ${now}
        THEN ${now} ELSE "RateLimit"."windowStart" END
    RETURNING "count", "windowStart"`;
  const { count, windowStart } = rows[0];

  if (Math.random() < PURGE_PROBABILITY) {
    await purgeExpiredRateLimits(now).catch(() => {});
  }

  const allowed = count <= limit;
  const retryAfterSeconds = allowed
    ? 0
    : Math.max(1, Math.ceil((windowStart.getTime() + windowSeconds * 1000 - now.getTime()) / 1000));
  return { allowed, retryAfterSeconds, count };
}

/** Lecture seule : true si la limite est atteinte dans la fenêtre courante. */
export async function isRateLimited(
  key: string,
  limit: number,
  windowSeconds: number,
  now: Date = new Date(),
): Promise<boolean> {
  const row = await db.rateLimit.findUnique({ where: { key } });
  if (!row) return false;
  const expired = row.windowStart.getTime() + windowSeconds * 1000 <= now.getTime();
  return !expired && row.count >= limit;
}

export async function resetRateLimit(key: string): Promise<void> {
  await db.rateLimit.deleteMany({ where: { key } });
}
