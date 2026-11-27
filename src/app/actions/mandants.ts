"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/server/db";
import { audit, requireOrg } from "@/lib/server/tenant";

const MandantSchema = z.object({
  orgSlug: z.string(),
  name: z.string().trim().min(2).max(200),
  siren: z.string().trim().regex(/^\d{9}$/, "SIREN : 9 chiffres").optional().or(z.literal("")),
  email: z.email().optional().or(z.literal("")),
  conventionRef: z.string().trim().min(1),
  signedAt: z.coerce.date(),
  debtorScope: z.enum(["B2B", "B2C", "MIXED"]),
  feeRatePercent: z.coerce.number().min(0).max(100),
  remittanceDays: z.coerce.number().int().min(1).max(90),
});

export type MandantFormState = { error?: string; ok?: boolean } | undefined;

export async function createMandant(_prev: MandantFormState, formData: FormData): Promise<MandantFormState> {
  const parsed = MandantSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues.map((i) => i.message).join(" · ") };
  const input = parsed.data;
  const ctx = await requireOrg(input.orgSlug);
  if (!ctx.can("mandant.write")) return { error: "Vous n'avez pas le droit de créer un mandant." };

  const mandant = await db.mandant.create({
    data: {
      organizationId: ctx.org.id,
      name: input.name,
      siren: input.siren || null,
      email: input.email || null,
      conventions: {
        create: {
          organizationId: ctx.org.id,
          reference: input.conventionRef,
          signedAt: input.signedAt,
          validFrom: input.signedAt,
          debtorScope: input.debtorScope,
          feeRateBps: Math.round(input.feeRatePercent * 100),
          remittanceDays: input.remittanceDays,
          allocationOrder: ["PRINCIPAL", "INTEREST", "PENALTY", "FIXED_INDEMNITY", "OTHER"],
        },
      },
    },
  });
  await audit(ctx, "mandant.create", { mandantId: mandant.id });
  revalidatePath(`/app/${input.orgSlug}/mandants`);
  return { ok: true };
}
