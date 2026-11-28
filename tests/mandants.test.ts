import "dotenv/config";
import { afterAll, describe, expect, it } from "vitest";
import { db } from "@/lib/server/db";
import { createMandantRecord } from "@/lib/server/mandants";
import { cleanupTestData, createTestOrg } from "./helpers/factories";

const hasDb = !!process.env.DATABASE_URL;

describe.skipIf(!hasDb)("création d'un mandant", () => {
  afterAll(async () => {
    await cleanupTestData();
  });

  it("enregistre l'adresse postale du mandant avec sa première convention", async () => {
    const org = await createTestOrg();
    const mandant = await createMandantRecord(org.id, {
      name: "Mandant Adresse",
      siren: null,
      email: null,
      address: { addressLine1: "1 rue de la Paix", addressLine2: null, postalCode: "75001", city: "Paris", country: "FR" },
      convention: {
        reference: "CONV-ADR",
        signedAt: new Date("2026-01-01T00:00:00.000Z"),
        debtorScope: "MIXED",
        feeRateBps: 1500,
        remittanceDays: 30,
      },
    });

    const stored = await db.mandant.findUniqueOrThrow({ where: { id: mandant.id }, include: { conventions: true } });
    expect(stored.organizationId).toBe(org.id);
    expect(stored.addressLine1).toBe("1 rue de la Paix");
    expect(stored.postalCode).toBe("75001");
    expect(stored.city).toBe("Paris");
    expect(stored.country).toBe("FR");
    expect(stored.conventions).toHaveLength(1);
    expect(stored.conventions[0]).toMatchObject({ organizationId: org.id, reference: "CONV-ADR", feeRateBps: 1500 });
  });
});
