import { describe, expect, it } from "vitest";
import { DossierEntrySchema } from "@/lib/domain/dossier-entry-schema";
import { draftToInput, draftToProbe, emptyDraft, entryReducer, type EntryDraft } from "./entry-draft";

const TODAY = "2026-11-28";

function filledDraft(): EntryDraft {
  let d = emptyDraft(TODAY);
  d = entryReducer(d, { type: "setMandant", mandantId: "m1" });
  d = entryReducer(d, { type: "setDebtor", patch: { name: "Société Test", siren: "123 456 789", emails: "a@test.invalid, b@test.invalid", clientRef: "C-01" } });
  d = entryReducer(d, { type: "setInvoice", index: 0, patch: { invoiceRef: "F-2026-001", label: "Abonnement", originDate: "2026-10-01" } });
  d = entryReducer(d, { type: "setLine", index: 0, line: 0, patch: { amount: "1 234,56" } });
  return d;
}

describe("draftToInput", () => {
  it("refuse un brouillon vide avec des erreurs sur le mandant, le nom et le numéro de facture", () => {
    const res = draftToInput(emptyDraft(TODAY));
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.fieldErrors["mandantId"]).toBeTruthy();
    expect(res.fieldErrors["debtor.name"]).toBeTruthy();
    expect(res.fieldErrors["invoices.0.invoiceRef"]).toBeTruthy();
  });

  it("produit une saisie acceptée par DossierEntrySchema, montants tels que saisis", () => {
    const res = draftToInput(filledDraft());
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.input.invoices[0].lines[0].amount).toBe("1 234,56");
    expect(res.input.debtor.siren).toBe("123456789");
    expect(res.input.debtor.emails).toEqual(["a@test.invalid", "b@test.invalid"]);
    expect(DossierEntrySchema.safeParse(res.input).success).toBe(true);
  });

  it("signale un montant au format invalide sous la ligne", () => {
    const d = entryReducer(filledDraft(), { type: "setLine", index: 0, line: 0, patch: { amount: "1.234,56" } });
    const res = draftToInput(d);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.fieldErrors["invoices.0.lines.0.amount"]).toBeTruthy();
  });

  it("ajoute l'indemnité forfaitaire de 40 € pour une entreprise, jamais pour un particulier", () => {
    const d = entryReducer(filledDraft(), { type: "setInvoice", index: 0, patch: { fixedIndemnity: true } });
    const company = draftToInput(d);
    expect(company.ok && company.input.invoices[0].lines.map((l) => [l.component, l.amount])).toEqual([
      ["PRINCIPAL", "1 234,56"], ["FIXED_INDEMNITY", "40,00"],
    ]);
    const consumer = draftToInput(entryReducer(d, { type: "setDebtor", patch: { type: "CONSUMER" } }));
    expect(consumer.ok && consumer.input.invoices[0].lines.map((l) => l.component)).toEqual(["PRINCIPAL"]);
  });

  it("signale une composante interdite et un email invalide", () => {
    let d = entryReducer(filledDraft(), { type: "addLine", index: 0 });
    d = entryReducer(d, { type: "setLine", index: 0, line: 1, patch: { component: "RECOVERY_FEE", amount: "10" } });
    d = entryReducer(d, { type: "setDebtor", patch: { emails: "pas-un-email" } });
    const res = draftToInput(d);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.fieldErrors["invoices.0.lines.1.component"]).toBeTruthy();
    expect(res.fieldErrors["debtor.emails"]).toBeTruthy();
  });
});

describe("entryReducer", () => {
  it("changer de mandant oublie le débiteur retenu et les choix de convention ou de dossier", () => {
    let d = filledDraft();
    d = entryReducer(d, { type: "useExistingDebtor", debtorId: "d1", fields: { name: "Connu" } });
    d = entryReducer(d, { type: "setInvoice", index: 0, patch: { chosenConventionId: "c1" } });
    d = entryReducer(d, { type: "setMandant", mandantId: "m2" });
    expect(d.debtor.existingDebtorId).toBeUndefined();
    expect(d.debtor.name).toBe("Connu");
    expect(d.invoices[0].chosenConventionId).toBeUndefined();
  });

  it("ajoute et retire factures et lignes sans jamais descendre sous une", () => {
    let d = entryReducer(emptyDraft(TODAY), { type: "addInvoice", today: TODAY });
    expect(d.invoices).toHaveLength(2);
    expect(d.invoices[1].entrustedAt).toBe(TODAY);
    d = entryReducer(d, { type: "removeInvoice", index: 0 });
    d = entryReducer(d, { type: "removeInvoice", index: 0 });
    expect(d.invoices).toHaveLength(1);
    d = entryReducer(d, { type: "removeLine", index: 0, line: 0 });
    expect(d.invoices[0].lines).toHaveLength(1);
  });
});

describe("draftToProbe", () => {
  it("permet la recherche du débiteur avant que les factures soient saisies", () => {
    let d = entryReducer(emptyDraft(TODAY), { type: "setMandant", mandantId: "m1" });
    d = entryReducer(d, { type: "setDebtor", patch: { clientRef: "C-01" } });
    const probe = draftToProbe(d, TODAY);
    expect(probe).not.toBeNull();
    expect(DossierEntrySchema.safeParse(probe).success).toBe(true);
  });

  it("ne cherche rien sans mandant ni critère", () => {
    expect(draftToProbe(emptyDraft(TODAY), TODAY)).toBeNull();
    const d = entryReducer(emptyDraft(TODAY), { type: "setMandant", mandantId: "m1" });
    expect(draftToProbe(d, TODAY)).toBeNull();
  });
});
