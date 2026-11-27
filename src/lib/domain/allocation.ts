import type { ClaimComponent } from "./types";

export type OpenLine = {
  id: string;
  component: ClaimComponent;
  amount: number;
  paid: number;
  originDate: Date; // date d'exigibilité de la créance parente
};

export type AllocationResult = { allocations: { lineId: string; amount: number }[]; remainder: number };

export const DEFAULT_ALLOCATION_ORDER: ClaimComponent[] = [
  "PRINCIPAL",
  "INTEREST",
  "PENALTY",
  "FIXED_INDEMNITY",
  "OTHER",
  "RECOVERY_FEE",
];

/**
 * Impute un encaissement sur les lignes ouvertes : créance la plus ancienne d'abord,
 * puis selon l'ordre des composantes de la convention.
 * [À valider juridiquement : art. 1342-10 C. civ. et imputation désignée par le débiteur]
 */
export function allocatePayment(
  amount: number,
  lines: OpenLine[],
  order: ClaimComponent[] = DEFAULT_ALLOCATION_ORDER,
): AllocationResult {
  if (!Number.isInteger(amount) || amount <= 0) throw new Error("Montant d'encaissement invalide");
  const rank = (c: ClaimComponent) => {
    const i = order.indexOf(c);
    return i === -1 ? order.length : i;
  };
  const sorted = [...lines]
    .filter((l) => l.amount - l.paid > 0)
    .sort((a, b) => a.originDate.getTime() - b.originDate.getTime() || rank(a.component) - rank(b.component));

  let left = amount;
  const allocations: AllocationResult["allocations"] = [];
  for (const line of sorted) {
    if (left === 0) break;
    const take = Math.min(left, line.amount - line.paid);
    allocations.push({ lineId: line.id, amount: take });
    left -= take;
  }
  return { allocations, remainder: left };
}
