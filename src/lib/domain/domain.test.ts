import { describe, expect, it } from "vitest";
import { allocatePayment } from "./allocation";
import { checkComponent } from "./claims";
import { firstLetterIssues, frenchHolidays, isWithinContactWindow, orgComplianceIssues } from "./compliance";
import { allowedTransitions, canTransition } from "./dossier-status";
import { computeRemittance } from "./fees";
import { applyBps, formatBps, formatPercent, parseEuroToCents } from "./money";
import { can } from "./permissions";
import { prescriptionDate, prescriptionStatus } from "./prescription";

describe("montants", () => {
  it("parse les montants français", () => {
    expect(parseEuroToCents("1 234,56")).toBe(123456);
    expect(parseEuroToCents("10.5")).toBe(1050);
  });
  it("applique un taux en points de base avec arrondi", () => {
    expect(applyBps(10001, 1500)).toBe(1500);
  });
  it("affiche les pourcentages au format français", () => {
    // Intl insère une espace insécable avant « % » : normalisée pour la comparaison.
    const plain = (s: string) => s.replace(/\s/g, " ");
    expect(plain(formatBps(1200))).toBe("12,00 %");
    expect(plain(formatPercent(0.072, 1))).toBe("7,2 %");
  });
});

describe("composantes de créance (L111-8 CPCE)", () => {
  it("refuse les frais de recouvrement sans titre exécutoire", () => {
    expect(checkComponent("RECOVERY_FEE", { debtorType: "COMPANY", hasEnforceableTitle: false }).ok).toBe(false);
    expect(checkComponent("RECOVERY_FEE", { debtorType: "CONSUMER", hasEnforceableTitle: false }).ok).toBe(false);
  });
  it("refuse l'indemnité de 40 € et les pénalités B2B à un consommateur", () => {
    expect(checkComponent("FIXED_INDEMNITY", { debtorType: "CONSUMER", hasEnforceableTitle: false }).ok).toBe(false);
    expect(checkComponent("PENALTY", { debtorType: "CONSUMER", hasEnforceableTitle: false }).ok).toBe(false);
  });
  it("accepte l'indemnité de 40 € pour un professionnel", () => {
    expect(checkComponent("FIXED_INDEMNITY", { debtorType: "COMPANY", hasEnforceableTitle: false }).ok).toBe(true);
  });
});

describe("prescription", () => {
  const origin = new Date("2024-03-01T00:00:00Z");
  it("2 ans pour un consommateur, 5 ans pour un professionnel", () => {
    expect(prescriptionDate({ originDate: origin, debtorType: "CONSUMER", hasEnforceableTitle: false }).toISOString().slice(0, 10)).toBe("2026-03-01");
    expect(prescriptionDate({ originDate: origin, debtorType: "COMPANY", hasEnforceableTitle: false }).toISOString().slice(0, 10)).toBe("2029-03-01");
  });
  it("repart de la dernière interruption", () => {
    const d = prescriptionDate({ originDate: origin, lastInterruptionAt: new Date("2025-06-01T00:00:00Z"), debtorType: "CONSUMER", hasEnforceableTitle: false });
    expect(d.toISOString().slice(0, 10)).toBe("2027-06-01");
  });
  it("signale une prescription proche ou acquise", () => {
    const now = new Date("2026-01-15T00:00:00Z");
    expect(prescriptionStatus(new Date("2026-03-01T00:00:00Z"), now)).toBe("SOON");
    expect(prescriptionStatus(new Date("2026-01-01T00:00:00Z"), now)).toBe("PRESCRIBED");
  });
});

describe("imputation des encaissements", () => {
  const old = new Date("2026-01-01"), recent = new Date("2026-05-01");
  const lines = [
    { id: "recent-p", component: "PRINCIPAL" as const, amount: 10000, paid: 0, originDate: recent },
    { id: "old-i", component: "INTEREST" as const, amount: 500, paid: 0, originDate: old },
    { id: "old-p", component: "PRINCIPAL" as const, amount: 20000, paid: 5000, originDate: old },
  ];
  it("impute la créance la plus ancienne d'abord, principal avant intérêts", () => {
    const r = allocatePayment(16000, lines);
    expect(r.allocations).toEqual([
      { lineId: "old-p", amount: 15000 },
      { lineId: "old-i", amount: 500 },
      { lineId: "recent-p", amount: 500 },
    ]);
    expect(r.remainder).toBe(0);
  });
  it("conserve le trop-perçu", () => {
    expect(allocatePayment(100000, lines).remainder).toBe(100000 - 25500);
  });
});

describe("honoraires et reversement", () => {
  const items = [
    { component: "PRINCIPAL" as const, amount: 100000 },
    { component: "INTEREST" as const, amount: 2000 },
  ];
  it("déduit les honoraires TTC du reversement", () => {
    const r = computeRemittance(items, { feeRateBps: 1500, feeBase: "ALL_COLLECTED", netting: true });
    expect(r.feesHt).toBe(15300);
    expect(r.feesTtc).toBe(18360);
    expect(r.netRemitted).toBe(102000 - 18360);
  });
  it("calcule sur le principal seul et reverse le brut sans compensation", () => {
    const r = computeRemittance(items, { feeRateBps: 1000, feeBase: "PRINCIPAL_ONLY", netting: false });
    expect(r.feesHt).toBe(10000);
    expect(r.netRemitted).toBe(102000);
  });
});

describe("conformité de l'organisation (R124-2)", () => {
  it("liste les conditions manquantes", () => {
    expect(orgComplianceIssues({ hasDedicatedBankAccount: false }).map((i) => i.code)).toEqual([
      "INSURANCE_MISSING", "NO_DEDICATED_ACCOUNT", "NO_PROSECUTOR_DECLARATION",
    ]);
  });
  it("aucune anomalie quand tout est renseigné", () => {
    expect(orgComplianceIssues({
      insurerName: "Assureur", insurancePolicyNumber: "123", insuranceExpiresAt: new Date("2099-01-01"),
      prosecutorDeclaredAt: new Date("2025-01-01"), hasDedicatedBankAccount: true,
    })).toEqual([]);
  });
});

describe("première lettre (R124-4)", () => {
  it("exige la décomposition de la dette", () => {
    const issues = firstLetterIssues({ agencyName: "A", agencyAddress: "x", creditorName: "C", creditorAddress: "y", claimBasis: "Facture", paymentInstructions: "Virement" });
    expect(issues.map((i) => i.code)).toEqual(["MISSING_BREAKDOWN"]);
  });
});

describe("fenêtres de contact", () => {
  it("connaît les jours fériés mobiles", () => {
    expect(frenchHolidays(2027).has("2027-03-29")).toBe(true); // lundi de Pâques 2027
  });
  it("respecte les horaires et jours autorisés (heure de Paris)", () => {
    expect(isWithinContactWindow(new Date("2026-12-01T09:30:00Z"), "CONSUMER")).toBe(true); // mardi 10h30
    expect(isWithinContactWindow(new Date("2026-12-01T19:30:00Z"), "CONSUMER")).toBe(false); // mardi 20h30
    expect(isWithinContactWindow(new Date("2026-12-06T10:00:00Z"), "CONSUMER")).toBe(false); // dimanche
    expect(isWithinContactWindow(new Date("2026-12-25T10:00:00Z"), "COMPANY")).toBe(false); // Noël
  });
});

describe("cycle de vie et droits", () => {
  it("interdit de rouvrir un dossier soldé", () => {
    expect(canTransition("CLOSED_PAID", "AMICABLE")).toBe(false);
    expect(canTransition("AMICABLE", "FORMAL_NOTICE")).toBe(true);
  });
  it("un dossier prêt peut redevenir incomplet", () => {
    expect(canTransition("READY", "INCOMPLETE")).toBe(true);
  });
  it("un dossier suspendu après une relance ne redevient jamais Prêt", () => {
    expect(canTransition("ON_HOLD", "READY")).toBe(true);
    expect(canTransition("ON_HOLD", "READY", true)).toBe(false);
    expect(allowedTransitions("ON_HOLD", true)).toEqual(["AMICABLE", "CLOSED_WITHDRAWN"]);
  });
  it("seuls les responsables valident", () => {
    expect(can("AGENT", "dossier.approve")).toBe(false);
    expect(can("MANAGER", "dossier.approve")).toBe(true);
  });
});
