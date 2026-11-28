"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { APPROVAL_REQUIRED, type DossierStatus } from "@/lib/domain/dossier-status";
import { db } from "@/lib/server/db";
import { transitionDossierStatus } from "@/lib/server/dossiers/transitions";
import { audit, requireOrg } from "@/lib/server/tenant";

const TransitionSchema = z.object({
  orgSlug: z.string(),
  dossierId: z.string(),
  to: z.string(),
  reason: z.string().max(500).optional(),
});

export async function transitionDossier(formData: FormData) {
  const input = TransitionSchema.parse(Object.fromEntries(formData));
  const ctx = await requireOrg(input.orgSlug);
  ctx.assert("dossier.write");
  const to = input.to as DossierStatus;
  if (APPROVAL_REQUIRED.includes(to)) ctx.assert("dossier.approve");

  const dossier = await db.dossier.findFirst({ where: { id: input.dossierId, organizationId: ctx.org.id }, select: { id: true, status: true } });
  if (!dossier) throw new Error("Dossier introuvable");
  const from = dossier.status as DossierStatus;
  // Transition permise et, pour Prêt, dossier complet : vérifiés par le service sous verrou.
  const result = await transitionDossierStatus({ organizationId: ctx.org.id, userId: ctx.user.id }, dossier.id, to, input.reason ?? null);
  if (result.status === "REFUSED") throw new Error(result.message);
  await audit(ctx, "dossier.transition", { dossierId: dossier.id, from, to });
  revalidatePath(`/app/${input.orgSlug}/dossiers/${dossier.id}`);
}

const NoteSchema = z.object({ orgSlug: z.string(), dossierId: z.string(), note: z.string().trim().min(1).max(2000) });

export async function addNote(formData: FormData) {
  const input = NoteSchema.parse(Object.fromEntries(formData));
  const ctx = await requireOrg(input.orgSlug);
  ctx.assert("dossier.write");
  const dossier = await db.dossier.findFirst({ where: { id: input.dossierId, organizationId: ctx.org.id }, select: { id: true } });
  if (!dossier) throw new Error("Dossier introuvable");
  await db.dossierEvent.create({
    data: { organizationId: ctx.org.id, dossierId: dossier.id, type: "NOTE", actorType: "USER", actorId: ctx.user.id, payload: { note: input.note } },
  });
  revalidatePath(`/app/${input.orgSlug}/dossiers/${dossier.id}`);
}
