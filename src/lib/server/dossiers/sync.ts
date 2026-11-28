import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { autoStatus, dossierCompleteness, type CompletenessInput } from "@/lib/domain/completeness";
import type { ComplianceIssue } from "@/lib/domain/compliance";
import type { DossierStatus } from "@/lib/domain/dossier-status";
import { db } from "../db";
import { ForbiddenError } from "../tenant";

type Tx = Prisma.TransactionClient;
type Completeness = { issues: ComplianceIssue[]; warnings: ComplianceIssue[] };

const address = (a: { addressLine1: string | null; addressLine2: string | null; postalCode: string | null; city: string | null; country: string }) => ({
  addressLine1: a.addressLine1, addressLine2: a.addressLine2, postalCode: a.postalCode, city: a.city, country: a.country,
});

async function loadInput(client: Tx, organizationId: string, dossierId: string): Promise<{ status: DossierStatus; input: CompletenessInput }> {
  const d = await client.dossier.findFirst({
    where: { id: dossierId, organizationId },
    include: { mandant: true, debtor: true, convention: true, claims: { include: { lines: true } } },
  });
  if (!d) throw new ForbiddenError("Dossier introuvable dans cette agence.");
  return {
    status: d.status,
    input: {
      mandant: { address: address(d.mandant) },
      debtor: { type: d.debtor.type, name: d.debtor.name, emails: d.debtor.emails, address: address(d.debtor) },
      convention: {
        id: d.convention.id, validFrom: d.convention.validFrom, validTo: d.convention.validTo,
        debtorScope: d.convention.debtorScope, oneDossierPerClaim: d.convention.oneDossierPerClaim,
      },
      claims: d.claims.map((c) => ({
        invoiceRef: c.invoiceRef, originDate: c.originDate, entrustedAt: c.entrustedAt,
        hasEnforceableTitle: c.hasEnforceableTitle, lastInterruptionAt: c.lastInterruptionAt,
        lines: c.lines.map((l) => ({ component: l.component, amount: l.amount })),
      })),
    },
  };
}

/**
 * Recalcule la complétude après une écriture touchant le dossier. Seuls IMPORTED / INCOMPLETE / READY
 * basculent (autoStatus) ; un changement est journalisé STATUS_CHANGED par le système.
 */
export async function syncCompleteness(
  tx: Tx,
  organizationId: string,
  dossierId: string,
  now: Date,
): Promise<Completeness & { status: DossierStatus }> {
  const { status, input } = await loadInput(tx, organizationId, dossierId);
  const result = dossierCompleteness(input, now);
  const next = autoStatus(status, result.issues.length);
  if (next === null) return { ...result, status };

  await tx.dossier.update({ where: { id: dossierId }, data: { status: next } });
  await tx.dossierEvent.create({
    data: {
      organizationId, dossierId, type: "STATUS_CHANGED", actorType: "SYSTEM",
      payload: { from: status, to: next, reason: "COMPLETENESS" },
    },
  });
  return { ...result, status: next };
}

/** Motifs et avertissements calculés à la lecture (fiche du dossier) ; n'écrit rien. */
export async function loadCompleteness(organizationId: string, dossierId: string, now: Date = new Date()): Promise<Completeness> {
  const { input } = await loadInput(db, organizationId, dossierId);
  return dossierCompleteness(input, now);
}
