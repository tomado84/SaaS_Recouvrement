import type { DebtorType } from "./types";

/**
 * Délais de prescription (à revérifier sur Légifrance) :
 * - consommateur : 2 ans (L218-2 C. conso.)
 * - professionnel : 5 ans (L110-4 C. com.)
 * - titre exécutoire : 10 ans (L111-4 CPCE)
 * Une mise en demeure N'interrompt PAS la prescription ; une reconnaissance (paiement partiel,
 * échéancier signé) l'interrompt (art. 2240 C. civ.) → lastInterruptionAt.
 */
export function prescriptionYears(debtorType: DebtorType, hasEnforceableTitle: boolean): number {
  if (hasEnforceableTitle) return 10;
  return debtorType === "CONSUMER" ? 2 : 5;
}

export function prescriptionDate(input: {
  originDate: Date;
  lastInterruptionAt?: Date | null;
  debtorType: DebtorType;
  hasEnforceableTitle: boolean;
}): Date {
  const start = input.lastInterruptionAt ?? input.originDate;
  const d = new Date(start);
  d.setUTCFullYear(d.getUTCFullYear() + prescriptionYears(input.debtorType, input.hasEnforceableTitle));
  return d;
}

export type PrescriptionStatus = "OK" | "SOON" | "PRESCRIBED";

export function prescriptionStatus(date: Date, now = new Date(), warningDays = 90): PrescriptionStatus {
  const ms = date.getTime() - now.getTime();
  if (ms <= 0) return "PRESCRIBED";
  return ms <= warningDays * 86_400_000 ? "SOON" : "OK";
}
