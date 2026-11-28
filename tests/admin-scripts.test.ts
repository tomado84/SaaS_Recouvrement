import "dotenv/config";
import { afterAll, describe, expect, it } from "vitest";
import { db } from "@/lib/server/db";
import { createSessionRecord, findSession } from "@/lib/server/auth/sessions";
import { hitRateLimit, LIMITS } from "@/lib/server/auth/rate-limit";
import { checkCredentials } from "@/lib/server/auth/login";
import { disableAccount, enableAccount, resetMfaByEmail } from "@/lib/server/auth/admin-accounts";
import { cleanupTestData, createTestUser } from "./helpers/factories";

const hasDb = !!process.env.DATABASE_URL;
const GENERIC = "Email ou mot de passe invalide.";
let n = 0;
const meta = () => ({ ip: `10.77.${Math.floor(n / 250)}.${(n++ % 250) + 1}`, userAgent: "vitest" });

async function sessionToken(userId: string) {
  const { token } = await createSessionRecord(userId, {});
  return token;
}

describe.skipIf(!hasDb)("scripts d'administration des comptes", () => {
  afterAll(async () => {
    await db.rateLimit.deleteMany({ where: { key: { startsWith: "login:ip:10.77." } } });
    await cleanupTestData();
    await db.$disconnect();
  });

  it("disableAccount : sessions révoquées, connexion refusée (message générique), événement journalisé", async () => {
    const { user, password } = await createTestUser({ withTotp: true });
    const token = await sessionToken(user.id);
    expect(await findSession(token)).not.toBeNull();

    expect(await disableAccount(`  ${user.email.toUpperCase()} `)).toBe(true);

    expect(await findSession(token)).toBeNull();
    expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).disabledAt).not.toBeNull();
    expect(await checkCredentials(user.email, password, meta())).toEqual({ ok: false, error: GENERIC });
    expect(await db.securityEvent.count({ where: { userId: user.id, type: "ACCOUNT_DISABLED" } })).toBe(1);
  });

  it("disableAccount conserve la date d'une désactivation antérieure", async () => {
    const { user } = await createTestUser();
    const earlier = new Date("2026-01-01T00:00:00Z");
    await db.user.update({ where: { id: user.id }, data: { disabledAt: earlier } });
    expect(await disableAccount(user.email)).toBe(true);
    expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).disabledAt).toEqual(earlier);
  });

  it("disableAccount / enableAccount / resetMfaByEmail : email inconnu → false", async () => {
    const unknown = "personne-introuvable@test.invalid";
    expect(await disableAccount(unknown)).toBe(false);
    expect(await enableAccount(unknown)).toBe(false);
    expect(await resetMfaByEmail(unknown)).toBe(false);
  });

  it("enableAccount : connexion de nouveau possible, compteur d'échecs remis à zéro, événement journalisé", async () => {
    const { user, password } = await createTestUser();
    await disableAccount(user.email);
    const [limit, window] = LIMITS.loginEmail;
    for (let i = 0; i < 3; i++) await hitRateLimit(`login:email:${user.email}`, limit, window);

    expect(await enableAccount(`  ${user.email.toUpperCase()} `)).toBe(true);

    expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).disabledAt).toBeNull();
    expect(await db.rateLimit.findUnique({ where: { key: `login:email:${user.email}` } })).toBeNull();
    expect(await checkCredentials(user.email, password, meta())).toMatchObject({ ok: true, userId: user.id });
    expect(await db.securityEvent.count({ where: { userId: user.id, type: "ACCOUNT_ENABLED" } })).toBe(1);
  });

  it("resetMfaByEmail : 2FA effacée, codes de secours supprimés, sessions révoquées, réenrôlement exigé", async () => {
    const { user, password } = await createTestUser({ withTotp: true });
    await db.user.update({ where: { id: user.id }, data: { totpLastStep: 123 } });
    await db.backupCode.create({ data: { userId: user.id, codeHash: "h".repeat(64) } });
    const token = await sessionToken(user.id);

    expect(await resetMfaByEmail(user.email.toUpperCase())).toBe(true);

    const after = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(after).toMatchObject({ totpSecretEnc: null, totpEnabledAt: null, totpLastStep: null });
    expect(await db.backupCode.count({ where: { userId: user.id } })).toBe(0);
    expect(await findSession(token)).toBeNull();
    const ev = await db.securityEvent.findFirstOrThrow({ where: { userId: user.id, type: "MFA_RESET" } });
    expect(ev.metadata).toEqual({ by: "operator" });
    expect(await checkCredentials(user.email, password, meta())).toMatchObject({ ok: true, needsEnrollment: true });
  });
});
