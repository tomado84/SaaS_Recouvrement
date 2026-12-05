/**
 * Outils communs aux scripts d'administration (`npm run agence:* / compte:*`), lancés depuis le poste
 * de l'exploitant avec `tsx --conditions=react-server` : la condition « react-server » fait résoudre
 * `server-only` vers son module vide, ce qui permet de réutiliser tels quels les services de `src/lib/server`.
 * Ces services lisent l'environnement au chargement (client Prisma) : appeler `loadEnv` AVANT de les
 * importer (import dynamique).
 */
import { existsSync } from "node:fs";
import path from "node:path";
import dotenv from "dotenv";

export type Args = Record<string, string | true>;

/** Erreur destinée à l'exploitant : affichée telle quelle, code de sortie 1. */
export class AdminError extends Error {}

/** `--cle valeur` ou `--drapeau` (sans valeur). Les arguments sans « -- » sont refusés. */
export function parseArgs(argv: string[]): Args {
  const args: Args = {};
  for (let i = 0; i < argv.length; i++) {
    const current = argv[i];
    if (!current.startsWith("--") || current.length === 2) throw new AdminError(`Argument inattendu : « ${current} ».`);
    const key = current.slice(2);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith("--")) {
      args[key] = true;
    } else {
      args[key] = value;
      i++;
    }
  }
  return args;
}

/**
 * Charge `--env <fichier>` (obligatoirement existant) sinon `.env` s'il existe. Renvoie le fichier chargé.
 * `override: true` : les valeurs du fichier remplacent celles déjà exportées dans le shell, pour qu'un
 * `DATABASE_URL` resté dans l'environnement ne fasse pas viser une autre base que celle annoncée.
 */
export function loadEnv(argv: string[]): string | null {
  const idx = argv.indexOf("--env");
  if (idx !== -1) {
    const file = argv[idx + 1];
    if (!file || file.startsWith("--")) throw new AdminError("Indiquez un fichier après --env.");
    const full = path.resolve(file);
    if (!existsSync(full)) throw new AdminError(`Fichier d'environnement introuvable : ${file}`);
    dotenv.config({ path: full, quiet: true, override: true });
    return file;
  }
  if (existsSync(path.resolve(".env"))) {
    dotenv.config({ path: path.resolve(".env"), quiet: true, override: true });
    return ".env";
  }
  return null;
}

/** Base visée, sans identifiants : `hôte:port/base` (ou un libellé si DATABASE_URL est absente ou illisible). */
export function describeDatabase(databaseUrl: string | undefined): string {
  if (!databaseUrl) return "(DATABASE_URL absente)";
  try {
    const url = new URL(databaseUrl);
    const port = url.port || "5432";
    const db = decodeURIComponent(url.pathname.slice(1)) || "(base par défaut)";
    return `${url.hostname}:${port}/${db}`;
  } catch {
    return "(DATABASE_URL illisible)";
  }
}

/** Lignes à afficher avant toute écriture : fichier chargé, base visée, URL de l'application. */
export function describeTarget(envFile: string | null, env: NodeJS.ProcessEnv = process.env): string[] {
  return [
    `Environnement : ${envFile ?? "variables du système"}`,
    `Base de données : ${describeDatabase(env.DATABASE_URL)}`,
    `APP_URL : ${env.APP_URL || "(absente : http://localhost:3000 hors production)"}`,
  ];
}

/** Hôtes de base de données considérés comme locaux (poste de développement). */
const LOCAL_DB_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
/**
 * Service « postgres » d'un docker compose : local seulement en intégration continue (`CI=true`).
 * En préproduction, le service de base porte souvent ce nom : il ne doit pas passer pour local.
 */
const CI_DB_HOST = "postgres";

/** true si DATABASE_URL vise une base locale ; absente ou illisible → false (traitée comme distante). */
export function isLocalDatabaseUrl(
  databaseUrl: string | undefined,
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (!databaseUrl) return false;
  try {
    const host = new URL(databaseUrl).hostname.toLowerCase();
    return LOCAL_DB_HOSTS.has(host) || (host === CI_DB_HOST && env.CI === "true");
  } catch {
    return false;
  }
}

/**
 * Avec `--env` ou une base distante, APP_URL doit être renseignée : sinon les liens d'invitation
 * pointeraient vers http://localhost:3000. À appeler juste après l'affichage de la cible.
 */
export function requireAppUrlIfRemote(argv: string[], env: Record<string, string | undefined> = process.env): void {
  if (env.APP_URL?.trim()) return;
  if (argv.includes("--env") || !isLocalDatabaseUrl(env.DATABASE_URL, env)) {
    throw new AdminError(
      "APP_URL est obligatoire avec --env ou une base distante (sinon les liens envoyés pointeraient vers http://localhost:3000).",
    );
  }
}

/** Valeur textuelle obligatoire. */
export function requireString(args: Args, key: string, label: string): string {
  const value = args[key];
  if (typeof value !== "string" || value.trim() === "") throw new AdminError(`Paramètre manquant : --${key} (${label}).`);
  return value.trim();
}

/**
 * Exécute le script : erreurs affichées en français, code de sortie 1. `main` ferme lui-même ses
 * connexions (finally) ; `process.exitCode` plutôt que `process.exit` pour ne pas tronquer la sortie.
 */
export function run(main: () => Promise<void>): void {
  main().catch((err: unknown) => {
    if (err instanceof AdminError) console.error(`Erreur : ${err.message}`);
    else console.error("Erreur inattendue :", err);
    process.exitCode = 1;
  });
}
