"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { updateMandantContact } from "@/lib/server/dossiers/edits";
import { createMandantRecord } from "@/lib/server/mandants";
import { audit, ForbiddenError, requireOrg } from "@/lib/server/tenant";

const optionalText = z.string().trim().max(200).optional().default("");
const SirenField = z.string().trim().regex(/^\d{9}$/, "SIREN : 9 chiffres").optional().or(z.literal(""));
const EmailField = z.email("Email invalide").optional().or(z.literal(""));
const AddressFields = {
  addressLine1: optionalText,
  addressLine2: optionalText,
  postalCode: z.string().trim().max(20).optional().default(""),
  city: optionalText,
  country: z.string().trim().max(2).optional().default("FR"),
};

const MandantSchema = z.object({
  orgSlug: z.string(),
  name: z.string().trim().min(2).max(200),
  siren: SirenField,
  email: EmailField,
  ...AddressFields,
  conventionRef: z.string().trim().min(1),
  signedAt: z.coerce.date(),
  debtorScope: z.enum(["B2B", "B2C", "MIXED"]),
  feeRatePercent: z.coerce.number().min(0).max(100),
  remittanceDays: z.coerce.number().int().min(1).max(90),
});

export type MandantFormState = { error?: string; ok?: boolean } | undefined;

const orNull = (s: string | undefined) => (s === undefined || s === "" ? null : s);
const addressOf = (a: { addressLine1: string; addressLine2: string; postalCode: string; city: string; country: string }) => ({
  addressLine1: orNull(a.addressLine1), addressLine2: orNull(a.addressLine2),
  postalCode: orNull(a.postalCode), city: orNull(a.city), country: a.country.toUpperCase() || "FR",
});

export async function createMandant(_prev: MandantFormState, formData: FormData): Promise<MandantFormState> {
  const parsed = MandantSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues.map((i) => i.message).join(" · ") };
  const input = parsed.data;
  const ctx = await requireOrg(input.orgSlug);
  if (!ctx.can("mandant.write")) return { error: "Vous n'avez pas le droit de créer un mandant." };

  const mandant = await createMandantRecord(ctx.org.id, {
    name: input.name,
    siren: orNull(input.siren),
    email: orNull(input.email),
    address: addressOf(input),
    convention: {
      reference: input.conventionRef,
      signedAt: input.signedAt,
      debtorScope: input.debtorScope,
      feeRateBps: Math.round(input.feeRatePercent * 100),
      remittanceDays: input.remittanceDays,
    },
  });
  await audit(ctx, "mandant.create", { mandantId: mandant.id });
  revalidatePath(`/app/${input.orgSlug}/mandants`);
  return { ok: true };
}

const MandantContactSchema = z.object({
  name: z.string().trim().min(2, "Le nom du mandant comporte au moins 2 caractères.").max(200),
  siren: SirenField,
  email: EmailField,
  ...AddressFields,
});

export type MandantContactInput = z.input<typeof MandantContactSchema>;

/** « Modifier les coordonnées » d'un mandant : nom, SIREN, email, adresse (les conventions ne changent pas ici). */
export async function updateMandantAction(orgSlug: string, mandantId: unknown, data: unknown): Promise<{ error?: string }> {
  const ctx = await requireOrg(orgSlug);
  if (!ctx.can("mandant.write")) return { error: "Vous n'avez pas le droit de modifier un mandant." };
  if (typeof mandantId !== "string" || mandantId === "") return { error: "Mandant introuvable." };
  const parsed = MandantContactSchema.safeParse(data);
  if (!parsed.success) return { error: parsed.error.issues.map((i) => i.message).join(" · ") };
  const input = parsed.data;
  try {
    const result = await updateMandantContact({ organizationId: ctx.org.id, userId: ctx.user.id }, mandantId, {
      name: input.name, siren: orNull(input.siren), email: orNull(input.email), address: addressOf(input),
    });
    if (result.status === "REFUSED") return { error: result.message };
  } catch (err) {
    if (err instanceof ForbiddenError) return { error: err.message };
    throw err;
  }
  await audit(ctx, "mandant.update", { mandantId });
  revalidatePath(`/app/${orgSlug}/mandants`);
  // L'adresse du mandant entre dans la complétude de ses dossiers : fiches et liste à rafraîchir.
  revalidatePath(`/app/${orgSlug}/dossiers`, "layout");
  return {};
}
