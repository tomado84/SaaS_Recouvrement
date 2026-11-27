import type { DebtorType } from "./types";

/** Conditions d'exercice d'une société de recouvrement (R124-2 CPCE). */
export type OrgComplianceInput = {
  insurerName?: string | null;
  insurancePolicyNumber?: string | null;
  insuranceExpiresAt?: Date | null;
  prosecutorDeclaredAt?: Date | null;
  hasDedicatedBankAccount: boolean;
};

export type ComplianceIssue = { code: string; message: string };

export function orgComplianceIssues(org: OrgComplianceInput, now = new Date()): ComplianceIssue[] {
  const issues: ComplianceIssue[] = [];
  if (!org.insurerName || !org.insurancePolicyNumber)
    issues.push({ code: "INSURANCE_MISSING", message: "Assurance responsabilité civile professionnelle non renseignée." });
  else if (org.insuranceExpiresAt && org.insuranceExpiresAt < now)
    issues.push({ code: "INSURANCE_EXPIRED", message: "L'attestation d'assurance RC professionnelle est expirée." });
  if (!org.hasDedicatedBankAccount)
    issues.push({ code: "NO_DEDICATED_ACCOUNT", message: "Aucun compte bancaire dédié aux fonds des créanciers." });
  if (!org.prosecutorDeclaredAt)
    issues.push({ code: "NO_PROSECUTOR_DECLARATION", message: "Déclaration préalable au procureur de la République non renseignée." });
  return issues;
}

/** Contenu minimal de la première lettre au débiteur (R124-4 CPCE). */
export type FirstLetterData = {
  agencyName?: string;
  agencyAddress?: string;
  creditorName?: string;
  creditorAddress?: string;
  claimBasis?: string;
  breakdown?: { label: string; amount: number }[];
  paymentInstructions?: string;
};

export function firstLetterIssues(d: FirstLetterData): ComplianceIssue[] {
  const req: [keyof FirstLetterData, string][] = [
    ["agencyName", "Dénomination de la société de recouvrement"],
    ["agencyAddress", "Adresse de la société de recouvrement"],
    ["creditorName", "Nom du créancier"],
    ["creditorAddress", "Adresse du créancier"],
    ["claimBasis", "Fondement de la créance"],
    ["paymentInstructions", "Modalités de paiement"],
  ];
  const issues = req
    .filter(([k]) => !d[k] || (typeof d[k] === "string" && !(d[k] as string).trim()))
    .map(([k, label]) => ({ code: `MISSING_${String(k).toUpperCase()}`, message: `${label} manquant(e) (R124-4 CPCE).` }));
  if (!d.breakdown?.length) issues.push({ code: "MISSING_BREAKDOWN", message: "Décomposition principal / intérêts / accessoires manquante (R124-4 CPCE)." });
  return issues;
}

// ───────── Fenêtres de contact ─────────

function easterSunday(year: number): Date {
  // Algorithme de Meeus/Jones/Butcher
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(year, month - 1, day));
}

/** Jours fériés nationaux en France métropolitaine (hors Alsace-Moselle), format AAAA-MM-JJ. */
export function frenchHolidays(year: number): Set<string> {
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const easter = easterSunday(year);
  const plus = (n: number) => new Date(easter.getTime() + n * 86_400_000);
  return new Set([
    `${year}-01-01`, `${year}-05-01`, `${year}-05-08`, `${year}-07-14`,
    `${year}-08-15`, `${year}-11-01`, `${year}-11-11`, `${year}-12-25`,
    iso(plus(1)), iso(plus(39)), iso(plus(50)), // lundi de Pâques, Ascension, lundi de Pentecôte
  ]);
}

function parisParts(date: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23", weekday: "short",
  }).formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return { ymd: `${get("year")}-${get("month")}-${get("day")}`, hour: Number(get("hour")), weekday: get("weekday"), year: Number(get("year")) };
}

/**
 * Plages de contact par défaut (heure de Paris) : lun–ven 9h–19h, sam 9h–12h,
 * jamais dimanche ni jours fériés. Paramétrable plus strictement par organisation.
 */
export function isWithinContactWindow(date: Date, debtorType: DebtorType): boolean {
  void debtorType; // réservé : plages distinctes B2B / B2C configurables par organisation
  const p = parisParts(date);
  if (frenchHolidays(p.year).has(p.ymd)) return false;
  if (p.weekday === "Sun") return false;
  if (p.weekday === "Sat") return p.hour >= 9 && p.hour < 12;
  return p.hour >= 9 && p.hour < 19;
}
