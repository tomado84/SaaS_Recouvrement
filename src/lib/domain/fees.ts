import { applyBps } from "./money";
import type { ClaimComponent } from "./types";

export type ConventionTerms = {
  feeRateBps: number;
  feeBase: "ALL_COLLECTED" | "PRINCIPAL_ONLY";
  netting: boolean;
  vatBps?: number; // TVA sur honoraires, 2000 = 20 %
};

export type CollectedItem = { component: ClaimComponent; amount: number };

export type RemittanceComputation = {
  grossCollected: number;
  feeBase: number;
  feesHt: number;
  feesVat: number;
  feesTtc: number;
  netRemitted: number;
};

/**
 * Calcule les honoraires dus par le mandant et le montant à lui reverser.
 * Les honoraires sont facturés au mandant, jamais au débiteur.
 */
export function computeRemittance(items: CollectedItem[], terms: ConventionTerms): RemittanceComputation {
  const grossCollected = items.reduce((s, i) => s + i.amount, 0);
  const base =
    terms.feeBase === "PRINCIPAL_ONLY"
      ? items.filter((i) => i.component === "PRINCIPAL").reduce((s, i) => s + i.amount, 0)
      : grossCollected;
  const feesHt = applyBps(base, terms.feeRateBps);
  const feesVat = applyBps(feesHt, terms.vatBps ?? 2000);
  const feesTtc = feesHt + feesVat;
  return {
    grossCollected,
    feeBase: base,
    feesHt,
    feesVat,
    feesTtc,
    netRemitted: terms.netting ? Math.max(0, grossCollected - feesTtc) : grossCollected,
  };
}
