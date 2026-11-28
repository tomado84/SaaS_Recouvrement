import "dotenv/config";
import { afterAll, describe, expect, it } from "vitest";
import { db } from "@/lib/server/db";
import { decrypt } from "@/lib/server/crypto";
import { cleanupTestData, createTestMandant, createTestOrg, createTestUser } from "./helpers/factories";

describe.skipIf(!process.env.DATABASE_URL)("fabriques de test", () => {
  afterAll(async () => {
    await cleanupTestData();
    await db.$disconnect();
  });

  it("crée org et utilisateur avec TOTP chiffré, puis nettoie tout", async () => {
    const org = await createTestOrg();
    const { user, totpSecret } = await createTestUser({ orgId: org.id, role: "ADMIN", withTotp: true });
    expect(user.email.endsWith("@test.invalid")).toBe(true);
    expect(decrypt(user.totpSecretEnc!)).toBe(totpSecret);
    await db.session.create({ data: { tokenHash: "h-" + user.id, userId: user.id, expiresAt: new Date() } });
    await cleanupTestData();
    expect(await db.user.count({ where: { id: user.id } })).toBe(0);
    expect(await db.organization.count({ where: { id: org.id } })).toBe(0);
    expect(await db.organization.count({ where: { slug: "demo" } })).toBe(1);
  });

  it("supprime aussi les données métier d'une agence de test", async () => {
    const org = await createTestOrg();
    const o = org.id;
    const mandant = await db.mandant.create({ data: { organizationId: o, name: "M" } });
    const convention = await db.convention.create({
      data: { organizationId: o, mandantId: mandant.id, reference: "C1", signedAt: new Date(), validFrom: new Date(), debtorScope: "B2B", feeRateBps: 1000 },
    });
    const debtor = await db.debtor.create({ data: { organizationId: o, mandantId: mandant.id, type: "COMPANY", name: "D" } });
    const dossier = await db.dossier.create({
      data: { organizationId: o, mandantId: mandant.id, conventionId: convention.id, debtorId: debtor.id, reference: "D1" },
    });
    const claim = await db.claim.create({ data: { organizationId: o, dossierId: dossier.id, mandantId: mandant.id, invoiceRef: "F1", invoiceKey: "F1", entrustedAt: new Date(), label: "F", originDate: new Date() } });
    const line = await db.claimLine.create({ data: { claimId: claim.id, component: "PRINCIPAL", amount: 100 } });

    await cleanupTestData();

    expect(await db.organization.count({ where: { id: o } })).toBe(0);
    expect(await db.mandant.count({ where: { id: mandant.id } })).toBe(0);
    expect(await db.convention.count({ where: { id: convention.id } })).toBe(0);
    expect(await db.debtor.count({ where: { id: debtor.id } })).toBe(0);
    expect(await db.dossier.count({ where: { id: dossier.id } })).toBe(0);
    expect(await db.claim.count({ where: { id: claim.id } })).toBe(0);
    expect(await db.claimLine.count({ where: { id: line.id } })).toBe(0);
    expect(await db.dossier.count({ where: { organization: { slug: "demo" } } })).toBeGreaterThan(0);
  });

  it("createTestMandant crée un mandant avec adresse et une convention valide", async () => {
    const org = await createTestOrg();
    const { mandant, convention } = await createTestMandant(org.id);
    expect(mandant.postalCode).toBe("75001");
    expect(convention.debtorScope).toBe("MIXED");
    expect(convention.oneDossierPerClaim).toBe(false);
    await db.dossierCounter.create({ data: { organizationId: org.id, year: 2026, last: 3 } });
    await cleanupTestData();
    expect(await db.mandant.count({ where: { organizationId: org.id } })).toBe(0);
    expect(await db.dossierCounter.count({ where: { organizationId: org.id } })).toBe(0);
  });
});
