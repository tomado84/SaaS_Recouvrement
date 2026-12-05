/**
 * Accès typé aux variables d'environnement sensibles.
 * Pas de « server-only » : ces fonctions sont aussi utilisées par prisma/seed.ts et les scripts admin (tsx).
 */
const IS_PRODUCTION = () => process.env.NODE_ENV === "production";

/** 32 octets en base64 standard : exactement 43 caractères puis un « = » final (Buffer.from ignorerait le reste). */
const KEY_RE = /^[A-Za-z0-9+/]{43}=$/;

export function getEncryptionKey(): Buffer {
  const raw = process.env.ENCRYPTION_KEY;
  const key = raw && KEY_RE.test(raw) ? Buffer.from(raw, "base64") : null;
  if (!key || key.length !== 32 || key.toString("base64") !== raw) {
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

/**
 * Nombre de proxys de confiance devant l'application (répartiteur de charge, CDN) : détermine quel
 * élément de `X-Forwarded-For` croire (voir `clientIpFromForwardedFor`). Hors production, absente ou
 * vide : 0, l'en-tête est ignoré et l'IP du client reste inconnue. En production, la valeur doit être
 * écrite explicitement (0 compris) : un oubli désactiverait sans bruit les limites par IP.
 */
export function getTrustedProxyHops(): number {
  const raw = process.env.TRUSTED_PROXY_HOPS?.trim();
  if (!raw) {
    if (IS_PRODUCTION()) {
      throw new Error("TRUSTED_PROXY_HOPS manquante en production (nombre de proxys de confiance, 0 si aucun)");
    }
    return 0;
  }
  if (!/^\d{1,2}$/.test(raw)) {
    throw new Error("TRUSTED_PROXY_HOPS invalide : nombre entier de proxys de confiance attendu (0 ou plus)");
  }
  return Number(raw);
}

/**
 * Contrôle au démarrage du serveur (`src/instrumentation.ts`) : une configuration invalide arrête le
 * démarrage au lieu d'échouer à la première connexion ou au premier email.
 */
export function validateServerEnv(): void {
  getEncryptionKey();
  getAppUrl();
  getMailConfig();
  getTrustedProxyHops();
}
