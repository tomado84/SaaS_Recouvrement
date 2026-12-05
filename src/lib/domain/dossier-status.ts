export type DossierStatus =
  | "IMPORTED" | "INCOMPLETE" | "READY" | "AMICABLE" | "FORMAL_NOTICE" | "TO_JUDICIAL"
  | "DISPUTED" | "PROMISED" | "PAYMENT_PLAN" | "INSOLVENCY" | "ON_HOLD"
  | "CLOSED_PAID" | "CLOSED_PARTIAL" | "CLOSED_UNRECOVERABLE" | "CLOSED_WITHDRAWN" | "CLOSED_PRESCRIBED";

export const STATUS_LABELS: Record<DossierStatus, string> = {
  IMPORTED: "Importé", INCOMPLETE: "Incomplet", READY: "Prêt", AMICABLE: "Amiable",
  FORMAL_NOTICE: "Mise en demeure", TO_JUDICIAL: "À transmettre au judiciaire",
  DISPUTED: "Litige", PROMISED: "Promesse", PAYMENT_PLAN: "Échéancier", INSOLVENCY: "Procédure collective",
  ON_HOLD: "Suspendu (mandant)", CLOSED_PAID: "Soldé", CLOSED_PARTIAL: "Clos partiel",
  CLOSED_UNRECOVERABLE: "Irrécouvrable", CLOSED_WITHDRAWN: "Retiré", CLOSED_PRESCRIBED: "Prescrit",
};

const CLOSED: DossierStatus[] = ["CLOSED_PAID", "CLOSED_PARTIAL", "CLOSED_UNRECOVERABLE", "CLOSED_WITHDRAWN", "CLOSED_PRESCRIBED"];
const SUSPENDED: DossierStatus[] = ["DISPUTED", "PROMISED", "PAYMENT_PLAN", "INSOLVENCY", "ON_HOLD"];
const ACTIVE: DossierStatus[] = ["AMICABLE", "FORMAL_NOTICE", ...SUSPENDED];

const TRANSITIONS: Record<DossierStatus, DossierStatus[]> = {
  IMPORTED: ["READY", "INCOMPLETE", "CLOSED_WITHDRAWN"],
  INCOMPLETE: ["READY", "CLOSED_WITHDRAWN"],
  READY: ["AMICABLE", "INCOMPLETE", "ON_HOLD", "CLOSED_WITHDRAWN"],
  AMICABLE: ["FORMAL_NOTICE", ...SUSPENDED, ...CLOSED],
  FORMAL_NOTICE: ["TO_JUDICIAL", ...SUSPENDED, ...CLOSED],
  TO_JUDICIAL: ["CLOSED_PAID", "CLOSED_PARTIAL", "CLOSED_UNRECOVERABLE", "CLOSED_WITHDRAWN"],
  DISPUTED: ["AMICABLE", "FORMAL_NOTICE", ...CLOSED],
  PROMISED: ["AMICABLE", "FORMAL_NOTICE", "PAYMENT_PLAN", ...CLOSED],
  PAYMENT_PLAN: ["AMICABLE", "FORMAL_NOTICE", ...CLOSED],
  INSOLVENCY: ["CLOSED_PAID", "CLOSED_PARTIAL", "CLOSED_UNRECOVERABLE", "CLOSED_WITHDRAWN"],
  ON_HOLD: ["READY", "AMICABLE", "CLOSED_WITHDRAWN"],
  CLOSED_PAID: [], CLOSED_PARTIAL: [], CLOSED_UNRECOVERABLE: [], CLOSED_WITHDRAWN: [], CLOSED_PRESCRIBED: [],
};

/** Transitions engageantes : validation par un MANAGER ou plus. */
export const APPROVAL_REQUIRED: DossierStatus[] = ["FORMAL_NOTICE", "TO_JUDICIAL", "CLOSED_UNRECOVERABLE"];

/** Statuts d'avant relance : un dossier déjà engagé (passé en Amiable) n'y revient jamais. */
const PRE_ENGAGEMENT: DossierStatus[] = ["IMPORTED", "INCOMPLETE", "READY"];

/** `engaged` : le dossier a déjà été en relance (engagedAt posé) ; il ne peut plus redevenir Prêt ni Incomplet. */
export function canTransition(from: DossierStatus, to: DossierStatus, engaged = false): boolean {
  return allowedTransitions(from, engaged).includes(to);
}
export function allowedTransitions(from: DossierStatus, engaged = false): DossierStatus[] {
  return engaged ? TRANSITIONS[from].filter((t) => !PRE_ENGAGEMENT.includes(t)) : TRANSITIONS[from];
}
export const isClosed = (s: DossierStatus) => CLOSED.includes(s);
export const isSuspended = (s: DossierStatus) => SUSPENDED.includes(s);
export const isActive = (s: DossierStatus) => ACTIVE.includes(s);
