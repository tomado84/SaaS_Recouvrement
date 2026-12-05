import { describe, expect, it } from "vitest";
import { DossierEntrySchema, type DebtorBase } from "@/lib/domain/dossier-entry-schema";
import {
  claimToInvoiceDraft, commitLabel, debtorDraftToEntry, debtorToDraft, draftKey, draftToInput, draftToProbe, emptyDraft, entryReducer,
  invoiceToClaimEntry, stepErrors, unansweredProposals, visibleDebtorInfo, type EntryAction, type EntryDraft, type StoredClaim,
} from "./entry-draft";

const TODAY = "2026-11-28";
const KNOWN: DebtorBase = {
  type: "COMPANY", name: "Connu", siren: null, clientRef: "C-01", emails: ["connu@test.invalid"], phones: [],
  addressLine1: "1 rue A", addressLine2: null, postalCode: "75001", city: "Paris", country: "FR",
};

function filledDraft(): EntryDraft {
  let d = emptyDraft(TODAY);
  d = entryReducer(d, { type: "setMandant", mandantId: "m1" });
  d = entryReducer(d, { type: "setDebtor", patch: { name: "Société Test", siren: "123 456 789", emails: "a@test.invalid, b@test.invalid", clientRef: "C-01" } });
  d = entryReducer(d, { type: "setInvoice", index: 0, patch: { invoiceRef: "F-2026-001", label: "Abonnement", originDate: "2026-10-01" } });
  d = entryReducer(d, { type: "setLine", index: 0, line: 0, patch: { amount: "1 234,56" } });
  return d;
}

describe("draftToInput", () => {
  it("pays du débiteur : code ISO à 2 lettres", () => {
    for (const country of ["France", "F1", "12"]) {
      const d = entryReducer(filledDraft(), { type: "setDebtor", patch: { country } });
      const res = draftToInput(d);
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.fieldErrors["debtor.address.country"]).toMatch(/2 lettres/);
    }
  });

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
    d = entryReducer(d, { type: "useExistingDebtor", debtorId: "d1", base: KNOWN });
    d = entryReducer(d, { type: "setInvoice", index: 0, patch: { chosenConventionId: "c1" } });
    d = entryReducer(d, { type: "setMandant", mandantId: "m2" });
    expect(d.debtor.existingDebtorId).toBeUndefined();
    expect(d.debtor.name).toBe("Connu");
    expect(d.invoices[0].chosenConventionId).toBeUndefined();
  });

  it("« Oui, c'est lui » : le code client saisi complète un débiteur qui n'en a pas, sinon l'existant est gardé", () => {
    const typed = entryReducer(filledDraft(), { type: "setDebtor", patch: { clientRef: "C-99" } });
    const noRef = entryReducer(typed, { type: "useExistingDebtor", debtorId: "d1", base: { ...KNOWN, clientRef: null } });
    expect(noRef.debtor.clientRef).toBe("C-99");
    expect(noRef.debtor.base?.clientRef).toBeNull(); // différence avec l'instantané : enregistrée
    const otherRef = entryReducer(typed, { type: "useExistingDebtor", debtorId: "d1", base: KNOWN });
    expect(otherRef.debtor.clientRef).toBe("C-01");
  });

  it("« Oui » puis « Non » : la saisie d'avant « Oui » revient, sauf les champs corrigés entre-temps", () => {
    const typed = entryReducer(filledDraft(), { type: "setDebtor", patch: { clientRef: "C-99" } });
    let d = entryReducer(typed, { type: "useExistingDebtor", debtorId: "d1", base: KNOWN });
    expect(d.debtor.clientRef).toBe("C-01");
    d = entryReducer(d, { type: "setDebtor", patch: { phones: "0601020304" } });
    const no = entryReducer(d, { type: "declineDebtor", debtorId: "d1" });
    expect(no.debtor.existingDebtorId).toBeUndefined();
    expect(no.debtor.clientRef).toBe("C-99");
    expect(no.debtor.name).toBe("Société Test");
    expect(no.debtor.phones).toBe("0601020304");
    const cleared = entryReducer(d, { type: "clearExistingDebtor" });
    expect(cleared.debtor.clientRef).toBe("C-99");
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

describe("draftKey (vérification périmée)", () => {
  it("après un choix, le brouillon re-vérifié et l'état React ont la même empreinte", () => {
    const base = filledDraft();
    const choice: EntryAction = { type: "setInvoice", index: 0, patch: { chosenConventionId: "c2" } };
    // Le contrôleur re-vérifie le retour de apply ; React stocke son propre objet issu du même réducteur.
    const verified = entryReducer(base, choice);
    const reactState = entryReducer(base, choice);
    expect(verified).not.toBe(reactState);
    expect(draftKey(verified)).toBe(draftKey(reactState));
    // La vérification faite avant le choix, elle, est bien périmée.
    expect(draftKey(base)).not.toBe(draftKey(reactState));
  });

  it("idem après « Oui, c'est lui » puis « Non »", () => {
    const base = filledDraft();
    const yes: EntryAction = { type: "useExistingDebtor", debtorId: "d1", base: KNOWN };
    expect(draftKey(entryReducer(base, yes))).toBe(draftKey(entryReducer(base, yes)));
    const no = entryReducer(entryReducer(base, yes), { type: "clearExistingDebtor" });
    expect(draftKey(no)).not.toBe(draftKey(entryReducer(base, yes)));
  });

  it("une modification de saisie rend la vérification périmée, pas les clés React", () => {
    const base = filledDraft();
    expect(draftKey(entryReducer(base, { type: "setLine", index: 0, line: 0, patch: { amount: "10" } }))).not.toBe(draftKey(base));
    expect(draftKey({ ...base, invoices: base.invoices.map((inv) => ({ ...inv, key: "autre" })) })).toBe(draftKey(base));
  });
});

describe("visibleDebtorInfo", () => {
  const info = { mandantId: "m1", proposals: [{ debtorId: "d1" }, { debtorId: "d2" }], errors: ["Ce code client appartient déjà au débiteur X"] };

  it("n'affiche pas les propositions d'un autre mandant (réponse tardive comprise)", () => {
    const d = entryReducer(filledDraft(), { type: "setMandant", mandantId: "m2" });
    expect(visibleDebtorInfo(info, d)).toBeNull();
  });

  it("masque les débiteurs refusés", () => {
    const d = entryReducer(filledDraft(), { type: "declineDebtor", debtorId: "d1" });
    expect(visibleDebtorInfo(info, d)?.proposals).toEqual([{ debtorId: "d2" }]);
  });
});

describe("propositions de débiteur sans réponse", () => {
  const info = { proposals: [{ debtorId: "d1" }], errors: [] };

  it("une proposition affichée, ni confirmée ni refusée, attend une réponse", () => {
    expect(unansweredProposals(info, filledDraft())).toEqual([{ debtorId: "d1" }]);
  });
  it("« Oui, c'est lui » ou « Non » y répondent", () => {
    const yes = entryReducer(filledDraft(), { type: "useExistingDebtor", debtorId: "d1", base: KNOWN });
    expect(unansweredProposals(info, yes)).toEqual([]);
    expect(unansweredProposals(null, filledDraft())).toEqual([]);
  });
  it("« Non » est envoyé au serveur (declinedDebtorIds) et rend la vérification périmée", () => {
    const base = filledDraft();
    const no = entryReducer(base, { type: "declineDebtor", debtorId: "d1" });
    const res = draftToInput(no);
    expect(res.ok && res.input.declinedDebtorIds).toEqual(["d1"]);
    expect(draftKey(no)).not.toBe(draftKey(base));
  });
  it("« Non » sur le débiteur retenu le désélectionne ; changer de mandant oublie les refus", () => {
    let d = entryReducer(filledDraft(), { type: "useExistingDebtor", debtorId: "d1", base: KNOWN });
    d = entryReducer(d, { type: "declineDebtor", debtorId: "d1" });
    expect(d.debtor.existingDebtorId).toBeUndefined();
    expect(d.declinedDebtorIds).toEqual(["d1"]);
    expect(entryReducer(d, { type: "setMandant", mandantId: "m2" }).declinedDebtorIds).toEqual([]);
  });
});

describe("stepErrors", () => {
  it("étape 1 : seulement l'erreur de mandant", () => {
    expect(Object.keys(stepErrors(emptyDraft(TODAY), 1))).toEqual(["mandantId"]);
  });

  it("étape 2 : erreurs du débiteur, aucune clé de facture ni de mandant", () => {
    const d = entryReducer(emptyDraft(TODAY), { type: "setMandant", mandantId: "m1" });
    const keys = Object.keys(stepErrors(d, 2));
    expect(keys).toContain("debtor.name");
    expect(keys.some((k) => k.startsWith("invoices.") || k === "mandantId")).toBe(false);
  });

  it("étape 3 : erreurs des factures seulement ; étape 4 : aucune erreur propre", () => {
    const keys = Object.keys(stepErrors(emptyDraft(TODAY), 3));
    expect(keys.length).toBeGreaterThan(0);
    expect(keys.every((k) => k.startsWith("invoices."))).toBe(true);
    expect(stepErrors(emptyDraft(TODAY), 4)).toEqual({});
  });

  it("l'union des étapes 1 à 3 égale les erreurs de draftToInput", () => {
    for (const d of [emptyDraft(TODAY), entryReducer(emptyDraft(TODAY), { type: "setMandant", mandantId: "m1" })]) {
      const res = draftToInput(d);
      expect(res.ok).toBe(false);
      if (res.ok) return;
      expect({ ...stepErrors(d, 1), ...stepErrors(d, 2), ...stepErrors(d, 3) }).toEqual(res.fieldErrors);
    }
  });

  it("union égale draftToInput avec erreurs de montant et de composante sur plusieurs factures", () => {
    let d = filledDraft();
    d = entryReducer(d, { type: "setDebtor", patch: { type: "CONSUMER" } });
    d = entryReducer(d, { type: "setLine", index: 0, line: 0, patch: { amount: "abc" } });
    d = entryReducer(d, { type: "addInvoice", today: TODAY });
    d = entryReducer(d, { type: "setLine", index: 1, line: 0, patch: { component: "PENALTY", amount: "10" } });
    const res = draftToInput(d);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(Object.keys(res.fieldErrors)).toEqual(expect.arrayContaining(["invoices.0.lines.0.amount", "invoices.1.lines.0.component", "invoices.1.invoiceRef"]));
    expect({ ...stepErrors(d, 1), ...stepErrors(d, 2), ...stepErrors(d, 3) }).toEqual(res.fieldErrors);
  });

  it("un brouillon valide n'a aucune erreur d'étape", () => {
    const d = filledDraft();
    for (const s of [1, 2, 3, 4] as const) expect(stepErrors(d, s)).toEqual({});
  });
});

describe("reprise d'une créance enregistrée (fiche dossier)", () => {
  const stored: StoredClaim = {
    invoiceRef: "F-1", label: "Prestations", originDate: "2026-06-01", entrustedAt: "2026-11-01", hasEnforceableTitle: false,
    lines: [
      { component: "PRINCIPAL", amount: 100000 },
      { component: "FIXED_INDEMNITY", amount: 4000 },
      { component: "INTEREST", amount: 1234 },
    ],
  };

  it("en relance, renvoie les lignes dans le même ordre, en même nombre et de même nature", () => {
    const inv = claimToInvoiceDraft(stored, "COMPANY", true);
    expect(inv.fixedIndemnity).toBe(false);
    const entry = invoiceToClaimEntry(inv, "COMPANY");
    expect(entry.lines).toEqual([
      { component: "PRINCIPAL", amount: "1000,00" },
      { component: "FIXED_INDEMNITY", amount: "40,00" },
      { component: "INTEREST", amount: "12,34" },
    ]);
    expect(entry).toMatchObject({ invoiceRef: "F-1", originDate: "2026-06-01", entrustedAt: "2026-11-01" });
  });

  it("avant relance, l'indemnité de 40 € d'une entreprise repasse par sa case", () => {
    const inv = claimToInvoiceDraft(stored, "COMPANY", false);
    expect(inv.fixedIndemnity).toBe(true);
    expect(inv.lines.map((l) => l.component)).toEqual(["PRINCIPAL", "INTEREST"]);
    expect(invoiceToClaimEntry(inv, "COMPANY").lines.map((l) => l.component)).toEqual(["PRINCIPAL", "INTEREST", "FIXED_INDEMNITY"]);
  });

  it("le débiteur enregistré revient tel quel après aller-retour par le brouillon", () => {
    const draft = debtorToDraft({
      type: "COMPANY", name: "Société Test", siren: "123456789", clientRef: null, emails: ["a@test.invalid"], phones: [],
      addressLine1: "1 rue A", addressLine2: null, postalCode: "75001", city: "Paris", country: "FR",
    });
    expect(debtorDraftToEntry(draft)).toEqual({
      type: "COMPANY", name: "Société Test", siren: "123456789", clientRef: "", emails: ["a@test.invalid"], phones: [],
      address: { addressLine1: "1 rue A", addressLine2: null, postalCode: "75001", city: "Paris", country: "FR" },
    });
  });
});

describe("débiteur retenu : instantané chargé (debtorBase)", () => {
  it("« Oui, c'est lui » reprend les coordonnées et envoie l'instantané avec la saisie", () => {
    const d = entryReducer(filledDraft(), { type: "useExistingDebtor", debtorId: "d1", base: KNOWN });
    expect(d.debtor).toMatchObject({ existingDebtorId: "d1", name: "Connu", emails: "connu@test.invalid", clientRef: "C-01" });
    const res = draftToInput(d);
    expect(res.ok && res.input.debtorBase).toEqual(KNOWN);
    expect(res.ok && "base" in res.input.debtor).toBe(false);
  });
  it("sans débiteur retenu, aucun instantané n'est envoyé", () => {
    let d = entryReducer(filledDraft(), { type: "useExistingDebtor", debtorId: "d1", base: KNOWN });
    d = entryReducer(d, { type: "clearExistingDebtor" });
    const res = draftToInput(d);
    expect(res.ok && res.input.debtorBase).toBeUndefined();
  });
  it("rechargement après CHANGED : les champs modifiés par le gestionnaire sont gardés, les autres pris à jour", () => {
    let d = entryReducer(filledDraft(), { type: "useExistingDebtor", debtorId: "d1", base: KNOWN });
    d = entryReducer(d, { type: "setDebtor", patch: { phones: "0102030405" } });
    const fresh: DebtorBase = { ...KNOWN, emails: ["collegue@test.invalid"], city: "Lyon" };
    d = entryReducer(d, { type: "rebaseDebtor", base: fresh });
    expect(d.debtor).toMatchObject({ existingDebtorId: "d1", phones: "0102030405", emails: "collegue@test.invalid", city: "Lyon" });
    expect(d.debtor.base).toEqual(fresh);
  });
});

describe("commitLabel", () => {
  const existing = (id: string) => ({ kind: "EXISTING" as const, dossierId: id, invoiceKeys: ["F"], alerts: [] });
  const created = (id: string) => ({ kind: "NEW" as const, conventionId: id, invoiceKeys: ["F"], alerts: [] });
  const plan = (targets: (ReturnType<typeof existing> | ReturnType<typeof created>)[]) => ({ targets, pending: [], rejected: [] });
  it("factures toutes rattachées à des dossiers existants : « Ajouter au dossier »", () => {
    expect(commitLabel(plan([existing("d1")]))).toBe("Ajouter au dossier");
    expect(commitLabel(plan([existing("d1"), existing("d2")]))).toBe("Ajouter aux dossiers");
  });
  it("nouveau dossier : « Créer le dossier » ; mélange : « Enregistrer »", () => {
    expect(commitLabel(plan([created("c1")]))).toBe("Créer le dossier");
    expect(commitLabel(plan([created("c1"), created("c1")]))).toBe("Créer les dossiers");
    expect(commitLabel(plan([created("c1"), existing("d1")]))).toBe("Enregistrer");
    expect(commitLabel(plan([]))).toBe("Créer le dossier");
  });
});
