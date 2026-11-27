import "dotenv/config";
import { afterAll, describe, expect, it } from "vitest";
import { db } from "@/lib/server/db";
import { decrypt } from "@/lib/server/crypto";
import { cleanupTestData, createTestOrg, createTestUser } from "./helpers/factories";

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
});
