import "server-only";
import { createHash } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { normalizeEmail } from "@/lib/domain/auth-rules";
import {
  debtorBaseOf,
  validateEntryInvoices,
  type DebtorBase,
  type DebtorEntry,
  type DossierEntryInput,
} from "@/lib/domain/dossier-entry-schema";
import {
  applicableConventions,
  decideAttachment,
  matchDebtor,
  planEntry,
  type AttachmentAlert,
  type ConventionLite,
  type DebtorKeys,
  type DebtorMatchRule,
  type EntryPlan,
  type InvoiceDecisionInput,
} from "@/lib/domain/dossier-grouping";
import { editPolicy, isEngaged } from "@/lib/domain/completeness";
import { isClosed, type DossierStatus } from "@/lib/domain/dossier-status";
import {
  addressKey,
  normalizeName,
  normalizePhone,
  normalizeRefKey,
  normalizeSiren,
  parseAmountCents,
  parseDateOnly,
} from "@/lib/domain/normalize";
import { db } from "../db";
import { ForbiddenError } from "../tenant";
import { nextDossierReference } from "./reference";
import { syncCompleteness } from "./sync";

/**
 * Point d'écriture UNIQUE des saisies de dossier (saisie manuelle, plus tard import) : aperçu, puis
 * enregistrement dans une transaction sous verrou par mandant. Sous le verrou, l'aperçu est
 * entièrement recalculé ; s'il diffère de ce que le gestionnaire a confirmé (empreinte), rien n'est
 * écrit. L'audit (`audit()`) reste dans la couche action.
 */

type Tx = Prisma.TransactionClient;

export type EntryActor = { organizationId: string; userId: string };
/**
 * `clientRefDiffers` : un code client a été saisi et ce débiteur ne l'a pas (`clientRef` : le sien).
 * À la confirmation, le code saisi complète un débiteur qui n'en a pas ; sinon l'existant est gardé.
 */
export type DebtorProposal = {
  debtorId: string; rule: DebtorMatchRule; name: string; clientRef: string | null; clientRefDiffers: boolean;
  dossiers: { id: string; reference: string; status: DossierStatus }[];
};
export type EntryPreview = {
  debtorProposals: DebtorProposal[];
  debtorErrors: string[];                      // bloquant : code client / SIREN pris, type / SIREN verrouillés
  invoiceErrors: { index: number; messages: string[] }[];
  plan: EntryPlan;
  references: Record<string, string>;
  fingerprint: string;
};
export type EntryResult =
  | { status: "OK"; dossiers: { dossierId: string; reference: string; created: boolean; invoiceRefs: string[]; alerts: AttachmentAlert[] }[] }
  // `debtor` : coordonnées actuelles du débiteur retenu quand elles ont changé depuis leur chargement.
  | { status: "CHANGED"; preview: EntryPreview; debtor?: DebtorBase }
  | { status: "INVALID"; preview: EntryPreview };

// ───────────── Débiteur ─────────────

type DebtorFields = {
  type: "COMPANY" | "CONSUMER"; name: string; siren: string | null; clientRef: string | null; clientRefKey: string | null;
  emails: string[]; phones: string[];
  addressLine1: string | null; addressLine2: string | null; postalCode: string | null; city: string | null; country: string;
};

const trimOrNull = (s: string | null | undefined): string | null => {
  const t = (s ?? "").trim();
  return t === "" ? null : t;
};
const uniq = (xs: string[]) => [...new Set(xs)];

/** Champs du débiteur tels qu'ils seront enregistrés. */
export function debtorFields(d: Omit<DebtorEntry, "existingDebtorId">): DebtorFields {
  const clientRef = trimOrNull(d.clientRef);
  const siren = d.type === "COMPANY" ? trimOrNull(d.siren) : null;
  return {
    type: d.type,
    name: d.name.trim(),
    siren: siren === null ? null : normalizeSiren(siren),
    clientRef,
    clientRefKey: clientRef === null ? null : normalizeRefKey(clientRef),
    emails: uniq(d.emails.map(normalizeEmail).filter((e) => e !== "")),
    phones: uniq(d.phones.map((p) => p.trim()).filter((p) => p !== "")),
    addressLine1: trimOrNull(d.address.addressLine1),
    addressLine2: trimOrNull(d.address.addressLine2),
    postalCode: trimOrNull(d.address.postalCode),
    city: trimOrNull(d.address.city),
    country: (trimOrNull(d.address.country) ?? "FR").toUpperCase(),
  };
}

/** Débiteur enregistré → saisie, pour le normaliser comme une saisie (debtorFields). */
function baseToEntry(b: DebtorBase): Omit<DebtorEntry, "existingDebtorId"> {
  return {
    type: b.type, name: b.name, siren: b.siren ?? "", clientRef: b.clientRef ?? "", emails: b.emails, phones: b.phones,
    address: { addressLine1: b.addressLine1, addressLine2: b.addressLine2, postalCode: b.postalCode, city: b.city, country: b.country },
  };
}

export function snapshot(d: DebtorFields): DebtorFields {
  return {
    type: d.type, name: d.name, siren: d.siren, clientRef: d.clientRef, clientRefKey: d.clientRefKey,
    emails: d.emails, phones: d.phones, addressLine1: d.addressLine1, addressLine2: d.addressLine2,
    postalCode: d.postalCode, city: d.city, country: d.country,
  };
}

function keysOf(d: DebtorFields): DebtorKeys {
  return {
    type: d.type,
    nameKey: normalizeName(d.name),
    clientRefKey: d.clientRefKey,
    siren: d.siren,
    emailKeys: d.emails.map(normalizeEmail),
    phoneKeys: d.phones.map(normalizePhone).filter((p) => p !== ""),
    addressKey: addressKey(d),
  };
}

// ───────────── Empreinte ─────────────

export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/**
 * Empreinte de ce que le gestionnaire confirme : débiteur retenu, plan, et aussi les débiteurs
 * proposés (sans quoi un débiteur créé entre l'aperçu et l'enregistrement passerait inaperçu).
 */
function fingerprintOf(debtorId: string | null, proposals: DebtorProposal[], debtorErrors: string[], plan: EntryPlan): string {
  const json = stableStringify({
    debtorId, proposals: proposals.map((p) => ({ debtorId: p.debtorId, rule: p.rule, clientRefDiffers: p.clientRefDiffers })), debtorErrors, plan,
  });
  return createHash("sha256").update(json).digest("hex");
}

// ───────────── Aperçu ─────────────

type DossierRow = { id: string; reference: string; status: DossierStatus; conventionId: string; openedAt: Date; engagedAt: Date | null };
type PreviewContext = { preview: EntryPreview; existing: (DebtorFields & { id: string }) | null; dossiers: DossierRow[] };

export const DOSSIER_SELECT = { id: true, reference: true, status: true, conventionId: true, openedAt: true, engagedAt: true } as const;
export const DOSSIER_ORDER = [{ openedAt: "desc" as const }, { id: "asc" as const }];

async function computePreview(client: Tx, organizationId: string, input: DossierEntryInput, now: Date): Promise<PreviewContext> {
  const { mandantId } = input;
  const mandant = await client.mandant.findFirst({ where: { id: mandantId, organizationId }, select: { id: true } });
  if (!mandant) throw new ForbiddenError("Mandant introuvable dans cette agence.");

  const fields = debtorFields(input.debtor);
  let existing: PreviewContext["existing"] = null;
  const debtorProposals: DebtorProposal[] = [];

  // Les relations sont chargées par requêtes séquentielles (pas d'`include`) : sur un client de
  // transaction, Prisma lancerait sinon des requêtes en parallèle sur la même connexion.
  if (input.debtor.existingDebtorId !== undefined) {
    existing = await client.debtor.findFirst({ where: { id: input.debtor.existingDebtorId, organizationId, mandantId } });
    if (!existing) throw new ForbiddenError("Débiteur introuvable chez ce mandant.");
  } else {
    // Règle 1 (code client) : tous types confondus, comme l'unicité en base. Règles suivantes (aussi
    // en repli d'un code client inconnu) : même type seulement, filtré par matchDebtor.
    const probe = keysOf(fields);
    const candidates = await client.debtor.findMany({
      where: { organizationId, mandantId, ...(probe.clientRefKey === null && { type: fields.type }) },
      orderBy: { id: "asc" },
    });
    const byId = new Map(candidates.map((c) => [c.id, c]));
    const matches = matchDebtor(probe, candidates.map((c) => ({ id: c.id, ...keysOf(c) })));
    const matchedDossiers = matches.length === 0 ? [] : await client.dossier.findMany({
      where: { organizationId, mandantId, debtorId: { in: matches.map((m) => m.debtorId) } },
      select: { ...DOSSIER_SELECT, debtorId: true },
      orderBy: DOSSIER_ORDER,
    });
    for (const m of matches) {
      debtorProposals.push({
        debtorId: m.debtorId, rule: m.rule, name: byId.get(m.debtorId)!.name,
        clientRef: byId.get(m.debtorId)!.clientRef, clientRefDiffers: m.clientRefDiffers,
        dossiers: matchedDossiers.filter((d) => d.debtorId === m.debtorId).map((d) => ({ id: d.id, reference: d.reference, status: d.status })),
      });
    }
  }

  const dossiers: DossierRow[] = existing
    ? await client.dossier.findMany({ where: { organizationId, mandantId, debtorId: existing.id }, select: DOSSIER_SELECT, orderBy: DOSSIER_ORDER })
    : [];

  const declined = input.declinedDebtorIds ?? [];
  const debtorErrors = await checkDebtor(client, organizationId, mandantId, fields, existing, dossiers, declined);
  // Débiteur retenu qui a déjà un code client : la saisie ne le remplace ni ne l'efface (le brouillon
  // garde l'existant après « Oui » ; un autre code reste modifiable depuis la page Débiteur).
  if (existing?.clientRefKey != null && fields.clientRefKey !== existing.clientRefKey && debtorErrors.length === 0)
    debtorErrors.push(
      `Ce débiteur a déjà le code client ${existing.clientRef} : la saisie ne peut pas le remplacer. Remettez ce code, ou modifiez-le depuis la fiche du débiteur.`,
    );
  // Débiteur proposé ni confirmé (existingDebtorId) ni refusé : bloquant, sinon doublon silencieux.
  const unanswered = debtorProposals.filter((p) => !declined.includes(p.debtorId));
  if (unanswered.length > 0 && debtorErrors.length === 0)
    debtorErrors.push(
      `Un débiteur déjà connu chez ce mandant correspond (${unanswered.map((p) => p.name).join(", ")}) : répondez « Oui, c’est lui » ou « Non » avant de créer le dossier.`,
    );

  // Erreurs de saisie, puis factures déjà confiées à ce mandant (quel que soit le statut du dossier).
  const errors = new Map<number, string[]>();
  for (const e of validateEntryInvoices(input, now)) errors.set(e.index, [...e.messages]);
  const keys = input.invoices.map((inv) => normalizeRefKey(inv.invoiceRef));
  const known = await client.claim.findMany({
    where: { organizationId, mandantId, invoiceKey: { in: keys.filter((k): k is string => k !== null) } },
    select: { invoiceKey: true, dossierId: true },
  });
  const knownDossiers = known.length === 0 ? [] : await client.dossier.findMany({
    where: { organizationId, id: { in: known.map((c) => c.dossierId) } },
    select: { id: true, reference: true },
  });
  const refOf = new Map(knownDossiers.map((d) => [d.id, d.reference]));
  const knownRef = new Map(known.map((c) => [c.invoiceKey, refOf.get(c.dossierId)!]));
  keys.forEach((key, index) => {
    const ref = key === null ? undefined : knownRef.get(key);
    if (ref !== undefined) errors.set(index, [...(errors.get(index) ?? []), `Facture déjà confiée (dossier ${ref})`]);
  });
  const invoiceErrors = [...errors.entries()].sort(([a], [b]) => a - b).map(([index, messages]) => ({ index, messages }));

  let plan: EntryPlan = { targets: [], pending: [], rejected: [] };
  if (invoiceErrors.length === 0) {
    const conventions: ConventionLite[] = await client.convention.findMany({
      where: { organizationId, mandantId },
      select: { id: true, validFrom: true, validTo: true, debtorScope: true, oneDossierPerClaim: true },
      orderBy: { id: "asc" },
    });
    const lite = dossiers.map((d) => ({ id: d.id, status: d.status, conventionId: d.conventionId, openedAt: d.openedAt }));
    const decisions: InvoiceDecisionInput[] = input.invoices.map((inv, i) => ({
      invoiceKey: keys[i]!, // validé : numéro non vide
      decision: decideAttachment(lite, applicableConventions(conventions, parseDateOnly(inv.entrustedAt)!, fields.type)),
      chosenConventionId: inv.chosenConventionId,
      chosenDossierId: inv.chosenDossierId,
    }));
    plan = planEntry(decisions, conventions);
  }

  const references: Record<string, string> = {};
  for (const d of dossiers) references[d.id] = d.reference;
  for (const p of debtorProposals) for (const d of p.dossiers) references[d.id] = d.reference;

  const fingerprint = fingerprintOf(existing?.id ?? null, debtorProposals, debtorErrors, plan);
  return { preview: { debtorProposals, debtorErrors, invoiceErrors, plan, references, fingerprint }, existing, dossiers };
}

/**
 * Erreurs bloquantes sur le débiteur : code client ou SIREN déjà porté par un autre débiteur du
 * mandant (unicité en base), type ou SIREN modifiés alors qu'un dossier ouvert est en relance (§9).
 * « Confirmez-le » n'est suggéré que si ce débiteur est effectivement proposé (saisie sans débiteur
 * retenu, proposition non refusée) ; `declined` : propositions refusées.
 */
export async function checkDebtor(
  client: Tx,
  organizationId: string,
  mandantId: string,
  fields: DebtorFields,
  existing: PreviewContext["existing"],
  dossiers: DossierRow[],
  declined: string[] = [],
): Promise<string[]> {
  const errors: string[] = [];
  const unique = [
    ...(fields.clientRefKey !== null ? [{ clientRefKey: fields.clientRefKey }] : []),
    ...(fields.siren !== null ? [{ siren: fields.siren }] : []),
  ];
  if (unique.length > 0) {
    const others = await client.debtor.findMany({
      where: { organizationId, mandantId, OR: unique, ...(existing && { id: { not: existing.id } }) },
      select: { id: true, name: true, clientRef: true, clientRefKey: true, siren: true },
      orderBy: { id: "asc" },
    });
    // Mêmes règles que matchDebtor : le code client prime ; le SIREN propose quand le code client
    // ne trouve personne (absent ou inconnu).
    const proposed = (id: string) => existing === null && !declined.includes(id);
    const byRef = others.find((o) => fields.clientRefKey !== null && o.clientRefKey === fields.clientRefKey);
    if (byRef)
      errors.push(proposed(byRef.id)
        ? `Ce code client appartient déjà au débiteur ${byRef.name} : confirmez-le ou corrigez le code.`
        : `Ce code client appartient déjà au débiteur ${byRef.name} : corrigez le code client.`);
    const bySiren = others.find((o) => fields.siren !== null && o.siren === fields.siren);
    if (bySiren) {
      if (proposed(bySiren.id) && byRef === undefined)
        errors.push(`Ce SIREN appartient déjà au débiteur ${bySiren.name} : confirmez-le ou corrigez le SIREN.`);
      else if (bySiren.clientRef !== null)
        errors.push(`Ce SIREN appartient déjà au débiteur ${bySiren.name} : corrigez le SIREN ou retrouvez ce débiteur par son code client (${bySiren.clientRef}).`);
      else errors.push(`Ce SIREN appartient déjà au débiteur ${bySiren.name} : corrigez le SIREN.`);
    }
  }
  if (existing) {
    const engaged = dossiers.find((d) => editPolicy(d.status, isEngaged(d)) === "LIMITED");
    if (engaged && existing.type !== fields.type)
      errors.push(`Le type du débiteur ne peut plus être modifié : le dossier ${engaged.reference} est en relance.`);
    if (engaged && existing.siren !== fields.siren)
      errors.push(`Le SIREN du débiteur ne peut plus être modifié : le dossier ${engaged.reference} est en relance.`);
  }
  return errors;
}

export async function previewDossierEntry(organizationId: string, input: DossierEntryInput, now: Date = new Date()): Promise<EntryPreview> {
  return (await computePreview(db, organizationId, input, now)).preview;
}

// ───────────── Enregistrement ─────────────

/** Verrou transactionnel par mandant : les saisies d'un même mandant s'exécutent l'une après l'autre. */
export async function lockMandant(tx: Tx, organizationId: string, mandantId: string): Promise<void> {
  const key = `${organizationId}:${mandantId}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
}

export function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
}

export async function commitDossierEntry(
  actor: EntryActor,
  input: DossierEntryInput,
  expectedFingerprint: string,
  now: Date = new Date(),
): Promise<EntryResult> {
  const { organizationId, userId } = actor;
  try {
    return await db.$transaction(
      async (tx) => {
        await lockMandant(tx, organizationId, input.mandantId);
        const { preview, existing, dossiers } = await computePreview(tx, organizationId, input, now);
        // Débiteur retenu modifié (par un collègue) depuis son chargement : on ne l'écrase pas.
        const current = existing ? debtorBaseOf(existing) : null;
        const baseStale = current !== null &&
          (input.debtorBase === undefined || stableStringify(debtorBaseOf(input.debtorBase)) !== stableStringify(current));
        if (baseStale) return { status: "CHANGED", preview, debtor: current };
        if (preview.fingerprint !== expectedFingerprint) return { status: "CHANGED", preview };
        const { plan } = preview;
        if (preview.debtorErrors.length > 0 || preview.invoiceErrors.length > 0 || plan.pending.length > 0 || plan.rejected.length > 0) return { status: "INVALID", preview };

        const userEvent = (dossierId: string, type: string, payload: Prisma.InputJsonValue) =>
          tx.dossierEvent.create({ data: { organizationId, dossierId, type, actorType: "USER", actorId: userId, payload } });
        const touched = new Set<string>();

        // Débiteur : création, ou mise à jour journalisée sur chacun de ses dossiers ouverts.
        const fields = debtorFields(input.debtor);
        let debtorId: string;
        if (existing) {
          debtorId = existing.id;
          // Seuls les champs que le gestionnaire a modifiés par rapport à l'instantané chargé.
          const base = snapshot(debtorFields(baseToEntry(input.debtorBase!)));
          const wanted = snapshot(fields);
          const changed = Object.fromEntries(
            (Object.keys(wanted) as (keyof DebtorFields)[])
              .filter((k) => stableStringify(wanted[k]) !== stableStringify(base[k]))
              .map((k) => [k, wanted[k]]),
          ) as Partial<DebtorFields>;
          const before = snapshot(existing);
          const after = { ...before, ...changed };
          if (stableStringify(before) !== stableStringify(after)) {
            await tx.debtor.update({ where: { id: debtorId }, data: changed });
            for (const d of dossiers.filter((x) => !isClosed(x.status))) {
              await userEvent(d.id, "DEBTOR_UPDATED", { before, after });
              touched.add(d.id);
            }
          }
        } else {
          debtorId = (await tx.debtor.create({ data: { organizationId, mandantId: input.mandantId, ...fields }, select: { id: true } })).id;
        }

        const invoiceByKey = new Map(input.invoices.map((inv) => [normalizeRefKey(inv.invoiceRef)!, inv]));
        const result: Extract<EntryResult, { status: "OK" }>["dossiers"] = [];

        for (const target of plan.targets) {
          let dossierId: string;
          let reference: string;
          if (target.kind === "NEW") {
            reference = await nextDossierReference(tx, organizationId, now);
            dossierId = (await tx.dossier.create({
              data: {
                organizationId, mandantId: input.mandantId, conventionId: target.conventionId, debtorId,
                reference, status: "IMPORTED", openedAt: now,
              },
              select: { id: true },
            })).id;
            await userEvent(dossierId, "DOSSIER_CREATED", { reference });
          } else {
            dossierId = target.dossierId;
            reference = preview.references[dossierId];
          }

          const invoiceRefs: string[] = [];
          for (const key of target.invoiceKeys) {
            const inv = invoiceByKey.get(key)!;
            const invoiceRef = inv.invoiceRef.trim();
            const claim = await tx.claim.create({
              data: {
                organizationId, dossierId, mandantId: input.mandantId, invoiceRef, invoiceKey: key,
                label: inv.label.trim(),
                originDate: parseDateOnly(inv.originDate)!,
                entrustedAt: parseDateOnly(inv.entrustedAt)!,
                hasEnforceableTitle: inv.hasEnforceableTitle,
              },
              select: { id: true },
            });
            await tx.claimLine.createMany({
              data: inv.lines.map((l) => {
                const amount = parseAmountCents(l.amount);
                if (!amount.ok) throw new Error("Montant non validé"); // exclu par validateEntryInvoices
                return { claimId: claim.id, component: l.component, amount: amount.cents };
              }),
            });
            await userEvent(dossierId, "CLAIM_ADDED", { invoiceRef, reason: target.kind === "NEW" ? "NEW" : "ATTACHED" });
            invoiceRefs.push(invoiceRef);
          }
          for (const code of target.alerts) await userEvent(dossierId, "ALERT", { code });

          touched.add(dossierId);
          result.push({ dossierId, reference, created: target.kind === "NEW", invoiceRefs, alerts: target.alerts });
        }

        for (const dossierId of touched) await syncCompleteness(tx, organizationId, dossierId, now);
        return { status: "OK", dossiers: result };
      },
      { maxWait: 10_000, timeout: 20_000 },
    );
  } catch (err) {
    // Dernier filet : contraintes d'unicité (code client, SIREN, facture par mandant).
    if (isUniqueViolation(err)) return { status: "INVALID", preview: await previewDossierEntry(organizationId, input, now) };
    throw err;
  }
}
