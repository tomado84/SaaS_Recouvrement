import { normalizeEmail } from "@/lib/domain/auth-rules";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "../db";
import { resetRateLimit } from "./rate-limit";
import { logSecurityEvent } from "./security-events";
import { revokeAllSessions } from "./sessions";

/**
 * Opérations sur les comptes réservées à l'exploitant (scripts `npm run compte:*`), jamais exposées
 * aux agences. `false` = aucun compte avec cet email.
 */

/** Efface le second facteur d'un compte : secret TOTP, pas anti-rejeu et codes de secours. À appeler dans une transaction. */
export async function clearUserMfa(tx: Prisma.TransactionClient, userId: string): Promise<{ email: string }> {
  const user = await tx.user.update({
    where: { id: userId },
    data: { totpSecretEnc: null, totpEnabledAt: null, totpLastStep: null },
    select: { email: true },
  });
  await tx.backupCode.deleteMany({ where: { userId } });
  return user;
}

async function findByEmail(email: string) {
  return db.user.findUnique({ where: { email: normalizeEmail(email) }, select: { id: true, email: true, disabledAt: true } });
}

export async function resetMfaByEmail(email: string): Promise<boolean> {
  const user = await findByEmail(email);
  if (!user) return false;
  await db.$transaction(async (tx) => {
    await clearUserMfa(tx, user.id);
    await revokeAllSessions(user.id, undefined, new Date(), tx);
  });
  await logSecurityEvent("MFA_RESET", { userId: user.id, metadata: { by: "operator" } });
  return true;
}

export async function disableAccount(email: string): Promise<boolean> {
  const user = await findByEmail(email);
  if (!user) return false;
  await db.$transaction(async (tx) => {
    const now = new Date();
    if (!user.disabledAt) await tx.user.update({ where: { id: user.id }, data: { disabledAt: now } });
    await revokeAllSessions(user.id, undefined, now, tx);
  });
  await logSecurityEvent("ACCOUNT_DISABLED", { userId: user.id, metadata: { by: "operator" } });
  return true;
}

export async function enableAccount(email: string): Promise<boolean> {
  const user = await findByEmail(email);
  if (!user) return false;
  await db.user.update({ where: { id: user.id }, data: { disabledAt: null } });
  await resetRateLimit(`login:email:${user.email}`);
  await logSecurityEvent("ACCOUNT_ENABLED", { userId: user.id, metadata: { by: "operator" } });
  return true;
}
