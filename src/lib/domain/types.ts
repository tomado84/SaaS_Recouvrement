// Types métier indépendants de Prisma : la logique du domaine reste testable sans base.
export type DebtorType = "COMPANY" | "CONSUMER";
export type ClaimComponent =
  | "PRINCIPAL"
  | "INTEREST"
  | "PENALTY"
  | "FIXED_INDEMNITY"
  | "RECOVERY_FEE"
  | "OTHER";
