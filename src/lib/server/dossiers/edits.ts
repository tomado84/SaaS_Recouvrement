import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { normalizeEmail } from "@/lib/domain/auth-rules";
import { editPolicy, isEngaged } from "@/lib/domain/completeness";
import { validateClaimEntry, type ClaimEntry, type DebtorEntry } from "@/lib/domain/dossier-entry-schema";
import {
  ALERT_LABELS,
  alertsForStatus,
  applicableConventions,
  decideAttachment,
  mergeAlerts,
  procedureAlertsFor,
} from "@/lib/domain/dossier-grouping";
import { isClosed, STATUS_LABELS } from "@/lib/domain/dossier-status";
import { formatEUR } from "@/lib/domain/money";
import {
  formatDateOnly,
  normalizeRefKey,
  normalizeSiren,
  parseAmountCents,
  parseDateOnly,
  type PostalAddress,
} from "@/lib/domain/normalize";
import type { ClaimComponent } from "@/lib/domain/types";
import { db } from "../db";
import { ForbiddenError } from "../tenant";
import {
  checkDebtor,
  debtorFields,
  DOSSIER_ORDER,
  DOSSIER_SELECT,
  isUniqueViolation,
  lockMandant,
  snapshot,
  stableStringify,
  type EntryActor,
} from "./entry";
import { syncCompleteness } from "./sync";

/**
 * Modifications après création (spec sprint 2A, §7.5 et §9) : créances, débiteur, coordonnées du
 * mandant. Chaque écriture s'exécute sous le verrou du mandant concerné, est journalisée, puis la
 * complétude des dossiers touchés est recalculée. L'audit (`audit()`) reste dans la couche action.
 */

type Tx = Prisma.TransactionClient;

/** `newDossier` : la créance relève d’un autre dossier (convention non applicable), à créer par la saisie. */
export type EditResult = { status: "OK" } | { status: "REFUSED"; message: string; existingDossierId?: string; newDossier?: true };

const OK: EditResult = { status: "OK" };
const refused = (message: string, existingDossierId?: string): EditResult =>
  existingDossierId === undefined ? { status: "REFUSED", message } : { status: "REFUSED", message, existingDossierId };

const READ_ONLY_MESSAGE = "Ce dossier est clôturé : il est en lecture seule.";
const TX_OPTIONS = { maxWait: 10_000, timeout: 20_000 };

/** Transaction sous le verrou du mandant ; une violation d'unicité devient un refus explicite. */
async function underMandantLock(
  organizationId: string,
  mandantId: string,
  onConflict: () => Promise<EditResult>,
  fn: (tx: Tx) => Promise<EditResult>,
): Promise<EditResult> {
  try {
    return await db.$transaction(async (tx) => {
      await lockMandant(tx, organizationId, mandantId);
      return fn(tx);
    }, TX_OPTIONS);
  } catch (err) {
    if (isUniqueViolation(err)) return onConflict();
    throw err;
  }
}

function userEvent(tx: Tx, actor: EntryActor, dossierId: string, type: string, payload: Prisma.InputJsonValue) {
  return tx.dossierEvent.create({
    data: { organizationId: actor.organizationId, dossierId, type, actorType: "USER", actorId: actor.userId, payload },
  });
}

// ───────────── Créances ─────────────

type LineRow = { id: string; component: ClaimComponent; amount: number; paid: number };
type ClaimSnapshot = {
  invoiceRef: string; label: string; originDate: string; entrustedAt: string; hasEnforceableTitle: boolean;
  lines: { component: string; amount: number }[];
};

const toIsoDay = (d: Date) => d.toISOString().slice(0, 10);

function claimSnapshot(
  c: { invoiceRef: string; label: string; originDate: Date; entrustedAt: Date; hasEnforceableTitle: boolean },
  lines: { component: string; amount: number }[],
): ClaimSnapshot {
  return {
    invoiceRef: c.invoiceRef, label: c.label, originDate: toIsoDay(c.originDate), entrustedAt: toIsoDay(c.entrustedAt),
    hasEnforceableTitle: c.hasEnforceableTitle, lines: lines.map((l) => ({ component: l.component, amount: l.amount })),
  };
}

/** Montants saisis en centimes ; appelé après `validateClaimEntry` (montants déjà valides). */
function entryCents(claim: ClaimEntry): number[] {
  return claim.lines.map((l) => {
    const amount = parseAmountCents(l.amount);
    if (!amount.ok) throw new Error("Montant non validé"); // exclu par validateClaimEntry
    return amount.cents;
  });
}

async function loadDossier(tx: Tx, organizationId: string, dossierId: string) {
  const dossier = await tx.dossier.findFirst({ where: { id: dossierId, organizationId } });
  if (!dossier) throw new ForbiddenError("Dossier introuvable dans cette agence.");
  return dossier;
}

async function debtorTypeOf(tx: Tx, organizationId: string, debtorId: string) {
  return (await tx.debtor.findFirstOrThrow({ where: { id: debtorId, organizationId }, select: { type: true } })).type;
}

/** Dossier qui porte déjà ce numéro de facture chez le mandant (hors créance `exceptClaimId`). */
async function findEntrusted(client: Tx, organizationId: string, mandantId: string, invoiceKey: string, exceptClaimId?: string) {
  const known = await client.claim.findFirst({
    where: { organizationId, mandantId, invoiceKey, ...(exceptClaimId !== undefined && { id: { not: exceptClaimId } }) },
    select: { dossierId: true },
  });
  if (!known) return null;
  return client.dossier.findFirstOrThrow({ where: { id: known.dossierId, organizationId }, select: { id: true, reference: true } });
}

async function entrustedRefusal(client: Tx, organizationId: string, mandantId: string, invoiceKey: string, exceptClaimId?: string): Promise<EditResult | null> {
  const known = await findEntrusted(client, organizationId, mandantId, invoiceKey, exceptClaimId);
  return known ? refused(`Facture déjà confiée (dossier ${known.reference}).`, known.id) : null;
}

const conflictFor = (organizationId: string, mandantId: string, invoiceKey: string | null, exceptClaimId?: string) => async () =>
  (invoiceKey !== null && (await entrustedRefusal(db, organizationId, mandantId, invoiceKey, exceptClaimId))) ||
  refused("Cette facture vient d'être confiée par ailleurs : rechargez la page.");

export async function addClaim(actor: EntryActor, dossierId: string, claim: ClaimEntry, now: Date = new Date()): Promise<EditResult> {
  const { organizationId } = actor;
  const { mandantId } = await loadDossier(db, organizationId, dossierId);
  const invoiceKey = normalizeRefKey(claim.invoiceRef);

  return underMandantLock(organizationId, mandantId, conflictFor(organizationId, mandantId, invoiceKey), async (tx) => {
    const dossier = await loadDossier(tx, organizationId, dossierId);
    if (editPolicy(dossier.status, isEngaged(dossier)) === "READ_ONLY") return refused(READ_ONLY_MESSAGE);

    const debtorType = await debtorTypeOf(tx, organizationId, dossier.debtorId);
    const errors = validateClaimEntry(claim, debtorType, now);
    if (errors.length > 0) return refused(errors.join(" "));
    const entrustedAt = parseDateOnly(claim.entrustedAt)!;
    // Facture déjà confiée : ce motif prime (lien vers le dossier existant), avant tout regroupement.
    const duplicate = await entrustedRefusal(tx, organizationId, mandantId, invoiceKey!);
    if (duplicate) return duplicate;

    const convention = await tx.convention.findFirstOrThrow({
      where: { id: dossier.conventionId, organizationId },
      select: { id: true, validFrom: true, validTo: true, debtorScope: true, oneDossierPerClaim: true },
    });
    const toNewDossier = (reason: string, notes = ""): EditResult =>
      ({ status: "REFUSED", message: `${reason} : créez un nouveau dossier pour cette facture.${notes}`, newDossier: true });
    // Même motif que la complétude : la date d'abord, puis le type de débiteur.
    if (applicableConventions([{ ...convention, debtorScope: "MIXED" }], entrustedAt, debtorType).length === 0)
      return toNewDossier(`La convention de ce dossier ne s'applique pas à une créance prise en charge le ${formatDateOnly(entrustedAt)}`);
    if (applicableConventions([convention], entrustedAt, debtorType).length === 0)
      return toNewDossier("La convention de ce dossier ne couvre pas ce type de débiteur (entreprise / particulier)");

    // Règle de regroupement de la saisie (§2), appliquée au seul dossier courant : il doit pouvoir
    // recevoir la facture (ni judiciaire, ni procédure collective, ni convention « un dossier par facture »).
    const siblings = await tx.dossier.findMany({
      where: { organizationId, mandantId, debtorId: dossier.debtorId }, select: { status: true }, orderBy: { id: "asc" },
    });
    const procedure = procedureAlertsFor(siblings);
    const decision = decideAttachment(
      [{ id: dossier.id, status: dossier.status, conventionId: dossier.conventionId, openedAt: dossier.openedAt }],
      [convention],
    );
    if (decision.kind !== "ATTACH") {
      const why = convention.oneDossierPerClaim
        ? "La convention de ce dossier impose un dossier par facture"
        : `Un dossier « ${STATUS_LABELS[dossier.status]} » ne reçoit plus de nouvelle créance`;
      return toNewDossier(why, procedure.map((code) => ` ${ALERT_LABELS[code]}`).join(""));
    }

    const invoiceRef = claim.invoiceRef.trim();
    const created = await tx.claim.create({
      data: {
        organizationId, dossierId, mandantId, invoiceRef, invoiceKey: invoiceKey!, label: claim.label.trim(),
        originDate: parseDateOnly(claim.originDate)!, entrustedAt, hasEnforceableTitle: claim.hasEnforceableTitle,
      },
      select: { id: true },
    });
    const cents = entryCents(claim);
    await tx.claimLine.createMany({ data: claim.lines.map((l, i) => ({ claimId: created.id, component: l.component, amount: cents[i] })) });
    await userEvent(tx, actor, dossierId, "CLAIM_ADDED", { invoiceRef, reason: "ATTACHED" });
    // Mêmes alertes qu'un rattachement à la saisie (§2) : statut du dossier, puis procédures du débiteur.
    for (const code of mergeAlerts([alertsForStatus(dossier.status), procedure])) await userEvent(tx, actor, dossierId, "ALERT", { code });
    await syncCompleteness(tx, organizationId, dossierId, now);
    return OK;
  });
}

async function claimMandant(organizationId: string, claimId: string): Promise<string> {
  const claim = await db.claim.findFirst({ where: { id: claimId, organizationId }, select: { mandantId: true } });
  if (!claim) throw new ForbiddenError("Créance introuvable dans cette agence.");
  return claim.mandantId;
}

/** Créance, lignes et dossier relus sous le verrou ; null si la créance a été supprimée entre-temps. */
async function loadClaim(tx: Tx, organizationId: string, claimId: string) {
  const claim = await tx.claim.findFirst({ where: { id: claimId, organizationId } });
  if (!claim) return null;
  const lines: LineRow[] = await tx.claimLine.findMany({
    where: { claimId }, select: { id: true, component: true, amount: true, paid: true }, orderBy: { id: "asc" },
  });
  const dossier = await loadDossier(tx, organizationId, claim.dossierId);
  return { claim, lines, dossier };
}

const GONE = "Cette créance n'existe plus : rechargez la page.";

/** En relance : seuls le libellé et la baisse des montants des lignes existantes sont admis. */
function limitedRefusal(
  current: { invoiceKey: string; originDate: Date; entrustedAt: Date; hasEnforceableTitle: boolean },
  lines: LineRow[],
  claim: ClaimEntry,
  cents: number[],
): string | null {
  const engaged = "le dossier est en relance";
  if (normalizeRefKey(claim.invoiceRef) !== current.invoiceKey) return `Le numéro de facture ne peut plus être modifié : ${engaged}.`;
  if (parseDateOnly(claim.originDate)!.getTime() !== current.originDate.getTime()) return `La date d'exigibilité ne peut plus être modifiée : ${engaged}.`;
  if (parseDateOnly(claim.entrustedAt)!.getTime() !== current.entrustedAt.getTime()) return `La date de prise en charge ne peut plus être modifiée : ${engaged}.`;
  if (claim.hasEnforceableTitle !== current.hasEnforceableTitle) return `Le titre exécutoire ne peut plus être modifié : ${engaged}.`;
  if (claim.lines.length !== lines.length || claim.lines.some((l, i) => l.component !== lines[i].component))
    return `Aucune ligne ne peut être ajoutée, retirée ou changée de nature : ${engaged}. Une somme supplémentaire est une nouvelle créance.`;
  for (const [i, line] of lines.entries()) {
    if (cents[i] > line.amount) return `Un montant ne peut pas être augmenté : ${engaged}. Saisissez une nouvelle créance pour la différence.`;
    if (cents[i] < line.paid) return `Un montant ne peut pas descendre sous ce qui a déjà été encaissé (${formatEUR(line.paid)}).`;
  }
  return null;
}

export async function updateClaim(actor: EntryActor, claimId: string, claim: ClaimEntry, now: Date = new Date()): Promise<EditResult> {
  const { organizationId } = actor;
  const mandantId = await claimMandant(organizationId, claimId);
  const invoiceKey = normalizeRefKey(claim.invoiceRef);

  return underMandantLock(organizationId, mandantId, conflictFor(organizationId, mandantId, invoiceKey, claimId), async (tx) => {
    const loaded = await loadClaim(tx, organizationId, claimId);
    if (!loaded) return refused(GONE);
    const { claim: current, lines, dossier } = loaded;
    const policy = editPolicy(dossier.status, isEngaged(dossier));
    if (policy === "READ_ONLY") return refused(READ_ONLY_MESSAGE);

    const debtorType = await debtorTypeOf(tx, organizationId, dossier.debtorId);
    const errors = validateClaimEntry(claim, debtorType, now);
    if (errors.length > 0) return refused(errors.join(" "));
    const cents = entryCents(claim);
    const before = claimSnapshot(current, lines);

    if (policy === "LIMITED") {
      const reason = limitedRefusal(current, lines, claim, cents);
      if (reason !== null) return refused(reason);
      const label = claim.label.trim();
      if (label !== current.label) await tx.claim.update({ where: { id: claimId }, data: { label } });
      for (const [i, line] of lines.entries())
        if (cents[i] !== line.amount) await tx.claimLine.update({ where: { id: line.id }, data: { amount: cents[i] } });
    } else {
      if (invoiceKey !== current.invoiceKey) {
        const duplicate = await entrustedRefusal(tx, organizationId, mandantId, invoiceKey!, claimId);
        if (duplicate) return duplicate;
      }
      await tx.claim.update({
        where: { id: claimId },
        data: {
          invoiceRef: claim.invoiceRef.trim(), invoiceKey: invoiceKey!, label: claim.label.trim(),
          originDate: parseDateOnly(claim.originDate)!, entrustedAt: parseDateOnly(claim.entrustedAt)!,
          hasEnforceableTitle: claim.hasEnforceableTitle,
        },
      });
      // Avant relance, rien n'est encaissé : les lignes sont remplacées.
      await tx.claimLine.deleteMany({ where: { claimId } });
      await tx.claimLine.createMany({ data: claim.lines.map((l, i) => ({ claimId, component: l.component, amount: cents[i] })) });
    }

    const updated = await tx.claim.findFirstOrThrow({ where: { id: claimId, organizationId } });
    const updatedLines = await tx.claimLine.findMany({ where: { claimId }, select: { component: true, amount: true }, orderBy: { id: "asc" } });
    const after = claimSnapshot(updated, updatedLines);
    if (stableStringify(before) !== stableStringify(after))
      await userEvent(tx, actor, dossier.id, "CLAIM_UPDATED", { before, after });
    await syncCompleteness(tx, organizationId, dossier.id, now);
    return OK;
  });
}

export async function deleteClaim(actor: EntryActor, claimId: string, now: Date = new Date()): Promise<EditResult> {
  const { organizationId } = actor;
  const mandantId = await claimMandant(organizationId, claimId);

  return underMandantLock(organizationId, mandantId, async () => refused(GONE), async (tx) => {
    const loaded = await loadClaim(tx, organizationId, claimId);
    if (!loaded) return refused(GONE);
    const { claim, lines, dossier } = loaded;
    const policy = editPolicy(dossier.status, isEngaged(dossier));
    if (policy === "READ_ONLY") return refused(READ_ONLY_MESSAGE);
    if (policy === "LIMITED") return refused("Une créance ne peut plus être supprimée une fois le dossier en relance.");

    const before = claimSnapshot(claim, lines);
    await tx.claimLine.deleteMany({ where: { claimId } });
    await tx.claim.delete({ where: { id: claimId } });
    await userEvent(tx, actor, dossier.id, "CLAIM_DELETED", { before });
    await syncCompleteness(tx, organizationId, dossier.id, now);
    return OK;
  });
}

// ───────────── Débiteur ─────────────

export async function updateDebtor(
  actor: EntryActor,
  debtorId: string,
  data: Omit<DebtorEntry, "existingDebtorId">,
  now: Date = new Date(),
): Promise<EditResult> {
  const { organizationId } = actor;
  const found = await db.debtor.findFirst({ where: { id: debtorId, organizationId }, select: { mandantId: true } });
  if (!found) throw new ForbiddenError("Débiteur introuvable dans cette agence.");
  const { mandantId } = found;

  const onConflict = async () => refused("Ce code client ou ce SIREN vient d'être attribué à un autre débiteur du mandant : rechargez la page.");
  return underMandantLock(organizationId, mandantId, onConflict, async (tx) => {
    const existing = await tx.debtor.findFirstOrThrow({ where: { id: debtorId, organizationId, mandantId } });
    const dossiers = await tx.dossier.findMany({ where: { organizationId, mandantId, debtorId }, select: DOSSIER_SELECT, orderBy: DOSSIER_ORDER });
    const fields = debtorFields(data);
    // Mêmes règles que la saisie : unicité du code client / SIREN, type et SIREN verrouillés en relance.
    const errors = await checkDebtor(tx, organizationId, mandantId, fields, existing, dossiers);
    if (errors.length > 0) return refused(errors.join(" "));

    const before = snapshot(existing);
    const after = snapshot(fields);
    if (stableStringify(before) === stableStringify(after)) return OK;
    await tx.debtor.update({ where: { id: debtorId }, data: after });
    for (const d of dossiers.filter((x) => !isClosed(x.status))) {
      await userEvent(tx, actor, d.id, "DEBTOR_UPDATED", { before, after });
      await syncCompleteness(tx, organizationId, d.id, now);
    }
    return OK;
  });
}

// ───────────── Mandant ─────────────

const trimOrNull = (s: string | null | undefined): string | null => {
  const t = (s ?? "").trim();
  return t === "" ? null : t;
};

export async function updateMandantContact(
  actor: EntryActor,
  mandantId: string,
  data: { name: string; siren: string | null; email: string | null; address: PostalAddress },
  now: Date = new Date(),
): Promise<EditResult> {
  const { organizationId } = actor;
  const found = await db.mandant.findFirst({ where: { id: mandantId, organizationId }, select: { id: true } });
  if (!found) throw new ForbiddenError("Mandant introuvable dans cette agence.");

  const name = data.name.trim();
  if (name === "") return refused("Le nom du mandant est obligatoire.");
  const siren = trimOrNull(data.siren);
  const email = trimOrNull(data.email);

  return underMandantLock(organizationId, mandantId, async () => refused("Modification impossible : rechargez la page."), async (tx) => {
    await tx.mandant.update({
      where: { id: mandantId },
      data: {
        name,
        siren: siren === null ? null : normalizeSiren(siren),
        email: email === null ? null : normalizeEmail(email),
        addressLine1: trimOrNull(data.address.addressLine1),
        addressLine2: trimOrNull(data.address.addressLine2),
        postalCode: trimOrNull(data.address.postalCode),
        city: trimOrNull(data.address.city),
        country: trimOrNull(data.address.country) ?? "FR",
      },
    });
    // L'adresse du mandant entre dans la complétude : seuls les dossiers avant relance basculent.
    const dossiers = await tx.dossier.findMany({
      where: { organizationId, mandantId, status: { in: ["IMPORTED", "INCOMPLETE", "READY"] } },
      select: { id: true },
      orderBy: { id: "asc" },
    });
    for (const d of dossiers) await syncCompleteness(tx, organizationId, d.id, now);
    return OK;
  });
}
