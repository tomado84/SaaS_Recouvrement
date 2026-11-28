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

/** Charge `--env <fichier>` (obligatoirement existant) sinon `.env` s'il existe. Renvoie le fichier chargé. */
export function loadEnv(argv: string[]): string | null {
  const idx = argv.indexOf("--env");
  if (idx !== -1) {
    const file = argv[idx + 1];
    if (!file || file.startsWith("--")) throw new AdminError("Indiquez un fichier après --env.");
    const full = path.resolve(file);
    if (!existsSync(full)) throw new AdminError(`Fichier d'environnement introuvable : ${file}`);
    dotenv.config({ path: full, quiet: true });
    return file;
  }
  if (existsSync(path.resolve(".env"))) {
    dotenv.config({ path: path.resolve(".env"), quiet: true });
    return ".env";
  }
  return null;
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
