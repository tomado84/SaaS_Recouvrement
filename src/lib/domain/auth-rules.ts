import { COMMON_PASSWORDS } from "./common-passwords";
import type { Role } from "./permissions";

export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

function stripSeparators(s: string): string {
  return s.toLowerCase().replace(/[.\-_+\s]/g, "");
}

export function checkPassword(
  password: string,
  email: string,
): { ok: true } | { ok: false; reason: string } {
  if (password.length < PASSWORD_MIN) {
    return { ok: false, reason: `Le mot de passe doit contenir au moins ${PASSWORD_MIN} caractères.` };
  }
  if (password.length > PASSWORD_MAX) {
    return { ok: false, reason: `Le mot de passe ne doit pas dépasser ${PASSWORD_MAX} caractères.` };
  }
  const local = normalizeEmail(email).split("@")[0] ?? "";
  const flatLocal = stripSeparators(local);
  if (flatLocal.length >= 3 && stripSeparators(password).includes(flatLocal)) {
    return { ok: false, reason: "Le mot de passe ne doit pas contenir la partie locale de votre email." };
  }
  if (COMMON_PASSWORDS.has(password.toLowerCase())) {
    return { ok: false, reason: "Ce mot de passe est trop courant." };
  }
  return { ok: true };
}

const NEXT_MAX = 200;

/**
 * Valide un paramètre `next` de redirection après connexion : uniquement un chemin interne
 * (commence par un seul « / »), sans barre oblique inverse ni caractère de contrôle (les navigateurs
 * retirent tabulations et retours à la ligne, « /\t/evil.com » deviendrait « //evil.com »).
 * Renvoie null si la valeur n'est pas sûre : l'appelant utilise alors sa destination par défaut.
 */
export function safeNextPath(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > NEXT_MAX) return null;
  if (!raw.startsWith("/") || raw.startsWith("//")) return null;
  if (raw.includes("\\")) return null;
  if (/[\u0000-\u001f\u007f]/.test(raw)) return null;
  return raw;
}

const ADMIN_MANAGEABLE: Role[] = ["MANAGER", "AGENT", "ACCOUNTANT", "VIEWER"];

export function canManageRole(actor: Role, target: Role): boolean {
  if (actor === "OWNER") return true;
  if (actor === "ADMIN") return ADMIN_MANAGEABLE.includes(target);
  return false;
}

/** true si, une fois le changement appliqué, plus aucun membre n'est OWNER. `newRole: null` = retrait. */
export function wouldLeaveNoOwner(
  members: { userId: string; role: Role }[],
  change: { userId: string; newRole: Role | null },
): boolean {
  return !members.some((m) => {
    const role = m.userId === change.userId ? change.newRole : m.role;
    return role === "OWNER";
  });
}

const BACKUP_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789"; // sans i, l, o, 0, 1
const BACKUP_COUNT = 10;
const BACKUP_HALF = 5;

function randomChars(n: number): string {
  const limit = 256 - (256 % BACKUP_ALPHABET.length); // rejet pour éviter le biais
  let out = "";
  while (out.length < n) {
    for (const b of crypto.getRandomValues(new Uint8Array(n * 2))) {
      if (b < limit && out.length < n) out += BACKUP_ALPHABET[b % BACKUP_ALPHABET.length];
    }
  }
  return out;
}

export function generateBackupCodes(): string[] {
  const codes = new Set<string>();
  while (codes.size < BACKUP_COUNT) {
    codes.add(`${randomChars(BACKUP_HALF)}-${randomChars(BACKUP_HALF)}`);
  }
  return [...codes];
}

export function normalizeBackupCode(input: string): string {
  const flat = input.toLowerCase().replace(/[\s-]/g, "");
  return flat.length === BACKUP_HALF * 2 ? `${flat.slice(0, BACKUP_HALF)}-${flat.slice(BACKUP_HALF)}` : flat;
}

const IP_MAX = 45;
const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const IPV6_RE = /^[0-9A-Fa-f:.]*:[0-9A-Fa-f:.]*$/;

/**
 * Adresse IP du client à partir de l'en-tête X-Forwarded-For : premier élément, sans espaces, gardé
 * seulement s'il a la forme d'une IPv4 ou d'une IPv6 (caractères permis, 45 caractères au plus) ;
 * sinon `undefined` (pas de limite par IP, pas d'IP journalisée). Contrôle de forme uniquement : le
 * choix du proxy de confiance (quel élément de la chaîne croire) reste à configurer au déploiement.
 */
export function normalizeIp(raw: string | null | undefined): string | undefined {
  const first = raw?.split(",")[0]?.trim();
  if (!first || first.length > IP_MAX) return undefined;
  return IPV4_RE.test(first) || IPV6_RE.test(first) ? first : undefined;
}
