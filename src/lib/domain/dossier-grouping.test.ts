import { describe, it, expect } from "vitest";
import {
  applicableConventions, matchDebtor, decideAttachment, alertsForStatus, planEntry,
  type ConventionLite, type DebtorKeys, type DossierLite, type InvoiceDecisionInput,
} from "./dossier-grouping";
import type { DossierStatus } from "./dossier-status";

const d = (s: string) => new Date(`${s}T00:00:00Z`);
const conv = (id: string, over: Partial<ConventionLite> = {}): ConventionLite => ({
  id, validFrom: d("2025-01-01"), validTo: null, debtorScope: "MIXED", oneDossierPerClaim: false, ...over,
});
const dos = (id: string, status: DossierStatus, conventionId = "c1", openedAt = "2025-02-01"): DossierLite => ({
  id, status, conventionId, openedAt: d(openedAt),
});
const keys = (over: Partial<DebtorKeys> = {}): DebtorKeys => ({
  type: "COMPANY", nameKey: "ACME", clientRefKey: null, siren: null, emailKeys: [], phoneKeys: [], addressKey: null, ...over,
});

describe("applicableConventions", () => {
  it("bornes de validité incluses, validTo null = sans fin", () => {
    const c = [conv("a", { validFrom: d("2025-03-01"), validTo: d("2025-03-31") }), conv("b")];
    expect(applicableConventions(c, d("2025-03-01"), "COMPANY").map((x) => x.id)).toEqual(["a", "b"]);
    expect(applicableConventions(c, d("2025-03-31"), "COMPANY").map((x) => x.id)).toEqual(["a", "b"]);
    expect(applicableConventions(c, d("2025-04-01"), "COMPANY").map((x) => x.id)).toEqual(["b"]);
    expect(applicableConventions(c, d("2024-12-31"), "COMPANY")).toEqual([]);
  });
  it("B2B refusée pour un particulier, B2C pour une entreprise, MIXED les deux", () => {
    const c = [conv("b2b", { debtorScope: "B2B" }), conv("b2c", { debtorScope: "B2C" }), conv("mix")];
    expect(applicableConventions(c, d("2025-06-01"), "CONSUMER").map((x) => x.id)).toEqual(["b2c", "mix"]);
    expect(applicableConventions(c, d("2025-06-01"), "COMPANY").map((x) => x.id)).toEqual(["b2b", "mix"]);
  });
});

describe("matchDebtor", () => {
  const cand = (id: string, over: Partial<DebtorKeys> = {}) => ({ id, ...keys(over) });
  it("code client : uniquement les candidats de même code", () => {
    const r = matchDebtor(keys({ clientRefKey: "K1" }), [cand("a", { clientRefKey: "K1" }), cand("b", { clientRefKey: "K2" }), cand("c")]);
    expect(r).toEqual([{ debtorId: "a", rule: "CLIENT_REF", clientRefDiffers: false }]);
  });
  it("code client prioritaire sur le SIREN", () => {
    const r = matchDebtor(keys({ clientRefKey: "K1", siren: "123456789" }), [cand("a", { clientRefKey: "K1" }), cand("b", { siren: "123456789" })]);
    expect(r).toEqual([{ debtorId: "a", rule: "CLIENT_REF", clientRefDiffers: false }]);
  });
  it("code client inconnu : repli sur le SIREN, signalé comme code client différent", () => {
    const r = matchDebtor(keys({ clientRefKey: "K9", siren: "123456789" }), [
      cand("a", { siren: "123456789" }),
      cand("b", { clientRefKey: "K2", siren: "987654321" }),
    ]);
    expect(r).toEqual([{ debtorId: "a", rule: "SIREN", clientRefDiffers: true }]);
  });
  it("code client inconnu, particulier : repli sur nom + contact commun, même type seulement", () => {
    const probe = keys({ type: "CONSUMER", nameKey: "DUPONT JEAN", clientRefKey: "C-2", emailKeys: ["jean@x.fr"] });
    const r = matchDebtor(probe, [
      cand("a", { type: "CONSUMER", nameKey: "DUPONT JEAN", clientRefKey: "C-1", emailKeys: ["jean@x.fr"] }),
      cand("b", { type: "COMPANY", nameKey: "DUPONT JEAN", emailKeys: ["jean@x.fr"] }),
    ]);
    expect(r).toEqual([{ debtorId: "a", rule: "CONSUMER_CONTACT", clientRefDiffers: true }]);
  });
  it("entreprise : même SIREN", () => {
    const r = matchDebtor(keys({ siren: "123456789" }), [cand("a", { siren: "123456789" }), cand("b", { siren: "987654321" })]);
    expect(r).toEqual([{ debtorId: "a", rule: "SIREN", clientRefDiffers: false }]);
  });
  it("nom seul ne suffit jamais, entreprise comprise", () => {
    expect(matchDebtor(keys(), [cand("a")])).toEqual([]);
    expect(matchDebtor(keys({ type: "CONSUMER" }), [cand("a", { type: "CONSUMER" })])).toEqual([]);
  });
  it("particulier homonyme avec email commun", () => {
    const probe = keys({ type: "CONSUMER", nameKey: "DUPONT JEAN", emailKeys: ["a@x.fr"] });
    const r = matchDebtor(probe, [
      cand("a", { type: "CONSUMER", nameKey: "DUPONT JEAN", emailKeys: ["z@x.fr", "a@x.fr"] }),
      cand("b", { type: "CONSUMER", nameKey: "DUPONT JEAN", emailKeys: ["autre@x.fr"] }),
      cand("c", { type: "CONSUMER", nameKey: "MARTIN", emailKeys: ["a@x.fr"] }),
    ]);
    expect(r).toEqual([{ debtorId: "a", rule: "CONSUMER_CONTACT", clientRefDiffers: false }]);
  });
  it("particulier : téléphone ou adresse commun suffit", () => {
    const probe = keys({ type: "CONSUMER", nameKey: "N", phoneKeys: ["0601"], addressKey: "ADR" });
    const r = matchDebtor(probe, [
      cand("p", { type: "CONSUMER", nameKey: "N", phoneKeys: ["0601"] }),
      cand("q", { type: "CONSUMER", nameKey: "N", addressKey: "ADR" }),
    ]);
    expect(r.map((x) => x.debtorId)).toEqual(["p", "q"]);
  });
});

describe("alertsForStatus", () => {
  it("promesse/échéancier → RENEGOTIATE, litige → DISPUTE_OPEN, autres vide", () => {
    expect(alertsForStatus("PROMISED")).toEqual(["RENEGOTIATE"]);
    expect(alertsForStatus("PAYMENT_PLAN")).toEqual(["RENEGOTIATE"]);
    expect(alertsForStatus("DISPUTED")).toEqual(["DISPUTE_OPEN"]);
    expect(alertsForStatus("AMICABLE")).toEqual([]);
  });
});

describe("decideAttachment (tableau de regroupement)", () => {
  const app = [conv("c1")];
  it("aucune convention applicable → rejet", () => {
    expect(decideAttachment([], [])).toEqual({ kind: "REJECT", reason: "NO_CONVENTION" });
  });
  it("aucun dossier → nouveau dossier", () => {
    expect(decideAttachment([], app)).toEqual({ kind: "NEW", conventionIds: ["c1"], alerts: [] });
  });
  it("dossier clôturé → nouveau dossier", () => {
    for (const s of ["CLOSED_PAID", "CLOSED_PARTIAL", "CLOSED_UNRECOVERABLE", "CLOSED_WITHDRAWN", "CLOSED_PRESCRIBED"] as const) {
      expect(decideAttachment([dos("x", s)], app)).toEqual({ kind: "NEW", conventionIds: ["c1"], alerts: [] });
    }
  });
  it("ouvert mais convention différente → nouveau dossier", () => {
    expect(decideAttachment([dos("x", "AMICABLE", "c9")], app)).toEqual({ kind: "NEW", conventionIds: ["c1"], alerts: [] });
  });
  it("TO_JUDICIAL → nouveau + JUDICIAL_SEPARATE", () => {
    expect(decideAttachment([dos("x", "TO_JUDICIAL")], app)).toEqual({ kind: "NEW", conventionIds: ["c1"], alerts: ["JUDICIAL_SEPARATE"] });
  });
  it("INSOLVENCY → nouveau + INSOLVENCY_DECLARE", () => {
    expect(decideAttachment([dos("x", "INSOLVENCY")], app)).toEqual({ kind: "NEW", conventionIds: ["c1"], alerts: ["INSOLVENCY_DECLARE"] });
  });
  it("PROMISED et PAYMENT_PLAN → rattachement + RENEGOTIATE", () => {
    expect(decideAttachment([dos("x", "PROMISED")], app)).toEqual({ kind: "ATTACH", dossierId: "x", alerts: ["RENEGOTIATE"] });
    expect(decideAttachment([dos("x", "PAYMENT_PLAN")], app)).toEqual({ kind: "ATTACH", dossierId: "x", alerts: ["RENEGOTIATE"] });
  });
  it("DISPUTED → rattachement + DISPUTE_OPEN", () => {
    expect(decideAttachment([dos("x", "DISPUTED")], app)).toEqual({ kind: "ATTACH", dossierId: "x", alerts: ["DISPUTE_OPEN"] });
  });
  it("statuts simples → rattachement sans alerte", () => {
    for (const s of ["IMPORTED", "INCOMPLETE", "READY", "AMICABLE", "FORMAL_NOTICE", "ON_HOLD"] as const) {
      expect(decideAttachment([dos("x", s)], app)).toEqual({ kind: "ATTACH", dossierId: "x", alerts: [] });
    }
  });
  it("convention « un dossier par facture » → nouveau dossier", () => {
    expect(decideAttachment([dos("x", "AMICABLE")], [conv("c1", { oneDossierPerClaim: true })]))
      .toEqual({ kind: "NEW", conventionIds: ["c1"], alerts: [] });
  });
  it("deux ouverts → CHOOSE_DOSSIER du plus récent au plus ancien", () => {
    const r = decideAttachment([dos("old", "AMICABLE", "c1", "2025-01-01"), dos("new", "READY", "c1", "2025-05-01")], app);
    expect(r).toEqual({
      kind: "CHOOSE_DOSSIER", dossiers: [{ id: "new", status: "READY" }, { id: "old", status: "AMICABLE" }], alerts: [],
    });
  });
  it("rattachement à côté d'un dossier en procédure collective → INSOLVENCY_DECLARE en plus", () => {
    const r = decideAttachment([dos("x", "PROMISED"), dos("i", "INSOLVENCY")], app);
    expect(r).toEqual({ kind: "ATTACH", dossierId: "x", alerts: ["RENEGOTIATE", "INSOLVENCY_DECLARE"] });
  });
  it("CHOOSE_DOSSIER porte les alertes de procédure (collective, judiciaire)", () => {
    const r = decideAttachment([dos("a", "AMICABLE", "c1", "2025-01-01"), dos("b", "AMICABLE", "c1", "2025-05-01"), dos("j", "TO_JUDICIAL")], app);
    expect(r).toMatchObject({ kind: "CHOOSE_DOSSIER", alerts: ["JUDICIAL_SEPARATE"] });
  });
  it("plusieurs conventions applicables sans dossier → NEW à choisir", () => {
    expect(decideAttachment([], [conv("c1"), conv("c2")])).toEqual({ kind: "NEW", conventionIds: ["c1", "c2"], alerts: [] });
  });
  it("alertes d'un NEW sans doublon", () => {
    const r = decideAttachment([dos("a", "INSOLVENCY"), dos("b", "INSOLVENCY"), dos("c", "TO_JUDICIAL")], app);
    expect(r).toEqual({ kind: "NEW", conventionIds: ["c1"], alerts: ["INSOLVENCY_DECLARE", "JUDICIAL_SEPARATE"] });
  });
});

describe("planEntry", () => {
  const newDec = (ids: string[]): InvoiceDecisionInput["decision"] => ({ kind: "NEW", conventionIds: ids, alerts: [] });
  const inv = (invoiceKey: string, decision: InvoiceDecisionInput["decision"], extra: Partial<InvoiceDecisionInput> = {}): InvoiceDecisionInput => ({ invoiceKey, decision, ...extra });

  it("deux NEW de même convention → une cible avec 2 factures", () => {
    const p = planEntry([inv("F1", newDec(["c1"])), inv("F2", newDec(["c1"]))], [conv("c1")]);
    expect(p.targets).toEqual([{ kind: "NEW", conventionId: "c1", invoiceKeys: ["F1", "F2"], alerts: [] }]);
  });
  it("même chose avec oneDossierPerClaim → 2 cibles", () => {
    const p = planEntry([inv("F1", newDec(["c1"])), inv("F2", newDec(["c1"]))], [conv("c1", { oneDossierPerClaim: true })]);
    expect(p.targets).toEqual([
      { kind: "NEW", conventionId: "c1", invoiceKeys: ["F1"], alerts: [] },
      { kind: "NEW", conventionId: "c1", invoiceKeys: ["F2"], alerts: [] },
    ]);
  });
  it("deux conventions différentes → 2 cibles", () => {
    const p = planEntry([inv("F1", newDec(["c1"])), inv("F2", newDec(["c2"]))], [conv("c1"), conv("c2")]);
    expect(p.targets.map((t) => t.kind === "NEW" && t.conventionId)).toEqual(["c1", "c2"]);
  });
  it("ATTACH vers le même dossier → une cible EXISTING, alertes fusionnées", () => {
    const p = planEntry([
      inv("F1", { kind: "ATTACH", dossierId: "d1", alerts: ["RENEGOTIATE"] }),
      inv("F2", { kind: "ATTACH", dossierId: "d1", alerts: ["RENEGOTIATE"] }),
    ], []);
    expect(p.targets).toEqual([{ kind: "EXISTING", dossierId: "d1", invoiceKeys: ["F1", "F2"], alerts: ["RENEGOTIATE"] }]);
  });
  it("REJECT → rejected NO_CONVENTION", () => {
    const p = planEntry([inv("F1", { kind: "REJECT", reason: "NO_CONVENTION" })], []);
    expect(p.rejected).toEqual([{ invoiceKey: "F1", reason: "NO_CONVENTION" }]);
  });
  it("CHOOSE_DOSSIER sans choix → pending DOSSIER ; choix valide → EXISTING", () => {
    const dec = { kind: "CHOOSE_DOSSIER" as const, dossiers: [{ id: "d2", status: "AMICABLE" as const }, { id: "d1", status: "READY" as const }], alerts: [] };
    expect(planEntry([inv("F1", dec)], []).pending).toEqual([{ invoiceKey: "F1", need: "DOSSIER", options: ["d2", "d1"] }]);
    const p = planEntry([inv("F1", dec, { chosenDossierId: "d1" })], []);
    expect(p.targets).toEqual([{ kind: "EXISTING", dossierId: "d1", invoiceKeys: ["F1"], alerts: [] }]);
  });
  it("CHOOSE_DOSSIER vers un dossier PAYMENT_PLAN → RENEGOTIATE, plus les alertes de procédure", () => {
    const dec = {
      kind: "CHOOSE_DOSSIER" as const,
      dossiers: [{ id: "d2", status: "AMICABLE" as const }, { id: "d1", status: "PAYMENT_PLAN" as const }],
      alerts: ["INSOLVENCY_DECLARE" as const],
    };
    const p = planEntry([inv("F1", dec, { chosenDossierId: "d1" })], []);
    expect(p.targets).toEqual([{ kind: "EXISTING", dossierId: "d1", invoiceKeys: ["F1"], alerts: ["RENEGOTIATE", "INSOLVENCY_DECLARE"] }]);
  });
  it("choix de dossier invalide → rejected", () => {
    const p = planEntry([inv("F1", { kind: "CHOOSE_DOSSIER", dossiers: [{ id: "d1", status: "READY" }], alerts: [] }, { chosenDossierId: "zz" })], []);
    expect(p.rejected).toEqual([{ invoiceKey: "F1", reason: "INVALID_CHOICE" }]);
  });
  it("NEW avec plusieurs conventions : pending sans choix, rejected si invalide, cible si valide", () => {
    const dec = newDec(["c1", "c2"]);
    const cs = [conv("c1"), conv("c2")];
    expect(planEntry([inv("F1", dec)], cs).pending).toEqual([{ invoiceKey: "F1", need: "CONVENTION", options: ["c1", "c2"] }]);
    expect(planEntry([inv("F1", dec, { chosenConventionId: "c9" })], cs).rejected).toEqual([{ invoiceKey: "F1", reason: "INVALID_CHOICE" }]);
    expect(planEntry([inv("F1", dec, { chosenConventionId: "c2" })], cs).targets)
      .toEqual([{ kind: "NEW", conventionId: "c2", invoiceKeys: ["F1"], alerts: [] }]);
  });
  it("alertes des NEW fusionnées sans doublon", () => {
    const p = planEntry([
      inv("F1", { kind: "NEW", conventionIds: ["c1"], alerts: ["INSOLVENCY_DECLARE"] }),
      inv("F2", { kind: "NEW", conventionIds: ["c1"], alerts: ["INSOLVENCY_DECLARE", "JUDICIAL_SEPARATE"] }),
    ], [conv("c1")]);
    expect(p.targets[0].alerts).toEqual(["INSOLVENCY_DECLARE", "JUDICIAL_SEPARATE"]);
  });
});
