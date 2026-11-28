"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { DossierEntrySchema, type DossierEntryInput } from "@/lib/domain/dossier-entry-schema";
import { db } from "@/lib/server/db";
import { commitDossierEntry, previewDossierEntry, type EntryPreview, type EntryResult } from "@/lib/server/dossiers/entry";
import { audit, ForbiddenError, requireOrg } from "@/lib/server/tenant";

/**
 * Actions de la saisie manuelle d'un dossier (assistant et formulaire). L'entrée est un objet
 * sérialisable, toujours revalidé ici par DossierEntrySchema ; agence et mandant sont vérifiés par
 * le service (ForbiddenError → message).
 */

type Ctx = Awaited<ReturnType<typeof requireOrg>>;

function invalidMessage(error: z.ZodError): string {
  const fields = [...new Set(error.issues.map((i) => i.path.join(".") || "saisie"))];
  return `Saisie invalide, vérifiez les champs : ${fields.join(", ")}.`;
}

async function guarded<T>(orgSlug: string, run: (ctx: Ctx) => Promise<T>): Promise<T | { error: string }> {
  const ctx = await requireOrg(orgSlug);
  try {
    ctx.assert("dossier.write");
    return await run(ctx);
  } catch (err) {
    if (err instanceof ForbiddenError) return { error: err.message };
    throw err;
  }
}

/**
 * Convention de chaque dossier existant visé par le plan (le dossier garde la sienne), pour
 * l'afficher au récapitulatif. Filtré par agence.
 */
async function dossierConventions(organizationId: string, mandantId: string, preview: EntryPreview): Promise<Record<string, string>> {
  const ids = preview.plan.targets.flatMap((t) => (t.kind === "EXISTING" ? [t.dossierId] : []));
  if (ids.length === 0) return {};
  const rows = await db.dossier.findMany({ where: { organizationId, mandantId, id: { in: ids } }, select: { id: true, conventionId: true } });
  return Object.fromEntries(rows.map((r) => [r.id, r.conventionId]));
}

export async function previewEntryAction(
  orgSlug: string,
  input: unknown,
): Promise<{ error?: string; preview?: EntryPreview; dossierConventions?: Record<string, string> }> {
  return guarded(orgSlug, async (ctx) => {
    const parsed = DossierEntrySchema.safeParse(input);
    if (!parsed.success) return { error: invalidMessage(parsed.error) };
    const preview = await previewDossierEntry(ctx.org.id, parsed.data);
    return { preview, dossierConventions: await dossierConventions(ctx.org.id, parsed.data.mandantId, preview) };
  });
}

export async function commitEntryAction(
  orgSlug: string,
  input: unknown,
  fingerprint: string,
): Promise<{ error?: string; result?: EntryResult; dossierConventions?: Record<string, string> }> {
  return guarded(orgSlug, async (ctx) => {
    const parsed = DossierEntrySchema.safeParse(input);
    if (!parsed.success) return { error: invalidMessage(parsed.error) };
    if (typeof fingerprint !== "string" || fingerprint === "") return { error: "Vérifiez la saisie avant de créer le dossier." };
    const result = await commitDossierEntry({ organizationId: ctx.org.id, userId: ctx.user.id }, parsed.data, fingerprint);
    if (result.status !== "OK") return { result, dossierConventions: await dossierConventions(ctx.org.id, parsed.data.mandantId, result.preview) };
    const dossierIds = result.dossiers.map((d) => d.dossierId);
    await audit(ctx, "dossier.entry", { dossierIds });
    revalidatePath(`/app/${orgSlug}/dossiers`);
    return { result };
  });
}

export type ExistingDebtorFields = {
  type: DossierEntryInput["debtor"]["type"];
  name: string; siren: string; clientRef: string; emails: string; phones: string;
  addressLine1: string; addressLine2: string; postalCode: string; city: string; country: string;
};

const LoadDebtorSchema = z.object({ mandantId: z.string().min(1), debtorId: z.string().min(1) });

/** Coordonnées d'un débiteur proposé, reprises dans le brouillon après « Oui, c'est lui ». */
export async function loadDebtorAction(
  orgSlug: string,
  mandantId: unknown,
  debtorId: unknown,
): Promise<{ error?: string; debtor?: ExistingDebtorFields }> {
  return guarded(orgSlug, async (ctx) => {
    const parsed = LoadDebtorSchema.safeParse({ mandantId, debtorId });
    if (!parsed.success) return { error: invalidMessage(parsed.error) };
    const d = await db.debtor.findFirst({ where: { id: parsed.data.debtorId, organizationId: ctx.org.id, mandantId: parsed.data.mandantId } });
    if (!d) return { error: "Débiteur introuvable chez ce mandant." };
    return {
      debtor: {
        type: d.type, name: d.name, siren: d.siren ?? "", clientRef: d.clientRef ?? "",
        emails: d.emails.join(", "), phones: d.phones.join(", "),
        addressLine1: d.addressLine1 ?? "", addressLine2: d.addressLine2 ?? "",
        postalCode: d.postalCode ?? "", city: d.city ?? "", country: d.country,
      },
    };
  });
}
