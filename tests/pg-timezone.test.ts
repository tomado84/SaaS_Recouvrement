import "dotenv/config";
import { randomBytes } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { db } from "@/lib/server/db";

const hasDb = !!process.env.DATABASE_URL;

describe.skipIf(!hasDb)("session PostgreSQL en UTC", () => {
  afterAll(async () => {
    await db.$disconnect();
  });

  it("le fuseau de la session est UTC", async () => {
    const rows = await db.$queryRaw<{ tz: string }[]>`SELECT current_setting('TimeZone') AS tz`;
    expect(rows[0].tz).toBe("UTC");
  });

  it("un DEFAULT CURRENT_TIMESTAMP évalué par la base donne l'heure UTC (pas de décalage)", async () => {
    const id = `tz-${randomBytes(6).toString("hex")}`;
    const before = Date.now();
    try {
      const rows = await db.$queryRaw<{ c: Date }[]>`
        INSERT INTO "SecurityEvent" ("id", "type") VALUES (${id}, 'TEST_TZ') RETURNING "createdAt" AS c`;
      expect(Math.abs(rows[0].c.getTime() - before)).toBeLessThan(60_000);
    } finally {
      await db.securityEvent.deleteMany({ where: { id } });
    }
  });
});
