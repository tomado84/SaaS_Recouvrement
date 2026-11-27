/**
 * Accès typé aux variables d'environnement sensibles.
 * Pas de « server-only » : ces fonctions sont aussi utilisées par prisma/seed.ts et les scripts admin (tsx).
 */
const IS_PRODUCTION = () => process.env.NODE_ENV === "production";

export function getEncryptionKey(): Buffer {
  const raw = process.env.ENCRYPTION_KEY;
  const key = raw ? Buffer.from(raw, "base64") : null;
  if (!key || key.length !== 32) {
    throw new Error("ENCRYPTION_KEY manquante ou invalide (32 octets en base64)");
  }
  return key;
}

export function getAppUrl(): string {
  const url = process.env.APP_URL;
  if (url) return url.replace(/\/+$/, "");
  if (IS_PRODUCTION()) throw new Error("APP_URL manquante en production");
  return "http://localhost:3000";
}

export function getMailConfig(): { from: string; brevoApiKey?: string } {
  const from = process.env.MAIL_FROM || "Mandato <no-reply@mandato.test>";
  const brevoApiKey = process.env.BREVO_API_KEY || undefined;
  if (IS_PRODUCTION() && !brevoApiKey) throw new Error("BREVO_API_KEY manquante en production");
  return { from, brevoApiKey };
}
