import { isLocalDatabaseUrl } from "../scripts/admin/_shared";

/**
 * Le seed EFFACE toutes les données avant d'insérer la démo : il ne tourne que hors production et
 * sur une base locale (localhost, 127.0.0.1, ::1, ou le service « postgres » seulement avec CI=true).
 * Pas de dérogation.
 * Renvoie le message d'erreur à afficher, ou null si le seed peut tourner.
 */
export function seedGuardError(env: Record<string, string | undefined> = process.env): string | null {
  if (env.NODE_ENV === "production") {
    return "Seed refusé : NODE_ENV=production. Le seed efface toutes les données, il est réservé au développement.";
  }
  if (!isLocalDatabaseUrl(env.DATABASE_URL, env)) {
    return "Seed refusé : DATABASE_URL ne vise pas une base locale (localhost, 127.0.0.1, ::1, ou postgres en CI). Le seed efface toutes les données.";
  }
  return null;
}
