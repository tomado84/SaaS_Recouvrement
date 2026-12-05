// Contrôle de complétude d'un dossier (spec sprint 2A, §8) et politique de modification (§9).
// Pur : sans db ni server-only.
import { checkComponent } from "./claims";
import type { ComplianceIssue } from "./compliance";
import { applicableConventions, type ConventionLite } from "./dossier-grouping";
import { isClosed, type DossierStatus } from "./dossier-status";
import { formatDateOnly, isPostalAddressComplete, type PostalAddress } from "./normalize";
import { prescriptionDate, prescriptionStatus } from "./prescription";
import type { ClaimComponent, DebtorType } from "./types";

export type CompletenessInput = {
  mandant: { address: PostalAddress };
  debtor: { type: DebtorType; name: string; emails: string[]; address: PostalAddress };
  convention: ConventionLite;
  claims: {
    invoiceRef: string; originDate: Date; entrustedAt: Date; hasEnforceableTitle: boolean;
    lastInterruptionAt: Date | null; lines: { component: ClaimComponent; amount: number }[];
  }[];
};

const WARNING_DAYS = 90;

export function dossierCompleteness(
  input: CompletenessInput,
  now: Date = new Date(),
): { issues: ComplianceIssue[]; warnings: ComplianceIssue[] } {
  const issues: ComplianceIssue[] = [];
  const warnings: ComplianceIssue[] = [];
  const { mandant, debtor, convention, claims } = input;

  if (!isPostalAddressComplete(mandant.address))
    issues.push({ code: "MANDANT_ADDRESS_MISSING", message: "Adresse postale du mandant incomplète." });
  if (debtor.name.trim() === "")
    issues.push({ code: "DEBTOR_NAME_MISSING", message: "Nom du débiteur manquant." });
  if (!debtor.emails.some((e) => e.trim() !== "") && !isPostalAddressComplete(debtor.address))
    issues.push({ code: "DEBTOR_CONTACT_MISSING", message: "Débiteur sans moyen de contact : renseignez un email ou une adresse postale complète." });
  if (claims.length === 0)
    issues.push({ code: "NO_CLAIM", message: "Le dossier ne contient aucune créance." });

  // Convention : valide à la date de prise en charge de chaque créance, puis compatible avec le type de débiteur.
  const anyScope: ConventionLite = { ...convention, debtorScope: "MIXED" };
  let scopeReported = false;
  for (const c of claims) {
    const label = c.invoiceRef.trim() || "(sans numéro)";
    if (applicableConventions([anyScope], c.entrustedAt, debtor.type).length === 0) {
      issues.push({
        code: "CONVENTION_NOT_APPLICABLE",
        message: `Facture ${label} : la convention n'est pas valide à la date de prise en charge (${formatDateOnly(c.entrustedAt)}).`,
      });
    } else if (!scopeReported && applicableConventions([convention], c.entrustedAt, debtor.type).length === 0) {
      scopeReported = true;
      issues.push({
        code: "CONVENTION_SCOPE_MISMATCH",
        message: "La convention ne couvre pas ce type de débiteur (entreprise / particulier).",
      });
    }
  }

  for (const c of claims) {
    const ref = c.invoiceRef.trim();
    const label = ref || "(sans numéro)";
    if (ref === "")
      issues.push({ code: "CLAIM_INVOICE_MISSING", message: "Une créance n'a pas de numéro de facture." });
    const principal = c.lines.filter((l) => l.component === "PRINCIPAL").reduce((s, l) => s + l.amount, 0);
    if (principal <= 0)
      issues.push({ code: "CLAIM_PRINCIPAL_MISSING", message: `Facture ${label} : le principal doit être supérieur à 0.` });
    for (const l of c.lines) {
      const res = checkComponent(l.component, { debtorType: debtor.type, hasEnforceableTitle: c.hasEnforceableTitle });
      if (!res.ok) issues.push({ code: "CLAIM_FORBIDDEN_COMPONENT", message: `Facture ${label} : ${res.reason}` });
    }
    const date = prescriptionDate({
      originDate: c.originDate, lastInterruptionAt: c.lastInterruptionAt,
      debtorType: debtor.type, hasEnforceableTitle: c.hasEnforceableTitle,
    });
    const status = prescriptionStatus(date, now, WARNING_DAYS);
    if (status === "PRESCRIBED")
      issues.push({ code: "CLAIM_PRESCRIBED", message: `Facture ${label} : créance prescrite depuis le ${formatDateOnly(date)}.` });
    else if (status === "SOON")
      warnings.push({ code: "CLAIM_PRESCRIPTION_SOON", message: `Facture ${label} : prescription le ${formatDateOnly(date)}.` });
  }

  return { issues, warnings };
}

/** Statut automatique : seuls IMPORTED / INCOMPLETE / READY basculent ; null si inchangé ou autre statut. */
export function autoStatus(current: DossierStatus, issueCount: number): DossierStatus | null {
  if (current !== "IMPORTED" && current !== "INCOMPLETE" && current !== "READY") return null;
  const target: DossierStatus = issueCount === 0 ? "READY" : "INCOMPLETE";
  return target === current ? null : target;
}

/**
 * Transitions manuelles réservées à un dossier complet : Prêt, et l'entrée en relance (Amiable)
 * depuis Prêt ou Suspendu — un « Prêt » peut être périmé si les données ont changé hors saisie.
 */
export function requiresCompleteness(from: DossierStatus, to: DossierStatus): boolean {
  return to === "READY" || (to === "AMICABLE" && (from === "READY" || from === "ON_HOLD"));
}

export type EditPolicy = "FULL" | "LIMITED" | "READ_ONLY";

/**
 * Dossier engagé : déjà passé en relance (engagedAt), ou dans un statut de relance (filet pour les
 * données antérieures à engagedAt). Un Suspendu qui n'a jamais été en relance n'est pas engagé.
 */
export function isEngaged(d: { status: DossierStatus; engagedAt: Date | null }): boolean {
  return d.engagedAt !== null || !["IMPORTED", "INCOMPLETE", "READY", "ON_HOLD"].includes(d.status);
}

/**
 * §9 : tout est modifiable avant la relance. Un dossier suspendu (ON_HOLD) qui n'a jamais été en
 * relance l'est donc aussi ; `engaged` (isEngaged) : un dossier engagé reste LIMITED, même revenu
 * dans un statut d'avant relance.
 */
export function editPolicy(status: DossierStatus, engaged: boolean): EditPolicy {
  if (isClosed(status)) return "READ_ONLY";
  const beforeEngagement = status === "IMPORTED" || status === "INCOMPLETE" || status === "READY" || status === "ON_HOLD";
  return !engaged && beforeEngagement ? "FULL" : "LIMITED";
}
