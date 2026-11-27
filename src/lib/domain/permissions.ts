export type Role = "OWNER" | "ADMIN" | "MANAGER" | "AGENT" | "ACCOUNTANT" | "VIEWER";

export type Action =
  | "dossier.read" | "dossier.write" | "dossier.approve"
  | "mandant.read" | "mandant.write"
  | "funds.read" | "funds.write"
  | "org.settings" | "org.members" | "org.billing";

const MATRIX: Record<Role, Action[]> = {
  OWNER: ["dossier.read", "dossier.write", "dossier.approve", "mandant.read", "mandant.write", "funds.read", "funds.write", "org.settings", "org.members", "org.billing"],
  ADMIN: ["dossier.read", "dossier.write", "dossier.approve", "mandant.read", "mandant.write", "funds.read", "funds.write", "org.settings", "org.members"],
  MANAGER: ["dossier.read", "dossier.write", "dossier.approve", "mandant.read", "mandant.write", "funds.read"],
  AGENT: ["dossier.read", "dossier.write", "mandant.read"],
  ACCOUNTANT: ["dossier.read", "mandant.read", "funds.read", "funds.write"],
  VIEWER: ["dossier.read", "mandant.read", "funds.read"],
};

/** Point unique de décision des autorisations (vérifié côté serveur). */
export function can(role: Role, action: Action): boolean {
  return MATRIX[role].includes(action);
}
