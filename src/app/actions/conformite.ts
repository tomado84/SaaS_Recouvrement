"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/server/db";
import { audit, requireOrg } from "@/lib/server/tenant";

const optionalDate = z.union([z.literal("").transform(() => null), z.coerce.date()]);

const Schema = z.object({
  orgSlug: z.string(),
  insurerName: z.string().trim().max(200),
  insurancePolicyNumber: z.string().trim().max(100),
  insuranceExpiresAt: optionalDate,
  prosecutorDeclaredAt: optionalDate,
});

export async function updateCompliance(formData: FormData) {
  const input = Schema.parse(Object.fromEntries(formData));
  const ctx = await requireOrg(input.orgSlug);
  ctx.assert("org.settings");
  await db.organization.update({
    where: { id: ctx.org.id },
    data: {
      insurerName: input.insurerName || null,
      insurancePolicyNumber: input.insurancePolicyNumber || null,
      insuranceExpiresAt: input.insuranceExpiresAt,
      prosecutorDeclaredAt: input.prosecutorDeclaredAt,
    },
  });
  await audit(ctx, "org.compliance.update");
  revalidatePath(`/app/${input.orgSlug}`, "layout");
}
