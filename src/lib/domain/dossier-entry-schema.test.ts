import { describe, expect, it } from "vitest";
import { DossierEntrySchema, validateClaimEntry, validateEntryInvoices, type ClaimEntry, type DossierEntryInput } from "./dossier-entry-schema";

const TODAY = new Date("2026-11-28T00:00:00Z");
const claim = (over: Partial<ClaimEntry> = {}): ClaimEntry => ({
  invoiceRef: "F-1", label: "Facture", originDate: "2026-06-01", entrustedAt: "2026-09-01", hasEnforceableTitle: false,
  lines: [{ component: "PRINCIPAL", amount: "1 234,56" }], ...over,
});
const entry = (invoices: ClaimEntry[] = [claim()]): DossierEntryInput => ({
  mandantId: "m1",
  debtor: { type: "COMPANY", name: "ACME", emails: ["a@test.invalid"], phones: [], address: { addressLine1: null, addressLine2: null, postalCode: null, city: null, country: "FR" } },
  invoices,
});

describe("validateClaimEntry", () => {
  it("créance valide", () => expect(validateClaimEntry(claim(), "COMPANY", TODAY)).toEqual([]));
  it("numéro de facture vide", () => expect(validateClaimEntry(claim({ invoiceRef: "  " }), "COMPANY", TODAY).length).toBe(1));
  it("prise en charge avant exigibilité refusée", () =>
    expect(validateClaimEntry(claim({ originDate: "2026-09-02", entrustedAt: "2026-09-01" }), "COMPANY", TODAY).join()).toMatch(/antérieure/));
  it("exigibilité dans le futur refusée", () =>
    expect(validateClaimEntry(claim({ originDate: "2026-11-29", entrustedAt: "2026-11-29" }), "COMPANY", TODAY).join()).toMatch(/exigibilité.*futur/));
  it("aujourd'hui n'est pas dans le futur", () =>
    expect(validateClaimEntry(claim({ originDate: "2026-11-28", entrustedAt: "2026-11-28" }), "COMPANY", TODAY)).toEqual([]));
  it("prise en charge dans le futur refusée", () =>
    expect(validateClaimEntry(claim({ entrustedAt: "2026-12-01" }), "COMPANY", TODAY).join()).toMatch(/prise en charge.*futur/));
  it("RECOVERY_FEE sans titre refusé", () =>
    expect(validateClaimEntry(claim({ lines: [{ component: "PRINCIPAL", amount: "10" }, { component: "RECOVERY_FEE", amount: "5" }] }), "COMPANY", TODAY).join()).toMatch(/L111-8/));
  it("montant 1.234,56 refusé", () =>
    expect(validateClaimEntry(claim({ lines: [{ component: "PRINCIPAL", amount: "1.234,56" }] }), "COMPANY", TODAY).join()).toMatch(/Montant invalide/));
  it("indemnité 40 € refusée pour un particulier", () =>
    expect(validateClaimEntry(claim({ lines: [{ component: "FIXED_INDEMNITY", amount: "40" }] }), "CONSUMER", TODAY).length).toBe(1));
});

describe("validateClaimEntry : indemnité forfaitaire", () => {
  const P = { component: "PRINCIPAL" as const, amount: "100" };
  const F = (amount: string) => ({ component: "FIXED_INDEMNITY" as const, amount });
  it("une ligne de 40 € ou moins : acceptée", () => {
    expect(validateClaimEntry(claim({ lines: [P, F("40")] }), "COMPANY", TODAY)).toEqual([]);
    expect(validateClaimEntry(claim({ lines: [P, F("25")] }), "COMPANY", TODAY)).toEqual([]);
  });
  it("plus de 40 € : refusée", () =>
    expect(validateClaimEntry(claim({ lines: [P, F("400")] }), "COMPANY", TODAY).join()).toMatch(/indemnité forfaitaire.*40,00/));
  it("deux lignes sur une même facture : refusées", () =>
    expect(validateClaimEntry(claim({ lines: [P, F("40"), F("40")] }), "COMPANY", TODAY).join()).toMatch(/une seule indemnité forfaitaire/));
});

describe("validateClaimEntry : « aujourd'hui » est le jour de Paris", () => {
  it("à 00:30 à Paris (23:30 UTC la veille), une date du jour n'est pas dans le futur", () => {
    const now = new Date("2026-11-28T23:30:00Z");
    expect(validateClaimEntry(claim({ originDate: "2026-11-29", entrustedAt: "2026-11-29" }), "COMPANY", now)).toEqual([]);
    expect(validateClaimEntry(claim({ originDate: "2026-11-30", entrustedAt: "2026-11-30" }), "COMPANY", now).join()).toMatch(/futur/);
  });
});

describe("validateEntryInvoices", () => {
  it("doublon dans la saisie : erreur sur la seconde", () => {
    const r = validateEntryInvoices(entry([claim({ invoiceRef: "F-1" }), claim({ invoiceRef: " f-1 " })]), TODAY);
    expect(r.map((x) => x.index)).toEqual([1]);
    expect(r[0].messages.join()).toMatch(/en double/);
  });
  it("factures distinctes : aucune erreur", () =>
    expect(validateEntryInvoices(entry([claim(), claim({ invoiceRef: "F-2" })]), TODAY)).toEqual([]));
  it("remonte les erreurs de chaque créance", () => {
    const r = validateEntryInvoices(entry([claim(), claim({ invoiceRef: "F-2", entrustedAt: "2026-12-31" })]), TODAY);
    expect(r.map((x) => x.index)).toEqual([1]);
  });
});

describe("DossierEntrySchema", () => {
  it("saisie valide", () => {
    expect(DossierEntrySchema.safeParse(entry()).success).toBe(true);
  });
  it("pays par défaut FR", () => {
    const e = entry() as unknown as { debtor: { address: Record<string, unknown> } };
    delete e.debtor.address.country;
    const r = DossierEntrySchema.safeParse(e);
    expect(r.success && r.data.debtor.address.country).toBe("FR");
  });
  it("pays : code ISO à 2 lettres, mis en majuscules", () => {
    const withCountry = (country: string) => {
      const e = entry();
      e.debtor.address.country = country;
      return DossierEntrySchema.safeParse(e);
    };
    const be = withCountry(" be ");
    expect(be.success && be.data.debtor.address.country).toBe("BE");
    expect(withCountry("France").success).toBe(false);
    expect(withCountry("F").success).toBe(false);
    expect(withCountry("12").success).toBe(false);
    expect(withCountry("F1").success).toBe(false);
  });
  it("refuse 0 facture, SIREN invalide, date mal formée", () => {
    expect(DossierEntrySchema.safeParse(entry([])).success).toBe(false);
    const e = entry(); e.debtor.siren = "123";
    expect(DossierEntrySchema.safeParse(e).success).toBe(false);
    expect(DossierEntrySchema.safeParse(entry([claim({ originDate: "2026-02-30" })])).success).toBe(false);
  });
});
