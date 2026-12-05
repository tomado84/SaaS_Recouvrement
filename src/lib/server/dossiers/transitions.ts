import "server-only";
import { isEngaged, requiresCompleteness } from "@/lib/domain/completeness";
import { canTransition, STATUS_LABELS, type DossierStatus } from "@/lib/domain/dossier-status";
import { db } from "../db";
import { ForbiddenError } from "../tenant";
import { lockMandant, type EntryActor } from "./entry";
import { completenessIn, syncCompleteness } from "./sync";

export type TransitionResult = { status: "OK" } | { status: "REFUSED"; message: string };

/**
 * Changement de statut manuel. Les droits (dossier.write, dossier.approve) sont vérifiés par
 * l'action. Passer à Prêt, ou entrer en relance (Amiable) depuis Prêt ou Suspendu, exige un
 * dossier complet (spec §8) : un « Prêt » peut être périmé (données modifiées hors saisie). Contrôlé
 * sous le verrou du mandant, comme les modifications, pour ne pas croiser une écriture concurrente.
 */

export async function transitionDossierStatus(
  actor: EntryActor,
  dossierId: string,
  to: DossierStatus,
  reason: string | null = null,
  now: Date = new Date(),
): Promise<TransitionResult> {
  const { organizationId } = actor;
  const found = await db.dossier.findFirst({ where: { id: dossierId, organizationId }, select: { mandantId: true } });
  if (!found) throw new ForbiddenError("Dossier introuvable dans cette agence.");

  return db.$transaction(async (tx) => {
    await lockMandant(tx, organizationId, found.mandantId);
    const dossier = await tx.dossier.findFirstOrThrow({ where: { id: dossierId, organizationId } });
    const from = dossier.status as DossierStatus;
    // Un dossier déjà passé en relance ne redevient jamais Prêt (sinon la politique LIMITED sauterait).
    if (!canTransition(from, to, isEngaged(dossier)))
      return { status: "REFUSED", message: `Passage impossible de « ${STATUS_LABELS[from]} » à « ${STATUS_LABELS[to] ?? to} ».` };
    if (requiresCompleteness(from, to)) {
      const { issues } = await completenessIn(tx, organizationId, dossierId, now);
      if (issues.length > 0) {
        // Un « Prêt » incomplet repasse Incomplet (journalisé par le système) ; le refus reste commité.
        if (from === "READY") await syncCompleteness(tx, organizationId, dossierId, now);
        return {
          status: "REFUSED",
          message: `Le dossier ne peut pas passer à ${STATUS_LABELS[to]} : ${issues.map((i) => i.message).join(" ")}`,
        };
      }
    }
    await tx.dossier.update({
      where: { id: dossierId },
      data: {
        status: to,
        ...(to === "AMICABLE" && dossier.engagedAt === null && { engagedAt: now }),
        ...(to.startsWith("CLOSED_") && { closedAt: now, closeReason: reason }),
      },
    });
    await tx.dossierEvent.create({
      data: {
        organizationId, dossierId, type: "STATUS_CHANGED", actorType: "USER", actorId: actor.userId,
        payload: { from, to, reason },
      },
    });
    return { status: "OK" };
  }, { maxWait: 10_000, timeout: 20_000 });
}
