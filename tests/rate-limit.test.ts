import "dotenv/config";
import { afterAll, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { db } from "@/lib/server/db";
import {
  LIMITS,
  hitRateLimit,
  isRateLimited,
  purgeExpiredRateLimits,
  resetRateLimit,
} from "@/lib/server/auth/rate-limit";

const hasDb = Boolean(process.env.DATABASE_URL);
const prefix = `test:${randomBytes(6).toString("hex")}:`;
const newKey = () => `${prefix}${randomBytes(6).toString("hex")}`;

describe.skipIf(!hasDb)("rate-limit", () => {
  afterAll(async () => {
    await db.$executeRaw`DELETE FROM "RateLimit" WHERE "key" LIKE ${prefix + "%"}`;
    await db.$disconnect();
  });

  it("autorise 5 appels puis refuse le 6e avec retryAfterSeconds > 0", async () => {
    const key = newKey();
    for (let i = 0; i < 5; i++) {
      expect((await hitRateLimit(key, 5, 900)).allowed).toBe(true);
    }
    const sixth = await hitRateLimit(key, 5, 900);
    expect(sixth.allowed).toBe(false);
    expect(sixth.retryAfterSeconds).toBeGreaterThan(0);
    expect(sixth.retryAfterSeconds).toBeLessThanOrEqual(900);
  });

  it("autorise de nouveau une fois la fenêtre échue", async () => {
    const key = newKey();
    for (let i = 0; i < 6; i++) await hitRateLimit(key, 5, 900);
    const later = new Date(Date.now() + 901_000);
    const r = await hitRateLimit(key, 5, 900, later);
    expect(r).toEqual({ allowed: true, retryAfterSeconds: 0, count: 1 });
  });

  it("20 appels concurrents avec une limite de 5 : exactement 5 autorisés", async () => {
    const key = newKey();
    const results = await Promise.all(Array.from({ length: 20 }, () => hitRateLimit(key, 5, 900)));
    expect(results.filter((r) => r.allowed)).toHaveLength(5);
  });

  it("isRateLimited est en lecture seule et reflète la limite et l'échéance", async () => {
    const key = newKey();
    expect(await isRateLimited(key, 2, 900)).toBe(false);
    await hitRateLimit(key, 2, 900);
    expect(await isRateLimited(key, 2, 900)).toBe(false);
    await hitRateLimit(key, 2, 900);
    expect(await isRateLimited(key, 2, 900)).toBe(true);
    expect(await isRateLimited(key, 2, 900)).toBe(true); // pas d'effet de bord
    expect(await isRateLimited(key, 2, 900, new Date(Date.now() + 901_000))).toBe(false);
  });

  it("resetRateLimit remet à zéro", async () => {
    const key = newKey();
    for (let i = 0; i < 6; i++) await hitRateLimit(key, 5, 900);
    expect(await isRateLimited(key, 5, 900)).toBe(true);
    await resetRateLimit(key);
    expect(await isRateLimited(key, 5, 900)).toBe(false);
    expect((await hitRateLimit(key, 5, 900)).allowed).toBe(true);
  });

  it("purgeExpiredRateLimits supprime les lignes de plus de 24 h seulement", async () => {
    const old = newKey();
    const recent = newKey();
    const base = new Date();
    await hitRateLimit(old, 5, 900, new Date(base.getTime() - 25 * 3600_000));
    await hitRateLimit(recent, 5, 900, new Date(base.getTime() - 3600_000));
    await purgeExpiredRateLimits(base);
    const rows = await db.$queryRaw<{ key: string }[]>`SELECT "key" FROM "RateLimit" WHERE "key" IN (${old}, ${recent})`;
    expect(rows.map((r) => r.key)).toEqual([recent]);
  });

  it("expose les limites prévues", () => {
    expect(LIMITS.loginEmail).toEqual([5, 900]);
    expect(LIMITS.mfaUser).toEqual([10, 3600]);
  });
});
