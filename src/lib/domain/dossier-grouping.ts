// Regroupement des créances : un dossier par débiteur et par mandant (spec sprint 2A, §2).
// Fonctions pures, sans accès base : elles reçoivent des clés déjà normalisées (normalize.ts).
import type { DebtorType } from "./types";
import { isClosed, type DossierStatus } from "./dossier-status";

export type DebtorScope = "B2B" | "B2C" | "MIXED";
export type ConventionLite = {
  id: string; validFrom: Date; validTo: Date | null; debtorScope: DebtorScope; oneDossierPerClaim: boolean;
};

/** Conventions valides à la date (bornes incluses, validTo null = sans fin) et compatibles avec le type de débiteur. */
export function applicableConventions(conventions: ConventionLite[], at: Date, debtorType: DebtorType): ConventionLite[] {
  const t = at.getTime();
  return conventions.filter((c) => {
    if (c.validFrom.getTime() > t) return false;
    if (c.validTo !== null && c.validTo.getTime() < t) return false;
    return c.debtorScope === "MIXED" || (c.debtorScope === "B2B" ? debtorType === "COMPANY" : debtorType === "CONSUMER");
  });
}

export type DebtorKeys = {
  type: DebtorType; nameKey: string; clientRefKey: string | null; siren: string | null;
  emailKeys: string[]; phoneKeys: string[]; addressKey: string | null;
};
export type DebtorMatchRule = "CLIENT_REF" | "SIREN" | "CONSUMER_CONTACT";

export type DebtorMatch = { debtorId: string; rule: DebtorMatchRule; clientRefDiffers: boolean };

/**
 * Candidats correspondant au débiteur : toujours des propositions à confirmer. Le nom seul ne
 * suffit jamais (entreprise comprise). Un code client saisi qui ne correspond à personne n'arrête
 * pas la recherche : les règles suivantes (SIREN, nom + contact, même type seulement) s'appliquent,
 * avec `clientRefDiffers` pour signaler que le débiteur proposé n'a pas ce code.
 */
export function matchDebtor(probe: DebtorKeys, candidates: (DebtorKeys & { id: string })[]): DebtorMatch[] {
  const clientRefDiffers = probe.clientRefKey !== null;
  const out = (rule: DebtorMatchRule, keep: (c: DebtorKeys) => boolean, differs = clientRefDiffers) =>
    candidates.filter(keep).map((c) => ({ debtorId: c.id, rule, clientRefDiffers: differs }));

  if (probe.clientRefKey) {
    const ref = probe.clientRefKey;
    const byRef = out("CLIENT_REF", (c) => c.clientRefKey === ref, false);
    if (byRef.length > 0) return byRef;
  }
  if (probe.type === "COMPANY" && probe.siren) {
    const siren = probe.siren;
    return out("SIREN", (c) => c.type === "COMPANY" && c.siren === siren);
  }
  if (probe.type === "CONSUMER") {
    return out("CONSUMER_CONTACT", (c) =>
      c.type === "CONSUMER" && c.nameKey === probe.nameKey &&
      (c.emailKeys.some((e) => probe.emailKeys.includes(e)) ||
        c.phoneKeys.some((p) => probe.phoneKeys.includes(p)) ||
        (probe.addressKey !== null && c.addressKey === probe.addressKey)));
  }
  return [];
}

export type DossierLite = { id: string; status: DossierStatus; conventionId: string; openedAt: Date };
export type AttachmentAlert = "INSOLVENCY_DECLARE" | "JUDICIAL_SEPARATE" | "RENEGOTIATE" | "DISPUTE_OPEN";
export type AttachmentDecision =
  | { kind: "REJECT"; reason: "NO_CONVENTION" }
  | { kind: "ATTACH"; dossierId: string; alerts: AttachmentAlert[] }
  // Dossiers du plus récent au plus ancien ; `alerts` : alertes de procédure, quel que soit le dossier choisi.
  | { kind: "CHOOSE_DOSSIER"; dossiers: { id: string; status: DossierStatus }[]; alerts: AttachmentAlert[] }
  | { kind: "NEW"; conventionIds: string[]; alerts: AttachmentAlert[] }; // >1 id = le gestionnaire choisit

export const ALERT_LABELS: Record<AttachmentAlert, string> = {
  INSOLVENCY_DECLARE: "Débiteur en procédure collective : cette créance doit aussi être déclarée.",
  JUDICIAL_SEPARATE: "Un dossier de ce débiteur est au judiciaire : nouveau dossier séparé.",
  RENEGOTIATE: "Promesse ou échéancier en cours : à renégocier avec le débiteur.",
  DISPUTE_OPEN: "Litige en cours sur ce dossier.",
};

/** Alertes d'un rattachement à un dossier de ce statut. */
export function alertsForStatus(status: DossierStatus): AttachmentAlert[] {
  if (status === "PROMISED" || status === "PAYMENT_PLAN") return ["RENEGOTIATE"];
  if (status === "DISPUTED") return ["DISPUTE_OPEN"];
  return [];
}

export const mergeAlerts = (lists: AttachmentAlert[][]): AttachmentAlert[] => [...new Set(lists.flat())];

/** Alertes de procédure : valent pour toute nouvelle créance du débiteur, rattachée ou non (§2). */
export function procedureAlertsFor(dossiers: { status: DossierStatus }[]): AttachmentAlert[] {
  const open = dossiers.filter((d) => !isClosed(d.status));
  const alerts: AttachmentAlert[] = [];
  if (open.some((d) => d.status === "INSOLVENCY")) alerts.push("INSOLVENCY_DECLARE");
  if (open.some((d) => d.status === "TO_JUDICIAL")) alerts.push("JUDICIAL_SEPARATE");
  return alerts;
}

export function decideAttachment(dossiers: DossierLite[], applicable: ConventionLite[]): AttachmentDecision {
  if (applicable.length === 0) return { kind: "REJECT", reason: "NO_CONVENTION" };

  const open = dossiers.filter((d) => !isClosed(d.status));
  const procedureAlerts = procedureAlertsFor(open);

  const byId = new Map(applicable.map((c) => [c.id, c]));
  const attachable = open
    .filter((d) => d.status !== "TO_JUDICIAL" && d.status !== "INSOLVENCY")
    .filter((d) => {
      const c = byId.get(d.conventionId);
      return c !== undefined && !c.oneDossierPerClaim;
    })
    .sort((a, b) => b.openedAt.getTime() - a.openedAt.getTime());

  if (attachable.length === 1) {
    return { kind: "ATTACH", dossierId: attachable[0].id, alerts: mergeAlerts([alertsForStatus(attachable[0].status), procedureAlerts]) };
  }
  if (attachable.length > 1)
    return { kind: "CHOOSE_DOSSIER", dossiers: attachable.map((d) => ({ id: d.id, status: d.status })), alerts: procedureAlerts };
  return { kind: "NEW", conventionIds: applicable.map((c) => c.id), alerts: procedureAlerts };
}

export type InvoiceDecisionInput = {
  invoiceKey: string; decision: AttachmentDecision; chosenConventionId?: string; chosenDossierId?: string;
};
export type EntryTarget =
  | { kind: "EXISTING"; dossierId: string; invoiceKeys: string[]; alerts: AttachmentAlert[] }
  | { kind: "NEW"; conventionId: string; invoiceKeys: string[]; alerts: AttachmentAlert[] };
export type EntryPlan = {
  targets: EntryTarget[];
  pending: { invoiceKey: string; need: "CONVENTION" | "DOSSIER"; options: string[] }[];
  rejected: { invoiceKey: string; reason: "NO_CONVENTION" | "INVALID_CHOICE" }[];
};

/** Regroupe les décisions facture par facture en dossiers cibles (créés ou complétés). */
export function planEntry(invoices: InvoiceDecisionInput[], conventions: ConventionLite[]): EntryPlan {
  const plan: EntryPlan = { targets: [], pending: [], rejected: [] };
  const oneDossierPerClaim = new Map(conventions.map((c) => [c.id, c.oneDossierPerClaim]));
  // Cible partagée par clé ; les cibles « une par facture » n'y sont jamais enregistrées.
  const shared = new Map<string, EntryTarget>();

  const place = (key: string | null, make: () => EntryTarget, invoiceKey: string, alerts: AttachmentAlert[]) => {
    let target = key === null ? undefined : shared.get(key);
    if (!target) {
      target = make();
      plan.targets.push(target);
      if (key !== null) shared.set(key, target);
    }
    target.invoiceKeys.push(invoiceKey);
    target.alerts = mergeAlerts([target.alerts, alerts]);
  };

  for (const inv of invoices) {
    const dec = inv.decision;
    switch (dec.kind) {
      case "REJECT":
        plan.rejected.push({ invoiceKey: inv.invoiceKey, reason: dec.reason });
        break;
      case "ATTACH":
        place(`E:${dec.dossierId}`, () => ({ kind: "EXISTING", dossierId: dec.dossierId, invoiceKeys: [], alerts: [] }), inv.invoiceKey, dec.alerts);
        break;
      case "CHOOSE_DOSSIER": {
        const chosen = dec.dossiers.find((d) => d.id === inv.chosenDossierId);
        if (inv.chosenDossierId === undefined) {
          plan.pending.push({ invoiceKey: inv.invoiceKey, need: "DOSSIER", options: dec.dossiers.map((d) => d.id) });
        } else if (chosen === undefined) {
          plan.rejected.push({ invoiceKey: inv.invoiceKey, reason: "INVALID_CHOICE" });
        } else {
          const id = chosen.id;
          const alerts = mergeAlerts([alertsForStatus(chosen.status), dec.alerts]);
          place(`E:${id}`, () => ({ kind: "EXISTING", dossierId: id, invoiceKeys: [], alerts: [] }), inv.invoiceKey, alerts);
        }
        break;
      }
      case "NEW": {
        let conventionId: string;
        if (dec.conventionIds.length === 1 && inv.chosenConventionId === undefined) {
          conventionId = dec.conventionIds[0];
        } else if (inv.chosenConventionId === undefined) {
          plan.pending.push({ invoiceKey: inv.invoiceKey, need: "CONVENTION", options: dec.conventionIds });
          break;
        } else if (!dec.conventionIds.includes(inv.chosenConventionId)) {
          plan.rejected.push({ invoiceKey: inv.invoiceKey, reason: "INVALID_CHOICE" });
          break;
        } else {
          conventionId = inv.chosenConventionId;
        }
        const key = oneDossierPerClaim.get(conventionId) ? null : `N:${conventionId}`;
        place(key, () => ({ kind: "NEW", conventionId, invoiceKeys: [], alerts: [] }), inv.invoiceKey, dec.alerts);
        break;
      }
    }
  }
  return plan;
}
