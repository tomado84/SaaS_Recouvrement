import { COMMON_PASSWORDS } from "./common-passwords";
import type { Role } from "./permissions";

export const PASSWORD_MIN = 12;
/**
 * bcrypt n'utilise que les 72 premiers octets du mot de passe (le reste est ignoré sans erreur) :
 * la limite est donc exprimée en octets UTF-8, un caractère accentué en comptant 2 ou plus.
 */
export const PASSWORD_MAX_BYTES = 72;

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
  if (new TextEncoder().encode(password).length > PASSWORD_MAX_BYTES) {
    return {
      ok: false,
      reason: `Le mot de passe est trop long : ${PASSWORD_MAX_BYTES} octets au plus. Une lettre sans accent ou un chiffre compte pour 1 octet ; une lettre accentuée, le symbole € ou un emoji comptent pour 2 à 4 octets.`,
    };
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
const IPV4_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const HEXTET_RE = /^[0-9A-Fa-f]{1,4}$/;

/** Octets d'une IPv4 en notation décimale pointée (chaque octet de 0 à 255), sinon null. */
function parseIpv4(s: string): number[] | null {
  const m = IPV4_RE.exec(s);
  if (!m) return null;
  const bytes = m.slice(1).map(Number);
  return bytes.every((b) => b <= 255) ? bytes : null;
}

/** Les 8 groupes de 16 bits d'une IPv6 (« :: » et IPv4 finale acceptés), sinon null. */
function parseIpv6(s: string): number[] | null {
  if (!s.includes(":")) return null;
  let head = s;
  const tail: number[] = [];
  const lastColon = s.lastIndexOf(":");
  const last = s.slice(lastColon + 1);
  if (last.includes(".")) {
    const v4 = parseIpv4(last);
    if (!v4) return null;
    tail.push((v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]);
    head = s.slice(0, lastColon + 1);
    if (!head.endsWith("::")) head = head.slice(0, -1);
  }
  const halves = head.split("::");
  if (halves.length > 2) return null;
  const groups = (part: string) => (part === "" ? [] : part.split(":"));
  const left = groups(halves[0]);
  const right = halves.length === 2 ? groups(halves[1]) : [];
  if (![...left, ...right].every((g) => HEXTET_RE.test(g))) return null;
  const explicit = left.length + right.length + tail.length;
  if (halves.length === 2 ? explicit > 7 : explicit !== 8) return null;
  const zeros = Array<number>(8 - explicit).fill(0);
  return [...left.map((g) => parseInt(g, 16)), ...zeros, ...right.map((g) => parseInt(g, 16)), ...tail];
}

/** Une adresse IP seule (IPv4 ou IPv6, 45 caractères au plus), sans espaces autour ; sinon `undefined`. */
export function parseIp(raw: string | null | undefined): string | undefined {
  const value = raw?.trim();
  if (!value || value.length > IP_MAX) return undefined;
  return parseIpv4(value) || parseIpv6(value) ? value : undefined;
}

/**
 * Adresse IP du client lue dans `X-Forwarded-For`, en tenant compte du nombre de proxys de confiance
 * (`TRUSTED_PROXY_HOPS`). Chaque proxy AJOUTE l'adresse de son interlocuteur en fin de chaîne : les
 * éléments de tête sont donc sous le contrôle du client. Avec N proxys de confiance, l'adresse fiable
 * est le N-ième élément en partant de la fin (le dernier quand N = 1). Avec 0 (valeur par défaut),
 * l'en-tête est ignoré : IP inconnue (pas de limite par IP, pas d'IP journalisée). Chaîne trop courte
 * ou élément qui n'a pas la forme d'une IP : `undefined`.
 */
export function clientIpFromForwardedFor(header: string | null | undefined, trustedHops: number): string | undefined {
  if (!header || !Number.isInteger(trustedHops) || trustedHops <= 0) return undefined;
  const parts = header.split(",");
  if (parts.length < trustedHops) return undefined;
  return parseIp(parts[parts.length - trustedHops]);
}

/**
 * Partie « IP » d'une clé de limitation : l'IPv4 telle quelle (y compris une IPv4 encapsulée
 * « ::ffff:a.b.c.d ») ; une IPv6 est agrégée à son préfixe /64 (un abonné dispose en général d'un /64
 * entier : sans agrégation, il changerait d'adresse à chaque essai).
 */
export function ipRateLimitKey(ip: string): string {
  const v4 = parseIpv4(ip);
  if (v4) return v4.join(".");
  const g = parseIpv6(ip);
  if (!g) return ip;
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) {
    return [g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff].join(".");
  }
  return `${g.slice(0, 4).map((x) => x.toString(16)).join(":")}::/64`;
}
