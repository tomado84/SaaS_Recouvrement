// Normalisation pure (sans db ni server-only) : saisie manuelle et import.

export function normalizeRefKey(input: string): string | null {
  const key = input.replace(/\s+/g, "").toUpperCase();
  return key === "" ? null : key;
}

export function normalizeSiren(input: string): string {
  return input.replace(/\s+/g, "");
}

export function normalizeName(input: string): string {
  return input
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export function normalizePhone(input: string): string {
  const digits = input.replace(/\D+/g, "");
  if (input.trim().startsWith("+33")) return "0" + digits.slice(2);
  if (digits.startsWith("0033")) return "0" + digits.slice(4);
  return digits;
}

export type PostalAddress = {
  addressLine1: string | null;
  addressLine2: string | null;
  postalCode: string | null;
  city: string | null;
  country: string;
};

const filled = (s: string | null): s is string => s !== null && s.trim() !== "";

export function isPostalAddressComplete(a: PostalAddress): boolean {
  if (!filled(a.addressLine1) || !filled(a.postalCode) || !filled(a.city)) return false;
  if (a.country === "FR") return /^\d{5}$/.test(a.postalCode.trim());
  return true;
}

export function addressKey(a: PostalAddress): string | null {
  if (!isPostalAddressComplete(a)) return null;
  return `${normalizeName(a.addressLine1!)}|${a.postalCode!.trim()}`;
}

/** Plus grand montant enregistrable : les centimes sont un entier 32 bits signé en base. */
export const MAX_AMOUNT_CENTS = 2_147_483_647;

export type AmountParseResult = { ok: true; cents: number } | { ok: false; reason: string };

// Partie entière : chiffres seuls, ou groupes de 3 séparés par espace (normal, insécable, fine insécable).
const AMOUNT_RE = /^(\d+|\d{1,3}(?:[   ]\d{3})+)(?:[.,](\d{1,2}))?$/;

export function parseAmountCents(input: string): AmountParseResult {
  const m = AMOUNT_RE.exec(input.trim());
  if (!m) return { ok: false, reason: "Montant invalide (format attendu : 1 234,56)." };
  const euros = Number(m[1].replace(/[   ]/g, ""));
  const cents = Number((m[2] ?? "").padEnd(2, "0"));
  const total = euros * 100 + cents;
  if (!Number.isSafeInteger(total) || total > MAX_AMOUNT_CENTS) return { ok: false, reason: "Montant trop élevé." };
  return { ok: true, cents: total };
}

export function parseDateOnly(input: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(input);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return null;
  return date;
}

/**
 * « Aujourd'hui » pour l'agence : jour calendaire à Paris (AAAA-MM-JJ), quelle que soit l'horloge
 * du serveur. Sert aux valeurs par défaut et au contrôle des dates futures ; les dates restent
 * stockées à minuit UTC (parseDateOnly).
 */
export function todayInParis(now: Date = new Date()): string {
  // en-CA formate en AAAA-MM-JJ.
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function formatDateOnly(d: Date): string {
  const dd = String(d.getUTCDate()).padStart(2, "0");
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  return `${dd}/${mm}/${d.getUTCFullYear()}`;
}
