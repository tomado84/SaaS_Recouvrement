// Libellés français partagés par la saisie et la fiche dossier. Pur (ni db, ni server-only, ni
// « use client ») : importable par les composants serveur et client, et testable.
import type { AttachmentAlert } from "@/lib/domain/dossier-grouping";
import { STATUS_LABELS, type DossierStatus } from "@/lib/domain/dossier-status";
import { formatEUR } from "@/lib/domain/money";

export const ALERT_LABELS: Record<AttachmentAlert, string> = {
  INSOLVENCY_DECLARE: "Débiteur en procédure collective : cette créance doit aussi être déclarée.",
  JUDICIAL_SEPARATE: "Un dossier de ce débiteur est au judiciaire : nouveau dossier séparé.",
  RENEGOTIATE: "Promesse ou échéancier en cours : à renégocier avec le débiteur.",
  DISPUTE_OPEN: "Litige en cours sur ce dossier.",
};

export const alertLabel = (code: unknown): string =>
  typeof code === "string" && code in ALERT_LABELS ? ALERT_LABELS[code as AttachmentAlert] : `Alerte ${String(code)}`;

const ACTOR_LABELS: Record<string, string> = { USER: "Utilisateur", SYSTEM: "Système", DEBTOR: "Débiteur", MANDANT: "Mandant" };

/** Auteur d'un événement : le nom de l'utilisateur quand il est connu, sinon un libellé neutre. */
export const actorLabel = (actorType: string, userName?: string): string =>
  actorType === "USER" && userName ? userName : (ACTOR_LABELS[actorType] ?? actorType);

/** Raisons système des changements de statut ; une raison saisie à la main est affichée telle quelle. */
const STATUS_REASON_LABELS: Record<string, string> = { COMPLETENESS: "contrôle de complétude" };

type Payload = Record<string, unknown>;
type ClaimSnap = { invoiceRef?: string; label?: string; originDate?: string; entrustedAt?: string; hasEnforceableTitle?: boolean; lines?: { amount: number }[] };

const CLAIM_FIELDS: [keyof ClaimSnap, string][] = [
  ["invoiceRef", "numéro de facture"], ["label", "libellé"], ["originDate", "date d'exigibilité"],
  ["entrustedAt", "date de prise en charge"], ["hasEnforceableTitle", "titre exécutoire"], ["lines", "montants"],
];
const DEBTOR_FIELDS: [string, string][] = [
  ["type", "type"], ["name", "nom"], ["siren", "SIREN"], ["clientRef", "code client"], ["emails", "emails"],
  ["phones", "téléphones"], ["addressLine1", "adresse"], ["addressLine2", "adresse"], ["postalCode", "adresse"],
  ["city", "adresse"], ["country", "adresse"],
];

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const asObject = (v: unknown): Payload => (v !== null && typeof v === "object" ? (v as Payload) : {});
const total = (s: ClaimSnap) => (s.lines ?? []).reduce((sum, l) => sum + (typeof l.amount === "number" ? l.amount : 0), 0);

function changedFields(before: Payload, after: Payload, fields: [string, string][]): string[] {
  return [...new Set(fields.filter(([k]) => !same(before[k], after[k])).map(([, label]) => label))];
}

/** Libellé français d'un événement du journal (repli sur le code brut pour un type inconnu). */
export function eventLabel(type: string, payload: unknown): string {
  const p = asObject(payload);
  switch (type) {
    case "DOSSIER_CREATED":
      return "Dossier créé";
    case "CLAIM_ADDED":
      return `Créance ajoutée : facture ${String(p.invoiceRef ?? "")}${p.reason === "ATTACHED" ? " (rattachée à ce dossier)" : ""}`;
    case "CLAIM_UPDATED": {
      const before = asObject(p.before) as ClaimSnap;
      const after = asObject(p.after) as ClaimSnap;
      const fields = changedFields(before as Payload, after as Payload, CLAIM_FIELDS as [string, string][]);
      const amounts = total(before) !== total(after) ? ` · ${formatEUR(total(before))} → ${formatEUR(total(after))}` : "";
      return `Créance modifiée : facture ${after.invoiceRef ?? before.invoiceRef ?? ""}${fields.length > 0 ? ` (${fields.join(", ")})` : ""}${amounts}`;
    }
    case "CLAIM_DELETED": {
      const before = asObject(p.before) as ClaimSnap;
      return `Créance supprimée : facture ${before.invoiceRef ?? ""} (${formatEUR(total(before))})`;
    }
    case "DEBTOR_UPDATED": {
      const fields = changedFields(asObject(p.before), asObject(p.after), DEBTOR_FIELDS);
      return `Coordonnées du débiteur modifiées${fields.length > 0 ? ` (${fields.join(", ")})` : ""}`;
    }
    case "ALERT":
      return `Alerte : ${alertLabel(p.code)}`;
    case "STATUS_CHANGED": {
      const status = (s: unknown) => STATUS_LABELS[s as DossierStatus] ?? String(s);
      return `Statut : ${status(p.from)} → ${status(p.to)}${typeof p.reason === "string" && p.reason !== "" ? ` (${STATUS_REASON_LABELS[p.reason] ?? p.reason})` : ""}`;
    }
    case "NOTE":
      return String(p.note ?? "");
    default:
      return `${type}${typeof p.message === "string" ? ` — ${p.message}` : ""}`;
  }
}
