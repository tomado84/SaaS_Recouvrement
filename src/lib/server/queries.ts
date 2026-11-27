import "server-only";
import type { DossierStatus } from "@/lib/domain/dossier-status";
import { isActive } from "@/lib/domain/dossier-status";
import { prescriptionDate, prescriptionStatus } from "@/lib/domain/prescription";
import { db } from "./db";

/**
 * Accès aux données métier. Chaque fonction exige l'organizationId en premier argument
 * et l'applique dans le WHERE : c'est la garantie d'isolation entre agences (testée).
 */

type LineLike = { amount: number; paid: number };
export const balanceOf = (lines: LineLike[]) => lines.reduce((s, l) => s + l.amount - l.paid, 0);
export const paidOf = (lines: LineLike[]) => lines.reduce((s, l) => s + l.paid, 0);

export async function listDossiers(organizationId: string, filter: { status?: DossierStatus; mandantId?: string } = {}) {
  const dossiers = await db.dossier.findMany({
    where: { organizationId, ...(filter.status && { status: filter.status }), ...(filter.mandantId && { mandantId: filter.mandantId }) },
    include: { debtor: true, mandant: true, claims: { include: { lines: true } } },
    orderBy: { openedAt: "desc" },
    take: 200,
  });
  return dossiers.map((d) => ({ ...d, balance: balanceOf(d.claims.flatMap((c) => c.lines)) }));
}

export async function getDossier(organizationId: string, id: string) {
  const dossier = await db.dossier.findFirst({
    where: { id, organizationId },
    include: {
      debtor: true,
      mandant: true,
      convention: true,
      claims: { include: { lines: true }, orderBy: { originDate: "asc" } },
      events: { orderBy: { createdAt: "desc" }, take: 50 },
      promises: true,
      disputes: true,
    },
  });
  if (!dossier) return null;
  const claims = dossier.claims.map((c) => {
    const date = prescriptionDate({
      originDate: c.originDate,
      lastInterruptionAt: c.lastInterruptionAt,
      debtorType: dossier.debtor.type,
      hasEnforceableTitle: c.hasEnforceableTitle,
    });
    return { ...c, balance: balanceOf(c.lines), prescriptionDate: date, prescription: prescriptionStatus(date) };
  });
  return { ...dossier, claims, balance: balanceOf(dossier.claims.flatMap((c) => c.lines)) };
}

export async function listMandants(organizationId: string) {
  return db.mandant.findMany({
    where: { organizationId },
    include: { conventions: { orderBy: { validFrom: "desc" } }, _count: { select: { dossiers: true } } },
    orderBy: { name: "asc" },
  });
}

export async function dashboardStats(organizationId: string) {
  const dossiers = await db.dossier.findMany({
    where: { organizationId },
    select: {
      status: true,
      mandantId: true,
      debtor: { select: { type: true } },
      claims: { select: { originDate: true, lastInterruptionAt: true, hasEnforceableTitle: true, lines: { select: { amount: true, paid: true } } } },
    },
  });
  let outstanding = 0, collected = 0, active = 0, prescriptionSoon = 0;
  const byStatus: Partial<Record<DossierStatus, number>> = {};
  for (const d of dossiers) {
    const status = d.status as DossierStatus;
    byStatus[status] = (byStatus[status] ?? 0) + 1;
    const lines = d.claims.flatMap((c) => c.lines);
    collected += paidOf(lines);
    if (isActive(status) || status === "READY") {
      outstanding += balanceOf(lines);
      active++;
      if (d.claims.some((c) => balanceOf(c.lines) > 0 && prescriptionStatus(prescriptionDate({ ...c, debtorType: d.debtor.type })) !== "OK")) prescriptionSoon++;
    }
  }
  const total = outstanding + collected;
  return { count: dossiers.length, active, outstanding, collected, recoveryRate: total ? collected / total : 0, prescriptionSoon, byStatus };
}
