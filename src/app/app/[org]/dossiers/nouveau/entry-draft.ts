// Brouillon de saisie d'un dossier, partagé par les modes assistant et formulaire. Pur (pas de
// « use client », ni db ni server-only) : importable par la page serveur (cookie) et testable.
import { z } from "zod";
import { checkComponent, FIXED_INDEMNITY_CENTS } from "@/lib/domain/claims";
import type { EntryPlan } from "@/lib/domain/dossier-grouping";
import {
  COUNTRY_MESSAGE,
  debtorBaseOf,
  DossierEntrySchema,
  isCountryCode,
  type ClaimEntry,
  type DebtorBase,
  type DebtorEntry,
  type DossierEntryInput,
} from "@/lib/domain/dossier-entry-schema";
import { normalizeRefKey, normalizeSiren, parseAmountCents, parseDateOnly } from "@/lib/domain/normalize";
import type { ClaimComponent, DebtorType } from "@/lib/domain/types";

export type EntryMode = "assistant" | "formulaire";
export const ENTRY_MODE_COOKIE = "mandato-saisie-mode";
export const parseEntryMode = (value: string | undefined): EntryMode => (value === "formulaire" ? "formulaire" : "assistant");

/** Mandant proposé à la saisie, avec ses conventions (dates déjà au format jj/mm/aaaa). */
export type ConventionOption = {
  id: string; reference: string; validFrom: string; validTo: string | null;
  debtorScope: "B2B" | "B2C" | "MIXED"; oneDossierPerClaim: boolean;
};
export type MandantOption = { id: string; name: string; conventions: ConventionOption[] };

export const SCOPE_LABELS: Record<ConventionOption["debtorScope"], string> = {
  B2B: "professionnels", B2C: "consommateurs", MIXED: "professionnels et consommateurs",
};
export const conventionLabel = (c: ConventionOption) =>
  `${c.reference} (${c.validTo === null ? `depuis le ${c.validFrom}` : `du ${c.validFrom} au ${c.validTo}`})`;

// Champs en chaînes, tels que saisis. Emails et téléphones : plusieurs valeurs séparées par des virgules.
// `base` : le débiteur retenu tel qu'il a été chargé, envoyé avec la saisie (debtorBase).
// `typed` : la saisie d'avant « Oui, c'est lui », restaurée si le débiteur retenu est ensuite écarté.
export type DebtorDraft = {
  existingDebtorId?: string;
  base?: DebtorBase;
  typed?: DebtorFieldsDraft;
  type: DebtorType;
  name: string; siren: string; clientRef: string;
  emails: string; phones: string;
  addressLine1: string; addressLine2: string; postalCode: string; city: string; country: string;
};
export type DebtorFieldsDraft = Omit<DebtorDraft, "existingDebtorId" | "base" | "typed">;
export type LineDraft = { key: string; component: ClaimComponent; amount: string };
export type InvoiceDraft = {
  key: string;
  invoiceRef: string; label: string;
  originDate: string; entrustedAt: string; // AAAA-MM-JJ (champ date)
  hasEnforceableTitle: boolean;
  fixedIndemnity: boolean;                 // case « Indemnité forfaitaire 40 € » (entreprise)
  lines: LineDraft[];
  chosenConventionId?: string;
  chosenDossierId?: string;
};
/** `declinedDebtorIds` : débiteurs proposés auxquels le gestionnaire a répondu « Non ». */
export type EntryDraft = { mandantId: string; debtor: DebtorDraft; invoices: InvoiceDraft[]; declinedDebtorIds: string[] };

/** Composantes proposées dans les lignes (l'indemnité 40 € passe par sa case). */
export const LINE_COMPONENTS: ClaimComponent[] = ["PRINCIPAL", "INTEREST", "PENALTY", "RECOVERY_FEE", "OTHER"];
export const COMPONENT_LABELS: Record<ClaimComponent, string> = {
  PRINCIPAL: "Principal", INTEREST: "Intérêts", PENALTY: "Pénalités de retard",
  FIXED_INDEMNITY: "Indemnité forfaitaire 40 €", RECOVERY_FEE: "Frais (titre exécutoire)", OTHER: "Autre",
};

/** Composantes autorisées pour ce débiteur et ce titre (les interdites ne sont pas proposées). */
export function allowedLineComponents(debtorType: DebtorType, hasEnforceableTitle: boolean): ClaimComponent[] {
  return LINE_COMPONENTS.filter((c) => checkComponent(c, { debtorType, hasEnforceableTitle }).ok);
}

let seq = 0;
const newKey = (prefix: string) => `${prefix}${++seq}`;

const emptyLine = (component: ClaimComponent = "PRINCIPAL"): LineDraft => ({ key: newKey("l"), component, amount: "" });
const emptyInvoice = (today: string): InvoiceDraft => ({
  key: newKey("f"), invoiceRef: "", label: "", originDate: "", entrustedAt: today,
  hasEnforceableTitle: false, fixedIndemnity: false, lines: [emptyLine()],
});

export function emptyDraft(today: string): EntryDraft {
  return {
    mandantId: "",
    debtor: {
      type: "COMPANY", name: "", siren: "", clientRef: "", emails: "", phones: "",
      addressLine1: "", addressLine2: "", postalCode: "", city: "", country: "FR",
    },
    invoices: [emptyInvoice(today)],
    declinedDebtorIds: [],
  };
}

// ───────────── Modifications ─────────────

type DebtorPatch = Partial<Omit<DebtorDraft, "existingDebtorId" | "base">>;
type InvoicePatch = Partial<Omit<InvoiceDraft, "key" | "lines">>;
export type EntryAction =
  | { type: "setMandant"; mandantId: string }
  | { type: "setDebtor"; patch: DebtorPatch }
  | { type: "useExistingDebtor"; debtorId: string; base: DebtorBase }
  | { type: "rebaseDebtor"; base: DebtorBase }
  | { type: "clearExistingDebtor" }
  | { type: "declineDebtor"; debtorId: string }
  | { type: "setInvoice"; index: number; patch: InvoicePatch }
  | { type: "addInvoice"; today: string }
  | { type: "removeInvoice"; index: number }
  | { type: "setLine"; index: number; line: number; patch: Partial<Omit<LineDraft, "key">> }
  | { type: "addLine"; index: number }
  | { type: "removeLine"; index: number; line: number };

/** Champs du débiteur, sans débiteur retenu. */
function fieldsOf(d: DebtorDraft): DebtorFieldsDraft {
  const fields = { ...d };
  delete fields.existingDebtorId;
  delete fields.base;
  delete fields.typed;
  return fields;
}

/**
 * Brouillon après « Oui, c'est lui » : coordonnées du débiteur connu. Le code client saisi complète
 * un débiteur qui n'en a pas (enregistré comme une modification) ; s'il en a déjà un, il est gardé
 * (la proposition l'annonce, et le serveur applique la même règle).
 */
function retainedFields(typed: DebtorFieldsDraft, base: DebtorBase): DebtorFieldsDraft {
  const known = debtorToDraft(base);
  const typedRef = typed.clientRef.trim();
  return { ...known, clientRef: known.clientRef.trim() === "" && typedRef !== "" ? typedRef : known.clientRef };
}

/**
 * Débiteur retenu écarté (« Non » ou retour) : la saisie d'avant « Oui » revient, sauf pour les
 * champs que le gestionnaire a corrigés depuis.
 */
function releaseDebtor(d: DebtorDraft): DebtorDraft {
  const current = fieldsOf(d);
  if (d.typed === undefined || d.base === undefined) return current;
  const atYes = retainedFields(d.typed, d.base);
  const out: Record<string, unknown> = { ...current };
  for (const k of Object.keys(current) as (keyof DebtorFieldsDraft)[]) if (current[k] === atYes[k]) out[k] = d.typed[k];
  return out as DebtorFieldsDraft;
}

const clearChoices = (inv: InvoiceDraft): InvoiceDraft => ({ ...inv, chosenConventionId: undefined, chosenDossierId: undefined });
const mapAt = <T,>(xs: T[], i: number, f: (x: T) => T) => xs.map((x, j) => (j === i ? f(x) : x));

export function entryReducer(draft: EntryDraft, action: EntryAction): EntryDraft {
  switch (action.type) {
    case "setMandant":
      // Le débiteur retenu, les refus et les choix appartiennent au mandant précédent.
      return {
        ...draft, mandantId: action.mandantId, declinedDebtorIds: [],
        debtor: fieldsOf(draft.debtor),
        invoices: draft.invoices.map(clearChoices),
      };
    case "setDebtor": {
      const typeChanged = action.patch.type !== undefined && action.patch.type !== draft.debtor.type;
      return {
        ...draft,
        debtor: { ...draft.debtor, ...action.patch },
        invoices: typeChanged ? draft.invoices.map(clearChoices) : draft.invoices,
      };
    }
    case "useExistingDebtor": {
      const base = debtorBaseOf(action.base);
      // Saisie d'origine conservée si un débiteur était déjà retenu (changement de proposition).
      const typed = draft.debtor.typed ?? fieldsOf(draft.debtor);
      return {
        ...draft,
        debtor: { ...retainedFields(typed, base), existingDebtorId: action.debtorId, base, typed },
        invoices: draft.invoices.map(clearChoices),
      };
    }
    case "rebaseDebtor": {
      // Coordonnées modifiées par ailleurs : un champ que le gestionnaire n'a pas touché prend la
      // valeur à jour, un champ qu'il a modifié garde sa saisie.
      const { existingDebtorId, base: old } = draft.debtor;
      if (existingDebtorId === undefined || old === undefined) return draft;
      const base = debtorBaseOf(action.base);
      const before = debtorToDraft(old);
      const fresh = debtorToDraft(base);
      const merged = { ...fresh };
      for (const k of Object.keys(fresh) as (keyof typeof fresh)[]) {
        if (draft.debtor[k] !== before[k]) (merged as Record<string, unknown>)[k] = draft.debtor[k];
      }
      return { ...draft, debtor: { ...merged, existingDebtorId, base, typed: draft.debtor.typed } };
    }
    case "clearExistingDebtor":
      return { ...draft, debtor: releaseDebtor(draft.debtor), invoices: draft.invoices.map(clearChoices) };
    case "declineDebtor": {
      const declinedDebtorIds = draft.declinedDebtorIds.includes(action.debtorId)
        ? draft.declinedDebtorIds : [...draft.declinedDebtorIds, action.debtorId];
      const wasRetained = draft.debtor.existingDebtorId === action.debtorId;
      return wasRetained
        ? { ...draft, declinedDebtorIds, debtor: releaseDebtor(draft.debtor), invoices: draft.invoices.map(clearChoices) }
        : { ...draft, declinedDebtorIds };
    }
    case "setInvoice":
      return {
        ...draft,
        invoices: mapAt(draft.invoices, action.index, (inv) => {
          const next = { ...inv, ...action.patch };
          // Une autre date de prise en charge peut changer les conventions et dossiers possibles.
          return action.patch.entrustedAt !== undefined && action.patch.entrustedAt !== inv.entrustedAt
            ? clearChoices(next) : next;
        }),
      };
    case "addInvoice":
      return { ...draft, invoices: [...draft.invoices, emptyInvoice(action.today)] };
    case "removeInvoice":
      return draft.invoices.length <= 1 ? draft : { ...draft, invoices: draft.invoices.filter((_, j) => j !== action.index) };
    case "setLine":
      return {
        ...draft,
        invoices: mapAt(draft.invoices, action.index, (inv) => ({
          ...inv, lines: mapAt(inv.lines, action.line, (l) => ({ ...l, ...action.patch })),
        })),
      };
    case "addLine":
      return {
        ...draft,
        invoices: mapAt(draft.invoices, action.index, (inv) => {
          const allowed = allowedLineComponents(draft.debtor.type, inv.hasEnforceableTitle);
          const used = new Set(inv.lines.map((l) => l.component));
          return { ...inv, lines: [...inv.lines, emptyLine(allowed.find((c) => !used.has(c)) ?? "OTHER")] };
        }),
      };
    case "removeLine":
      return {
        ...draft,
        invoices: mapAt(draft.invoices, action.index, (inv) =>
          inv.lines.length <= 1 ? inv : { ...inv, lines: inv.lines.filter((_, j) => j !== action.line) }),
      };
  }
}

// ───────────── Conversion en saisie ─────────────

const splitList = (s: string) => s.split(/[,;\n]+/).map((x) => x.trim()).filter((x) => x !== "");
const orNull = (s: string) => (s.trim() === "" ? null : s.trim());
const centsToInput = (cents: number) => `${Math.floor(cents / 100)},${String(cents % 100).padStart(2, "0")}`;
const EmailSchema = z.email();

function mandantErrors(draft: EntryDraft, errors: Record<string, string>) {
  if (draft.mandantId === "") errors["mandantId"] = "Choisissez le mandant.";
}

function debtorErrors(draft: EntryDraft, errors: Record<string, string>) {
  const d = draft.debtor;
  if (d.name.trim() === "") errors["debtor.name"] = "Le nom ou la raison sociale est obligatoire.";
  else if (d.name.trim().length > 200) errors["debtor.name"] = "200 caractères au maximum.";
  if (d.type === "COMPANY" && d.siren.trim() !== "" && !/^\d{9}$/.test(normalizeSiren(d.siren)))
    errors["debtor.siren"] = "Le SIREN comporte 9 chiffres.";
  const badEmail = splitList(d.emails).find((e) => !EmailSchema.safeParse(e).success);
  if (badEmail !== undefined) errors["debtor.emails"] = `Email invalide : ${badEmail}`;
  if (d.country.trim() !== "" && !isCountryCode(d.country)) errors["debtor.address.country"] = COUNTRY_MESSAGE;
}

function invoicesErrors(draft: EntryDraft, errors: Record<string, string>) {
  draft.invoices.forEach((inv, i) => {
    const p = `invoices.${i}`;
    if (normalizeRefKey(inv.invoiceRef) === null) errors[`${p}.invoiceRef`] = "Le numéro de facture est obligatoire.";
    if (parseDateOnly(inv.originDate) === null) errors[`${p}.originDate`] = "Date d'exigibilité obligatoire.";
    if (parseDateOnly(inv.entrustedAt) === null) errors[`${p}.entrustedAt`] = "Date de prise en charge obligatoire.";
    inv.lines.forEach((l, j) => {
      const amount = parseAmountCents(l.amount);
      if (!amount.ok) errors[`${p}.lines.${j}.amount`] = amount.reason;
      const allowed = checkComponent(l.component, { debtorType: draft.debtor.type, hasEnforceableTitle: inv.hasEnforceableTitle });
      if (!allowed.ok) errors[`${p}.lines.${j}.component`] = allowed.reason;
    });
  });
}

function buildDebtor(d: DebtorDraft): DossierEntryInput["debtor"] {
  return {
    ...(d.existingDebtorId !== undefined && { existingDebtorId: d.existingDebtorId }),
    type: d.type,
    name: d.name.trim(),
    ...(d.type === "COMPANY" && { siren: normalizeSiren(d.siren) }),
    clientRef: d.clientRef.trim(),
    emails: splitList(d.emails),
    phones: splitList(d.phones),
    address: {
      addressLine1: orNull(d.addressLine1), addressLine2: orNull(d.addressLine2),
      postalCode: orNull(d.postalCode), city: orNull(d.city), country: d.country.trim() || "FR",
    },
  };
}

/** Facture du brouillon → créance saisie (les lignes gardent leur ordre ; l'indemnité cochée vient en dernier). */
export function invoiceToClaimEntry(inv: InvoiceDraft, debtorType: DebtorType): ClaimEntry {
  return {
    invoiceRef: inv.invoiceRef,
    label: inv.label,
    originDate: inv.originDate,
    entrustedAt: inv.entrustedAt,
    hasEnforceableTitle: inv.hasEnforceableTitle,
    lines: [
      ...inv.lines.map((l) => ({ component: l.component, amount: l.amount.trim() })),
      ...(debtorType === "COMPANY" && inv.fixedIndemnity
        ? [{ component: "FIXED_INDEMNITY" as const, amount: centsToInput(FIXED_INDEMNITY_CENTS) }] : []),
    ],
    ...(inv.chosenConventionId !== undefined && { chosenConventionId: inv.chosenConventionId }),
    ...(inv.chosenDossierId !== undefined && { chosenDossierId: inv.chosenDossierId }),
  };
}

function buildInvoices(draft: EntryDraft): DossierEntryInput["invoices"] {
  return draft.invoices.map((inv) => invoiceToClaimEntry(inv, draft.debtor.type));
}

function buildInput(draft: EntryDraft): DossierEntryInput {
  return {
    mandantId: draft.mandantId, debtor: buildDebtor(draft.debtor), invoices: buildInvoices(draft),
    ...(draft.debtor.existingDebtorId !== undefined && draft.debtor.base !== undefined && { debtorBase: draft.debtor.base }),
    ...(draft.declinedDebtorIds.length > 0 && { declinedDebtorIds: draft.declinedDebtorIds }),
  };
}

/** Débiteur du brouillon → coordonnées envoyées à la modification d'un débiteur existant. */
export function debtorDraftToEntry(d: DebtorDraft): Omit<DebtorEntry, "existingDebtorId"> {
  const entry = buildDebtor({ ...d, existingDebtorId: undefined, base: undefined });
  delete entry.existingDebtorId;
  return entry;
}

// ───────────── Reprise de données enregistrées ─────────────

/** Débiteur enregistré → champs du brouillon (emails et téléphones séparés par des virgules). */
export function debtorToDraft(d: DebtorBase): Omit<DebtorDraft, "existingDebtorId" | "base"> {
  return {
    type: d.type, name: d.name, siren: d.siren ?? "", clientRef: d.clientRef ?? "",
    emails: d.emails.join(", "), phones: d.phones.join(", "),
    addressLine1: d.addressLine1 ?? "", addressLine2: d.addressLine2 ?? "",
    postalCode: d.postalCode ?? "", city: d.city ?? "", country: d.country,
  };
}

export type StoredClaim = {
  invoiceRef: string; label: string;
  originDate: string; entrustedAt: string; // AAAA-MM-JJ
  hasEnforceableTitle: boolean;
  lines: { component: ClaimComponent; amount: number }[]; // dans l'ordre des identifiants de ligne
};

/**
 * Créance enregistrée → facture du brouillon. `keepLines` (dossier en relance) garde chaque ligne,
 * indemnité comprise, dans l'ordre reçu : le serveur rapproche les lignes par position. Sinon
 * l'indemnité de 40 € d'une entreprise repasse par sa case, comme à la saisie.
 */
export function claimToInvoiceDraft(c: StoredClaim, debtorType: DebtorType, keepLines: boolean): InvoiceDraft {
  const asBox = (l: { component: ClaimComponent; amount: number }) =>
    !keepLines && debtorType === "COMPANY" && l.component === "FIXED_INDEMNITY" && l.amount === FIXED_INDEMNITY_CENTS;
  const lines = c.lines.filter((l) => !asBox(l));
  return {
    key: newKey("f"),
    invoiceRef: c.invoiceRef, label: c.label, originDate: c.originDate, entrustedAt: c.entrustedAt,
    hasEnforceableTitle: c.hasEnforceableTitle,
    fixedIndemnity: c.lines.some(asBox),
    lines: lines.length > 0
      ? lines.map((l) => ({ key: newKey("l"), component: l.component, amount: centsToInput(l.amount) }))
      : [emptyLine()],
  };
}

/** Brouillon d'une seule facture (ajout ou modification depuis la fiche), pour réutiliser le bloc facture. */
export function singleInvoiceDraft(debtorType: DebtorType, invoice: InvoiceDraft): EntryDraft {
  const empty = emptyDraft(invoice.entrustedAt);
  return { mandantId: "", debtor: { ...empty.debtor, type: debtorType }, invoices: [invoice], declinedDebtorIds: [] };
}

/** Facture vierge (ajout d'une créance depuis la fiche). */
export const blankInvoice = (today: string): InvoiceDraft => emptyInvoice(today);

export type WizardStep = 1 | 2 | 3 | 4;

/** Erreurs du seul bloc de l'étape (mêmes clés et messages que `draftToInput`) ; l'étape 4 n'en a pas en propre. */
export function stepErrors(draft: EntryDraft, step: WizardStep): Record<string, string> {
  const errors: Record<string, string> = {};
  if (step === 1) mandantErrors(draft, errors);
  else if (step === 2) debtorErrors(draft, errors);
  else if (step === 3) invoicesErrors(draft, errors);
  return errors;
}

/**
 * Brouillon → saisie envoyée au serveur. Les erreurs sont indexées par chemin de champ
 * (`debtor.name`, `invoices.0.lines.1.amount`…) pour s'afficher sous chaque champ. Le serveur
 * revalide tout (schéma, dates futures, doublons, conventions).
 */
export function draftToInput(draft: EntryDraft): { ok: true; input: DossierEntryInput } | { ok: false; fieldErrors: Record<string, string> } {
  const errors: Record<string, string> = {};
  mandantErrors(draft, errors);
  debtorErrors(draft, errors);
  invoicesErrors(draft, errors);
  if (Object.keys(errors).length > 0) return { ok: false, fieldErrors: errors };

  const input = buildInput(draft);
  const parsed = DossierEntrySchema.safeParse(input);
  if (!parsed.success) {
    // Filet : ne devrait pas arriver après les contrôles ci-dessus.
    for (const issue of parsed.error.issues) errors[issue.path.join(".")] ??= "Valeur invalide.";
    return { ok: false, fieldErrors: errors };
  }
  return { ok: true, input: parsed.data };
}

/**
 * Empreinte du contenu du brouillon (sans les clés React) : une vérification n'est périmée que si
 * ce contenu a changé, quel que soit l'objet qui le porte (état React, retour de `apply`…).
 */
export function draftKey(draft: EntryDraft): string {
  return JSON.stringify(buildInput(draft));
}

/**
 * Propositions et erreurs du débiteur à afficher : celles du mandant courant seulement (une
 * réponse arrivée après un changement de mandant est ignorée), sans les débiteurs refusés.
 */
export function visibleDebtorInfo<P extends { debtorId: string }>(
  info: { mandantId: string; proposals: P[]; errors: string[] } | null,
  draft: EntryDraft,
): { proposals: P[]; errors: string[] } | null {
  if (info === null || info.mandantId !== draft.mandantId) return null;
  return { proposals: info.proposals.filter((p) => !draft.declinedDebtorIds.includes(p.debtorId)), errors: info.errors };
}

/**
 * Propositions affichées qui attendent « Oui, c'est lui » / « Non » : tant qu'il en reste, on ne
 * quitte pas l'étape Débiteur et « Créer le dossier » reste bloqué (le serveur refuse aussi).
 */
export function unansweredProposals<P extends { debtorId: string }>(
  visible: { proposals: P[] } | null,
  draft: EntryDraft,
): P[] {
  if (visible === null || draft.debtor.existingDebtorId !== undefined) return [];
  return visible.proposals.filter((p) => !draft.declinedDebtorIds.includes(p.debtorId));
}

/**
 * Saisie servant à chercher le débiteur à la sortie d'un champ, avant que tout soit rempli : la
 * saisie complète si elle est valide, sinon le débiteur seul avec une facture fictive (dont le
 * plan est ignoré). `null` tant qu'il n'y a ni mandant ni critère de recherche (code client,
 * SIREN, ou nom + contact pour un particulier).
 */
export function draftToProbe(draft: EntryDraft, today: string): DossierEntryInput | null {
  const full = draftToInput(draft);
  if (full.ok) return full.input;
  const d = draft.debtor;
  if (draft.mandantId === "") return null;
  const siren = normalizeSiren(d.siren);
  const hasCriterion =
    d.clientRef.trim() !== "" ||
    (d.type === "COMPANY" && /^\d{9}$/.test(siren)) ||
    (d.type === "CONSUMER" && d.name.trim() !== "" && (splitList(d.emails).length > 0 || splitList(d.phones).length > 0 || d.addressLine1.trim() !== ""));
  if (!hasCriterion) return null;

  const debtor = buildDebtor(d);
  if (d.type === "COMPANY" && !/^\d{9}$/.test(siren)) debtor.siren = "";
  debtor.emails = debtor.emails.filter((e) => EmailSchema.safeParse(e).success);
  if (debtor.name === "") debtor.name = "-"; // le code client suffit à la recherche
  const probe = {
    mandantId: draft.mandantId,
    debtor,
    ...(draft.declinedDebtorIds.length > 0 && { declinedDebtorIds: draft.declinedDebtorIds }),
    ...(d.existingDebtorId !== undefined && d.base !== undefined && { debtorBase: d.base }),
    invoices: [{ invoiceRef: "", label: "", originDate: today, entrustedAt: today, hasEnforceableTitle: false, lines: [{ component: "PRINCIPAL" as const, amount: "0" }] }],
  };
  const parsed = DossierEntrySchema.safeParse(probe);
  return parsed.success ? parsed.data : null;
}

/** Intitulé du bouton d'enregistrement : « Ajouter au dossier » quand aucun dossier n'est créé. */
export function commitLabel(plan: Pick<EntryPlan, "targets">): string {
  const created = plan.targets.filter((t) => t.kind === "NEW").length;
  const attached = plan.targets.length - created;
  if (attached > 0 && created === 0) return attached > 1 ? "Ajouter aux dossiers" : "Ajouter au dossier";
  if (attached > 0) return "Enregistrer";
  return created > 1 ? "Créer les dossiers" : "Créer le dossier";
}
