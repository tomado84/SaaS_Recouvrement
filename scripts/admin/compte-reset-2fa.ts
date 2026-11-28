/**
 * Opération sur un compte, réservée à l'exploitant.
 *
 *   npm run compte:reset-2fa -- --email personne@exemple.fr
 *   Option : --env .env.preprod (sinon .env)
 */
import { AdminError, describeTarget, loadEnv, parseArgs, requireAppUrlIfRemote, requireString, run } from "./_shared";

run(async () => {
  const argv = process.argv.slice(2);
  const envFile = loadEnv(argv);
  const args = parseArgs(argv);
  // Cible affichée avant toute écriture, pour vérifier qu'on vise le bon environnement.
  for (const line of describeTarget(envFile)) console.log(line);
  requireAppUrlIfRemote(argv);

  // Imports après loadEnv : le client Prisma lit DATABASE_URL au chargement.
  const { db } = await import("../../src/lib/server/db");
  const { resetMfaByEmail } = await import("../../src/lib/server/auth/admin-accounts");
  const { normalizeEmail } = await import("../../src/lib/domain/auth-rules");

  try {
    const email = normalizeEmail(requireString(args, "email", "email du compte"));
    if (!(await resetMfaByEmail(email))) throw new AdminError(`Aucun compte avec l'adresse ${email}.`);
    console.log(`Double authentification réinitialisée pour ${email}`);
    console.log("Le compte devra la configurer de nouveau à sa prochaine connexion ; toutes ses sessions ont été fermées.");
  } finally {
    await db.$disconnect();
  }
});
