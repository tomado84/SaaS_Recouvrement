// Schéma de saisie partagé client / serveur (spec sprint 2A). Pur : sans db ni server-only.
import { z } from "zod";
import { checkComponent } from "./claims";
import { normalizeRefKey, parseAmountCents, parseDateOnly } from "./normalize";
import type { DebtorType } from "./types";

const DateOnlyString = z.string().refine((s) => parseDateOnly(s) !== null, "Date invalide (format AAAA-MM-JJ).");

export const ClaimLineEntrySchema = z.object({
  component: z.enum(["PRINCIPAL", "INTEREST", "PENALTY", "FIXED_INDEMNITY", "RECOVERY_FEE", "OTHER"]),
  amount: z.string(),
});

export const ClaimEntrySchema = z.object({
  invoiceRef: z.string(),
  label: z.string(),
  originDate: DateOnlyString,
  entrustedAt: DateOnlyString,
  hasEnforceableTitle: z.boolean(),
  lines: z.array(ClaimLineEntrySchema).min(1),
  chosenConventionId: z.string().optional(),
  chosenDossierId: z.string().optional(),
});

export const PostalAddressSchema = z.object({
  addressLine1: z.string().nullable(),
  addressLine2: z.string().nullable(),
  postalCode: z.string().nullable(),
  city: z.string().nullable(),
  country: z.string().default("FR"),
});

export const DebtorEntrySchema = z.object({
  existingDebtorId: z.string().optional(),
  type: z.enum(["COMPANY", "CONSUMER"]),
  name: z.string().trim().min(1).max(200),
  siren: z.union([z.literal(""), z.string().regex(/^\d{9}$/, "Le SIREN comporte 9 chiffres.")]).optional(),
  clientRef: z.string().optional(),
  emails: z.array(z.email()),
  phones: z.array(z.string()),
  address: PostalAddressSchema,
});

export const DossierEntrySchema = z.object({
  mandantId: z.string().min(1),
  debtor: DebtorEntrySchema,
  invoices: z.array(ClaimEntrySchema).min(1).max(50),
  /** Débiteurs proposés auxquels le gestionnaire a répondu « Non » (§2) : une proposition sans réponse bloque. */
  declinedDebtorIds: z.array(z.string().min(1)).max(50).optional(),
});

export type ClaimLineEntry = z.infer<typeof ClaimLineEntrySchema>;
export type ClaimEntry = z.infer<typeof ClaimEntrySchema>;
export type DebtorEntry = z.infer<typeof DebtorEntrySchema>;
export type DossierEntryInput = z.infer<typeof DossierEntrySchema>;

/** Messages bloquants d'une créance saisie ; `today` est comparé au jour près (minuit UTC). */
export function validateClaimEntry(claim: ClaimEntry, debtorType: DebtorType, today: Date): string[] {
  const out: string[] = [];
  if (normalizeRefKey(claim.invoiceRef) === null) out.push("Le numéro de facture est obligatoire.");

  const origin = parseDateOnly(claim.originDate);
  const entrusted = parseDateOnly(claim.entrustedAt);
  const day = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  if (origin && origin.getTime() > day) out.push("La date d'exigibilité ne peut pas être dans le futur.");
  if (entrusted && entrusted.getTime() > day) out.push("La date de prise en charge ne peut pas être dans le futur.");
  if (origin && entrusted && entrusted.getTime() < origin.getTime())
    out.push("La date de prise en charge ne peut pas être antérieure à la date d'exigibilité.");

  for (const line of claim.lines) {
    const amount = parseAmountCents(line.amount);
    if (!amount.ok) out.push(amount.reason);
    const res = checkComponent(line.component, { debtorType, hasEnforceableTitle: claim.hasEnforceableTitle });
    if (!res.ok) out.push(res.reason);
  }
  return out;
}

/** Contrôle l'ensemble des créances d'une saisie, doublons de numéro de facture compris. */
export function validateEntryInvoices(input: DossierEntryInput, today: Date): { index: number; messages: string[] }[] {
  const seen = new Set<string>();
  const result: { index: number; messages: string[] }[] = [];
  input.invoices.forEach((claim, index) => {
    const messages = validateClaimEntry(claim, input.debtor.type, today);
    const key = normalizeRefKey(claim.invoiceRef);
    if (key !== null) {
      if (seen.has(key)) messages.push(`Numéro de facture ${claim.invoiceRef.trim()} en double dans cette saisie.`);
      seen.add(key);
    }
    if (messages.length > 0) result.push({ index, messages });
  });
  return result;
}
