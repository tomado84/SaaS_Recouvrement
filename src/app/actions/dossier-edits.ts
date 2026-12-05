"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { ClaimEntrySchema, DebtorEntrySchema } from "@/lib/domain/dossier-entry-schema";
import { addClaim, deleteClaim, updateClaim, updateDebtor, type EditResult } from "@/lib/server/dossiers/edits";
import { audit, ForbiddenError, requireOrg, type TenantContext } from "@/lib/server/tenant";

/**
 * Modifications depuis la fiche dossier (spec sprint 2A, §7.5 et §9) : créances et débiteur.
 * Entrées revalidées ici ; agence, mandant et politique de modification vérifiés par le service.
 */

export type EditActionResult = {
  error?: string;
  /** Dossier qui porte déjà ce numéro de facture. */
  existingDossierId?: string;
  /** La créance relève d'un nouveau dossier (convention non applicable). */
  newDossier?: boolean;
};

const IdSchema = z.string().min(1);
const DebtorEditSchema = DebtorEntrySchema.omit({ existingDebtorId: true });

function invalidMessage(error: z.ZodError): string {
  const fields = [...new Set(error.issues.map((i) => i.path.join(".") || "saisie"))];
  return `Saisie invalide, vérifiez les champs : ${fields.join(", ")}.`;
}

/** Résultat du service et métadonnées d'audit, construites à partir des seules valeurs validées. */
type Run = { error: string } | { result: EditResult; audit: Prisma.InputJsonValue };

async function guarded(orgSlug: string, action: string, run: (ctx: TenantContext) => Promise<Run>): Promise<EditActionResult> {
  const ctx = await requireOrg(orgSlug);
  let out: Run;
  try {
    ctx.assert("dossier.write");
    out = await run(ctx);
  } catch (err) {
    if (err instanceof ForbiddenError) return { error: err.message };
    throw err;
  }
  if ("error" in out) return { error: out.error };
  const { result } = out;
  if (result.status === "REFUSED")
    return {
      error: result.message,
      ...(result.existingDossierId !== undefined && { existingDossierId: result.existingDossierId }),
      ...(result.newDossier && { newDossier: true }),
    };
  await audit(ctx, action, out.audit);
  // Fiches (dossier, débiteur partagé) et liste des dossiers.
  revalidatePath(`/app/${orgSlug}/dossiers`, "layout");
  return {};
}

const actorOf = (ctx: TenantContext) => ({ organizationId: ctx.org.id, userId: ctx.user.id });

export async function addClaimAction(orgSlug: string, dossierId: unknown, claim: unknown): Promise<EditActionResult> {
  return guarded(orgSlug, "dossier.claim.add", async (ctx) => {
    const id = IdSchema.safeParse(dossierId);
    const parsed = ClaimEntrySchema.safeParse(claim);
    if (!id.success) return { error: "Dossier introuvable." };
    if (!parsed.success) return { error: invalidMessage(parsed.error) };
    const result = await addClaim(actorOf(ctx), id.data, parsed.data);
    return { result, audit: { dossierId: id.data, invoiceRef: parsed.data.invoiceRef.trim() } };
  });
}

export async function updateClaimAction(orgSlug: string, claimId: unknown, claim: unknown): Promise<EditActionResult> {
  return guarded(orgSlug, "dossier.claim.update", async (ctx) => {
    const id = IdSchema.safeParse(claimId);
    const parsed = ClaimEntrySchema.safeParse(claim);
    if (!id.success) return { error: "Créance introuvable." };
    if (!parsed.success) return { error: invalidMessage(parsed.error) };
    const result = await updateClaim(actorOf(ctx), id.data, parsed.data);
    return { result, audit: { claimId: id.data } };
  });
}

export async function deleteClaimAction(orgSlug: string, claimId: unknown): Promise<EditActionResult> {
  return guarded(orgSlug, "dossier.claim.delete", async (ctx) => {
    const id = IdSchema.safeParse(claimId);
    if (!id.success) return { error: "Créance introuvable." };
    const result = await deleteClaim(actorOf(ctx), id.data);
    return { result, audit: { claimId: id.data } };
  });
}

export async function updateDebtorAction(orgSlug: string, debtorId: unknown, data: unknown): Promise<EditActionResult> {
  return guarded(orgSlug, "debtor.update", async (ctx) => {
    const id = IdSchema.safeParse(debtorId);
    const parsed = DebtorEditSchema.safeParse(data);
    if (!id.success) return { error: "Débiteur introuvable." };
    if (!parsed.success) return { error: invalidMessage(parsed.error) };
    const result = await updateDebtor(actorOf(ctx), id.data, parsed.data);
    return { result, audit: { debtorId: id.data } };
  });
}
