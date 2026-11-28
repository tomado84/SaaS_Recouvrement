import "dotenv/config";
import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import type { Organization, User } from "@/generated/prisma/client";
import type { Role } from "@/lib/domain/permissions";
import { db } from "@/lib/server/db";
import { encrypt } from "@/lib/server/crypto";
import { generateTotpSecret } from "@/lib/server/auth/totp";

const rnd = () => randomBytes(6).toString("hex");

export const DEFAULT_TEST_PASSWORD = "Cheval-Agrafe-Batterie-9";

export async function createTestOrg(): Promise<Organization> {
  const id = rnd();
  return db.organization.create({ data: { name: `Agence test ${id}`, slug: `test-${id}` } });
}

export async function createTestUser(
  opts: { orgId?: string; role?: Role; withTotp?: boolean; password?: string } = {},
): Promise<{ user: User; password: string; totpSecret?: string }> {
  const password = opts.password ?? DEFAULT_TEST_PASSWORD;
  const totpSecret = opts.withTotp ? generateTotpSecret() : undefined;
  const user = await db.user.create({
    data: {
      email: `${rnd()}@test.invalid`,
      name: "Utilisateur test",
      passwordHash: await bcrypt.hash(password, 4), // coût bas : données de test
      ...(totpSecret && { totpSecretEnc: encrypt(totpSecret), totpEnabledAt: new Date() }),
      ...(opts.orgId && { memberships: { create: { organizationId: opts.orgId, role: opts.role ?? "AGENT" } } }),
    },
  });
  return { user, password, totpSecret };
}

/** Supprime les organisations `test-*` et les utilisateurs `@test.invalid` avec leurs dépendances. */
export async function cleanupTestData(): Promise<void> {
  const orgIds = (await db.organization.findMany({ where: { slug: { startsWith: "test-" } }, select: { id: true } })).map((o) => o.id);
  const userIds = (await db.user.findMany({ where: { email: { endsWith: "@test.invalid" } }, select: { id: true } })).map((u) => u.id);

  const inOrg = { in: orgIds };

  await db.$transaction([
    // Métier, dans l'ordre des clés étrangères (comme le seed)
    db.allocation.deleteMany({ where: { OR: [{ transaction: { organizationId: inOrg } }, { claimLine: { claim: { organizationId: inOrg } } }] } }),
    db.bankTransaction.deleteMany({ where: { organizationId: inOrg } }),
    db.bankAccount.deleteMany({ where: { organizationId: inOrg } }),
    db.remittance.deleteMany({ where: { organizationId: inOrg } }),
    db.dossierEvent.deleteMany({ where: { organizationId: inOrg } }),
    db.paymentPromise.deleteMany({ where: { dossier: { organizationId: inOrg } } }),
    db.dispute.deleteMany({ where: { dossier: { organizationId: inOrg } } }),
    db.claimLine.deleteMany({ where: { claim: { organizationId: inOrg } } }),
    db.claim.deleteMany({ where: { organizationId: inOrg } }),
    db.dossier.deleteMany({ where: { organizationId: inOrg } }),
    db.debtor.deleteMany({ where: { organizationId: inOrg } }),
    db.convention.deleteMany({ where: { organizationId: inOrg } }),
    db.mandant.deleteMany({ where: { organizationId: inOrg } }),
    db.securityEvent.deleteMany({ where: { userId: { in: userIds } } }),
    db.auditLog.deleteMany({ where: { OR: [{ organizationId: { in: orgIds } }, { userId: { in: userIds } }] } }),
    db.invitation.deleteMany({ where: { OR: [{ organizationId: { in: orgIds } }, { invitedById: { in: userIds } }, { email: { endsWith: "@test.invalid" } }] } }),
    db.session.deleteMany({ where: { userId: { in: userIds } } }),
    db.passwordResetToken.deleteMany({ where: { userId: { in: userIds } } }),
    db.backupCode.deleteMany({ where: { userId: { in: userIds } } }),
    db.membership.deleteMany({ where: { OR: [{ organizationId: { in: orgIds } }, { userId: { in: userIds } }] } }),
    db.rateLimit.deleteMany({ where: { OR: [{ key: { contains: "@test.invalid" } }, { key: { in: userIds.flatMap((id) => [`mfa:user:${id}`, `pwchange:user:${id}`]) } }] } }),
    db.user.deleteMany({ where: { id: { in: userIds } } }),
    db.organization.deleteMany({ where: { id: { in: orgIds } } }),
  ]);
}
