/**
 * Adaptateur PostgreSQL du client Prisma, partagé par l'application, les scripts d'administration et
 * le seed. Pas de « server-only » : utilisé aussi par prisma/seed.ts (tsx).
 *
 * La session PostgreSQL est fixée en UTC (`-c TimeZone=UTC`). Les colonnes `timestamp` (sans fuseau)
 * contiennent de l'UTC : Prisma y écrit l'UTC, et un `DEFAULT CURRENT_TIMESTAMP` évalué par la base
 * (insertion SQL brute sans date) doit donner la même chose. Avec le fuseau du serveur (par exemple
 * Europe/Paris en local), ce défaut serait décalé d'une ou deux heures. Un paramètre `options` présent
 * dans DATABASE_URL l'emporte sur cette valeur.
 */
import { PrismaPg } from "@prisma/adapter-pg";

export const PG_SESSION_OPTIONS = "-c TimeZone=UTC";

export function createPgAdapter(connectionString: string | undefined = process.env.DATABASE_URL): PrismaPg {
  return new PrismaPg({ connectionString, options: PG_SESSION_OPTIONS });
}
