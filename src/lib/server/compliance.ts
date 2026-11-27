import "server-only";
import { orgComplianceIssues } from "@/lib/domain/compliance";
import { db } from "./db";

export async function getOrgComplianceIssues(organizationId: string) {
  const org = await db.organization.findUniqueOrThrow({ where: { id: organizationId } });
  const dedicated = await db.bankAccount.count({ where: { organizationId, isDedicated: true } });
  return orgComplianceIssues({ ...org, hasDedicatedBankAccount: dedicated > 0 });
}
