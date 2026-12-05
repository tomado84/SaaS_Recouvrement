import "dotenv/config";
import { afterAll, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { db } from "@/lib/server/db";
import {
  LIMITS,
  hitRateLimit,
  isRateLimited,
  PURGE_AFTER_MS,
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

  it("purgeExpiredRateLimits supprime les lignes de plus de 2 h seulement (à la milliseconde près)", async () => {
    const old = newKey();
    const justOld = newKey();
    const edge = newKey();
    const recent = newKey();
    const base = new Date();
    await hitRateLimit(old, 5, 900, new Date(base.getTime() - 3 * 3600_000));
    await hitRateLimit(justOld, 5, 900, new Date(base.getTime() - PURGE_AFTER_MS - 1));
    await hitRateLimit(edge, 5, 900, new Date(base.getTime() - PURGE_AFTER_MS));
    await hitRateLimit(recent, 5, 900, new Date(base.getTime() - 3600_000));
    await purgeExpiredRateLimits(base);
    const rows = await db.$queryRaw<{ key: string }[]>`SELECT "key" FROM "RateLimit" WHERE "key" IN (${old}, ${justOld}, ${edge}, ${recent})`;
    expect(rows.map((r) => r.key).sort()).toEqual([edge, recent].sort());
  });

  it("la purge (2 h) ne supprime jamais une fenêtre encore en cours", () => {
    const longest = Math.max(...Object.values(LIMITS).map(([, w]) => w));
    expect(PURGE_AFTER_MS).toBe(2 * 3600_000);
    expect(PURGE_AFTER_MS).toBeGreaterThanOrEqual(longest * 1000);
  });

  it("l'heure stockée est l'UTC de l'instant passé (aller-retour exact)", async () => {
    const key = newKey();
    const at = new Date(Date.UTC(2026, 0, 15, 23, 30, 45, 123));
    await hitRateLimit(key, 5, 900, at);
    const row = await db.rateLimit.findUniqueOrThrow({ where: { key } });
    expect(row.windowStart.toISOString()).toBe(at.toISOString());
    const text = await db.$queryRaw<{ t: string }[]>`SELECT "windowStart"::text AS t FROM "RateLimit" WHERE "key" = ${key}`;
    expect(text[0].t).toBe("2026-01-15 23:30:45.123");
  });

  it("un échec de la purge est journalisé (console.error) sans faire échouer la tentative", async () => {
    const random = vi.spyOn(Math, "random").mockReturnValue(0);
    const exec = vi.spyOn(db, "$executeRaw").mockRejectedValue(new Error("purge en échec"));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const r = await hitRateLimit(newKey(), 5, 900);
      expect(r.allowed).toBe(true);
      expect(exec).toHaveBeenCalled();
      expect(error).toHaveBeenCalledWith(expect.stringContaining("purge"), expect.any(Error));
    } finally {
      random.mockRestore();
      exec.mockRestore();
      error.mockRestore();
    }
  });

  it("expose les limites prévues", () => {
    expect(LIMITS.loginEmail).toEqual([5, 900]);
    expect(LIMITS.mfaUser).toEqual([10, 3600]);
  });
});
