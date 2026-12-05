import { describe, expect, it } from "vitest";
import { autoStatus, dossierCompleteness, editPolicy, isEngaged, requiresCompleteness, type CompletenessInput } from "./completeness";

const d = (s: string) => new Date(`${s}T00:00:00Z`);
const NOW = d("2026-11-28");
const addr = { addressLine1: "1 rue A", addressLine2: null, postalCode: "75001", city: "Paris", country: "FR" };
const noAddr = { addressLine1: null, addressLine2: null, postalCode: null, city: null, country: "FR" };

function base(over: Partial<CompletenessInput> = {}): CompletenessInput {
  return {
    mandant: { address: addr },
    debtor: { type: "COMPANY", name: "ACME", emails: ["a@test.invalid"], address: noAddr },
    convention: { id: "c1", validFrom: d("2025-01-01"), validTo: null, debtorScope: "MIXED", oneDossierPerClaim: false },
    claims: [{
      invoiceRef: "F-1", originDate: d("2026-06-01"), entrustedAt: d("2026-09-01"), hasEnforceableTitle: false,
      lastInterruptionAt: null, lines: [{ component: "PRINCIPAL", amount: 10000 }],
    }],
    ...over,
  };
}
const codes = (x: { code: string }[]) => x.map((i) => i.code);

describe("dossierCompleteness", () => {
  it("dossier complet : aucun motif", () => {
    const r = dossierCompleteness(base(), NOW);
    expect(r.issues).toEqual([]);
    expect(r.warnings).toEqual([]);
  });
  it("adresse du mandant incomplète", () => {
    expect(codes(dossierCompleteness(base({ mandant: { address: noAddr } }), NOW).issues)).toContain("MANDANT_ADDRESS_MISSING");
  });
  it("nom du débiteur manquant", () => {
    const b = base(); b.debtor.name = "  ";
    expect(codes(dossierCompleteness(b, NOW).issues)).toContain("DEBTOR_NAME_MISSING");
  });
  it("débiteur sans email ni adresse complète", () => {
    const b = base(); b.debtor.emails = [];
    expect(codes(dossierCompleteness(b, NOW).issues)).toContain("DEBTOR_CONTACT_MISSING");
  });
  it("adresse complète suffit comme contact", () => {
    const b = base(); b.debtor.emails = []; b.debtor.address = addr;
    expect(codes(dossierCompleteness(b, NOW).issues)).not.toContain("DEBTOR_CONTACT_MISSING");
  });
  it("aucune créance", () => {
    expect(codes(dossierCompleteness(base({ claims: [] }), NOW).issues)).toContain("NO_CLAIM");
  });
  it("convention expirée à la prise en charge d'une des créances", () => {
    const b = base({ convention: { id: "c1", validFrom: d("2025-01-01"), validTo: d("2026-08-31"), debtorScope: "MIXED", oneDossierPerClaim: false } });
    const r = dossierCompleteness(b, NOW);
    expect(codes(r.issues)).toContain("CONVENTION_NOT_APPLICABLE");
    expect(r.issues.find((i) => i.code === "CONVENTION_NOT_APPLICABLE")!.message).toContain("F-1");
  });
  it("convention B2B pour un particulier", () => {
    const b = base({ convention: { id: "c1", validFrom: d("2025-01-01"), validTo: null, debtorScope: "B2B", oneDossierPerClaim: false } });
    b.debtor.type = "CONSUMER";
    const c = codes(dossierCompleteness(b, NOW).issues);
    expect(c).toContain("CONVENTION_SCOPE_MISMATCH");
    expect(c).not.toContain("CONVENTION_NOT_APPLICABLE");
  });
  it("numéro de facture manquant", () => {
    const b = base(); b.claims[0].invoiceRef = " ";
    expect(codes(dossierCompleteness(b, NOW).issues)).toContain("CLAIM_INVOICE_MISSING");
  });
  it("principal à 0", () => {
    const b = base(); b.claims[0].lines = [{ component: "PRINCIPAL", amount: 0 }];
    expect(codes(dossierCompleteness(b, NOW).issues)).toContain("CLAIM_PRINCIPAL_MISSING");
  });
  it("indemnité 40 € chez un particulier", () => {
    const b = base(); b.debtor.type = "CONSUMER";
    b.claims[0].lines.push({ component: "FIXED_INDEMNITY", amount: 4000 });
    expect(codes(dossierCompleteness(b, NOW).issues)).toContain("CLAIM_FORBIDDEN_COMPONENT");
  });
  it("créance prescrite (particulier, exigible il y a 2 ans et 1 jour)", () => {
    const b = base(); b.debtor.type = "CONSUMER"; b.claims[0].originDate = d("2024-11-27");
    const r = dossierCompleteness(b, NOW);
    expect(codes(r.issues)).toContain("CLAIM_PRESCRIBED");
    expect(r.warnings).toEqual([]);
  });
  it("avertissement à 60 jours de la prescription", () => {
    const b = base(); b.debtor.type = "CONSUMER"; b.claims[0].originDate = d("2024-12-28"); // prescrit le 2026-12-28
    const r = dossierCompleteness(b, NOW);
    expect(r.issues).toEqual([]);
    expect(codes(r.warnings)).toEqual(["CLAIM_PRESCRIPTION_SOON"]);
  });
});

describe("autoStatus", () => {
  it("bascule entre IMPORTED / INCOMPLETE / READY seulement", () => {
    expect(autoStatus("READY", 1)).toBe("INCOMPLETE");
    expect(autoStatus("INCOMPLETE", 0)).toBe("READY");
    expect(autoStatus("IMPORTED", 0)).toBe("READY");
    expect(autoStatus("IMPORTED", 2)).toBe("INCOMPLETE");
    expect(autoStatus("AMICABLE", 3)).toBeNull();
    expect(autoStatus("READY", 0)).toBeNull();
    expect(autoStatus("INCOMPLETE", 2)).toBeNull();
  });
});

describe("editPolicy", () => {
  it("selon le statut", () => {
    expect(editPolicy("READY", false)).toBe("FULL");
    expect(editPolicy("IMPORTED", false)).toBe("FULL");
    expect(editPolicy("AMICABLE", false)).toBe("LIMITED");
    expect(editPolicy("ON_HOLD", false)).toBe("FULL"); // suspendu avant toute relance (§9)
    expect(editPolicy("ON_HOLD", true)).toBe("LIMITED");
    expect(editPolicy("CLOSED_PAID", false)).toBe("READ_ONLY");
  });
  it("un dossier déjà engagé en relance reste LIMITED, même revenu en Prêt", () => {
    expect(editPolicy("READY", true)).toBe("LIMITED");
    expect(editPolicy("INCOMPLETE", true)).toBe("LIMITED");
    expect(editPolicy("CLOSED_WITHDRAWN", true)).toBe("READ_ONLY");
  });
});

describe("isEngaged", () => {
  it("engagé si engagedAt est posé ou si le statut est une relance", () => {
    expect(isEngaged({ status: "READY", engagedAt: null })).toBe(false);
    expect(isEngaged({ status: "ON_HOLD", engagedAt: null })).toBe(false);
    expect(isEngaged({ status: "ON_HOLD", engagedAt: new Date() })).toBe(true);
    expect(isEngaged({ status: "AMICABLE", engagedAt: null })).toBe(true);
  });
});

describe("requiresCompleteness", () => {
  it("Prêt, et Amiable depuis Prêt ou Suspendu, exigent un dossier complet", () => {
    expect(requiresCompleteness("INCOMPLETE", "READY")).toBe(true);
    expect(requiresCompleteness("READY", "AMICABLE")).toBe(true);
    expect(requiresCompleteness("ON_HOLD", "AMICABLE")).toBe(true);
  });
  it("le retour en Amiable depuis une suspension de relance (promesse, litige…) n'est pas bloqué", () => {
    expect(requiresCompleteness("PROMISED", "AMICABLE")).toBe(false);
    expect(requiresCompleteness("DISPUTED", "AMICABLE")).toBe(false);
    expect(requiresCompleteness("READY", "ON_HOLD")).toBe(false);
  });
});
