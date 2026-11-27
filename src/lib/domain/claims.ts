import type { ClaimComponent, DebtorType } from "./types";

export type ClaimContext = { debtorType: DebtorType; hasEnforceableTitle: boolean };

export class ForbiddenComponentError extends Error {}

/**
 * Composantes autorisées dans une créance réclamée au débiteur.
 * - RECOVERY_FEE : interdit sans titre exécutoire (art. L111-8 CPCE), quel que soit le débiteur.
 * - PENALTY / FIXED_INDEMNITY (40 €) : réservés aux débiteurs professionnels (L441-10 C. com.).
 * Voir .claude/skills/conformite-recouvrement-fr/SKILL.md §2.
 */
export function checkComponent(component: ClaimComponent, ctx: ClaimContext): { ok: true } | { ok: false; reason: string } {
  if (component === "RECOVERY_FEE" && !ctx.hasEnforceableTitle) {
    return { ok: false, reason: "Frais de recouvrement interdits sans titre exécutoire (art. L111-8 CPCE) : ils restent à la charge du créancier." };
  }
  if ((component === "PENALTY" || component === "FIXED_INDEMNITY") && ctx.debtorType === "CONSUMER") {
    return { ok: false, reason: "Pénalités de retard B2B et indemnité forfaitaire de 40 € non applicables à un consommateur." };
  }
  return { ok: true };
}

export function assertComponentAllowed(component: ClaimComponent, ctx: ClaimContext): void {
  const res = checkComponent(component, ctx);
  if (!res.ok) throw new ForbiddenComponentError(res.reason);
}

export const FIXED_INDEMNITY_CENTS = 4000;
