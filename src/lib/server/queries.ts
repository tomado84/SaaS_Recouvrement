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
      // Lignes dans l'ordre des identifiants : la modification en relance les rapproche par position.
      claims: { include: { lines: { orderBy: { id: "asc" } } }, orderBy: [{ originDate: "asc" }, { id: "asc" }] },
      // Départage par id : plusieurs événements d'une même écriture peuvent partager leur horodatage.
      events: { orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 50 },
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
  // Alertes de regroupement (bandeau), quel que soit leur âge dans le journal.
  const alertEvents = await db.dossierEvent.findMany({
    where: { organizationId, dossierId: id, type: "ALERT" },
    select: { payload: true },
    orderBy: { createdAt: "asc" },
  });
  const alerts = [...new Set(alertEvents.map((e) => (e.payload as { code?: unknown } | null)?.code).filter((c): c is string => typeof c === "string"))];
  return { ...dossier, claims, alerts, balance: balanceOf(dossier.claims.flatMap((c) => c.lines)) };
}

/**
 * Dossiers de l'agence parmi `ids` (bandeau après une saisie), avec la façon dont la saisie les a
 * touchés : créé, ou facture rattachée (dernier CLAIM_ADDED). Les ids d'une autre agence sont ignorés.
 */
export async function entryOutcome(organizationId: string, ids: string[]) {
  const wanted = [...new Set(ids)].slice(0, 50);
  if (wanted.length === 0) return [];
  const dossiers = await db.dossier.findMany({ where: { organizationId, id: { in: wanted } }, select: { id: true, reference: true } });
  const added = await db.dossierEvent.findMany({
    where: { organizationId, dossierId: { in: dossiers.map((d) => d.id) }, type: "CLAIM_ADDED" },
    select: { dossierId: true, payload: true },
    orderBy: { createdAt: "desc" },
  });
  const byId = new Map(dossiers.map((d) => [d.id, d]));
  return wanted.flatMap((id) => {
    const d = byId.get(id);
    if (!d) return [];
    const last = added.find((e) => e.dossierId === id);
    return [{ ...d, attached: (last?.payload as { reason?: unknown } | null)?.reason === "ATTACHED" }];
  });
}

export async function listMandants(organizationId: string) {
  return db.mandant.findMany({
    where: { organizationId },
    include: { conventions: { orderBy: { validFrom: "desc" } }, _count: { select: { dossiers: true } } },
    orderBy: { name: "asc" },
  });
}

/** Nom (ou email) des utilisateurs auteurs d'événements du journal, par id. */
export async function eventActorNames(events: { actorType: string; actorId: string | null }[]): Promise<Map<string, string>> {
  const ids = [...new Set(events.flatMap((e) => (e.actorType === "USER" && e.actorId !== null ? [e.actorId] : [])))];
  if (ids.length === 0) return new Map();
  const users = await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true } });
  return new Map(users.map((u) => [u.id, u.name?.trim() || u.email]));
}

export async function getMandant(organizationId: string, id: string) {
  return db.mandant.findFirst({ where: { id, organizationId } });
}

/** Débiteur d'un dossier et l'ensemble de ses dossiers chez ce mandant (le débiteur leur est commun). */
export async function getDossierDebtor(organizationId: string, dossierId: string) {
  const dossier = await db.dossier.findFirst({
    where: { id: dossierId, organizationId },
    select: { id: true, reference: true, status: true, engagedAt: true, mandantId: true, debtor: true, mandant: { select: { name: true } } },
  });
  if (!dossier) return null;
  const dossiers = await db.dossier.findMany({
    where: { organizationId, mandantId: dossier.mandantId, debtorId: dossier.debtor.id },
    select: { id: true, reference: true, status: true, engagedAt: true },
    orderBy: { openedAt: "asc" },
  });
  return { ...dossier, dossiers };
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
