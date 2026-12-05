import type { Prisma } from "@/generated/prisma/client";
import { db } from "../db";
import type { ClientMeta } from "./sessions";

export type SecurityEventType =
  | "LOGIN_SUCCESS"
  | "LOGIN_FAILED"
  | "MFA_ENROLLED"
  | "MFA_FAILED"
  | "MFA_SUCCESS"
  | "MFA_RESET"
  | "BACKUP_CODE_USED"
  | "BACKUP_CODES_REGENERATED"
  | "PASSWORD_CHANGED"
  | "PASSWORD_RESET_REQUESTED"
  | "PASSWORD_RESET"
  | "SESSION_REVOKED"
  | "RATE_LIMITED"
  | "INVITATION_ACCEPTED"
  | "ACCOUNT_DISABLED"
  | "ACCOUNT_ENABLED";

/** Journal des événements de sécurité (hors agence : connexion, 2FA, mots de passe, sessions). */
export async function logSecurityEvent(
  type: SecurityEventType,
  data: { userId?: string; meta?: ClientMeta; metadata?: Prisma.InputJsonValue },
): Promise<void> {
  await db.securityEvent.create({
    data: {
      type,
      userId: data.userId ?? null,
      ip: data.meta?.ip ?? null,
      userAgent: data.meta?.userAgent ?? null,
      metadata: data.metadata,
    },
  });
}
