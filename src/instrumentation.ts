/**
 * Appelé une fois au démarrage de chaque instance du serveur Next.js (convention `instrumentation.ts`),
 * avant le traitement des requêtes. Vérifie l'environnement : ENCRYPTION_KEY (32 octets base64),
 * APP_URL et BREVO_API_KEY (obligatoires en production). Une erreur ici empêche le démarrage.
 * Rien à vérifier dans le runtime Edge ni pendant `next build` (les secrets de production ne sont
 * pas forcément présents sur la machine de build).
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  const { validateServerEnv } = await import("./lib/server/env");
  validateServerEnv();
}
