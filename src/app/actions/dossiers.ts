"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { APPROVAL_REQUIRED, canTransition, type DossierStatus } from "@/lib/domain/dossier-status";
import { db } from "@/lib/server/db";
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

  const dossier = await db.dossier.findFirst({ where: { id: input.dossierId, organizationId: ctx.org.id } });
  if (!dossier) throw new Error("Dossier introuvable");
  const from = dossier.status as DossierStatus;
  if (!canTransition(from, to)) throw new Error(`Transition interdite : ${from} → ${to}`);

  await db.$transaction([
    db.dossier.update({
      where: { id: dossier.id },
      data: { status: to, ...(to.startsWith("CLOSED_") && { closedAt: new Date(), closeReason: input.reason }) },
    }),
    db.dossierEvent.create({
      data: {
        organizationId: ctx.org.id,
        dossierId: dossier.id,
        type: "STATUS_CHANGED",
        actorType: "USER",
        actorId: ctx.user.id,
        payload: { from, to, reason: input.reason ?? null },
      },
    }),
  ]);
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
