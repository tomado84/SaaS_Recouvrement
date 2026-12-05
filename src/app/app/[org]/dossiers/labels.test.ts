import { describe, expect, it } from "vitest";
import { actorLabel, alertLabel, eventLabel } from "./labels";

describe("libellés du journal", () => {
  it("donne un libellé français aux événements de la saisie", () => {
    expect(eventLabel("DOSSIER_CREATED", { reference: "DOS-1" })).toBe("Dossier créé");
    expect(eventLabel("CLAIM_ADDED", { invoiceRef: "F-1", reason: "NEW" })).toBe("Créance ajoutée : facture F-1");
    expect(eventLabel("CLAIM_ADDED", { invoiceRef: "F-2", reason: "ATTACHED" })).toBe("Créance ajoutée : facture F-2 (rattachée à ce dossier)");
    expect(eventLabel("ALERT", { code: "DISPUTE_OPEN" })).toBe("Alerte : Litige en cours sur ce dossier.");
    expect(alertLabel("INCONNU")).toBe("Alerte INCONNU");
  });

  it("résume une modification de créance (champs et montants)", () => {
    const before = { invoiceRef: "F-1", label: "A", lines: [{ component: "PRINCIPAL", amount: 100000 }] };
    const after = { invoiceRef: "F-1", label: "B", lines: [{ component: "PRINCIPAL", amount: 80000 }] };
    const label = eventLabel("CLAIM_UPDATED", { before, after });
    expect(label).toMatch(/^Créance modifiée : facture F-1 \(libellé, montants\)/);
    expect(label).toContain("→");
    expect(eventLabel("CLAIM_DELETED", { before })).toMatch(/^Créance supprimée : facture F-1/);
  });

  it("liste les champs modifiés du débiteur sans doublon", () => {
    const before = { name: "X", emails: [], postalCode: null, city: null };
    const after = { name: "X", emails: ["a@test.invalid"], postalCode: "75001", city: "Paris" };
    expect(eventLabel("DEBTOR_UPDATED", { before, after })).toBe("Coordonnées du débiteur modifiées (emails, adresse)");
  });

  it("traduit la raison système d'un changement de statut et garde un motif libre", () => {
    expect(eventLabel("STATUS_CHANGED", { from: "INCOMPLETE", to: "READY", reason: "COMPLETENESS" }))
      .toBe("Statut : Incomplet → Prêt (contrôle de complétude)");
    expect(eventLabel("STATUS_CHANGED", { from: "READY", to: "CLOSED_WITHDRAWN", reason: "Retrait du mandant" }))
      .toBe("Statut : Prêt → Retiré (Retrait du mandant)");
    expect(eventLabel("STATUS_CHANGED", { from: "READY", to: "AMICABLE", reason: null })).toBe("Statut : Prêt → Amiable");
  });

  it("affiche l'auteur par son nom, sans rôle supposé", () => {
    expect(actorLabel("USER", "Claire Durand")).toBe("Claire Durand");
    expect(actorLabel("USER")).toBe("Utilisateur");
    expect(actorLabel("SYSTEM")).toBe("Système");
  });

  it("import : libellé français, avec le message d'origine", () => {
    expect(eventLabel("IMPORTED", { message: "Dossier importé depuis le portefeuille du mandant" })).toBe("Import : Dossier importé depuis le portefeuille du mandant");
    expect(eventLabel("IMPORTED", null)).toBe("Dossier importé");
  });

  it("garde le code brut pour un type inconnu", () => {
    expect(eventLabel("AUTRE", { message: "x" })).toBe("AUTRE — x");
  });
});
