import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { todayInParis } from "@/lib/domain/normalize";

/**
 * Prochain numéro de dossier de l'agence pour l'année de `now` au jour de Paris : « DOS-2026-00042 ».
 * Incrément atomique (INSERT … ON CONFLICT … RETURNING) : deux créations concurrentes, même sous
 * des verrous de mandants différents, obtiennent des numéros distincts.
 */
export async function nextDossierReference(tx: Prisma.TransactionClient, organizationId: string, now: Date): Promise<string> {
  const year = Number(todayInParis(now).slice(0, 4));
  const rows = await tx.$queryRaw<{ last: number }[]>`
    INSERT INTO "DossierCounter" ("organizationId", "year", "last")
    VALUES (${organizationId}, ${year}::int, 1)
    ON CONFLICT ("organizationId", "year") DO UPDATE SET "last" = "DossierCounter"."last" + 1
    RETURNING "last"`;
  return `DOS-${year}-${String(rows[0].last).padStart(5, "0")}`;
}
