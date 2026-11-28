import type { Role } from "./permissions";

/** Rôles dans l'ordre décroissant des droits (listes et sélecteurs). */
export const ROLES: readonly Role[] = ["OWNER", "ADMIN", "MANAGER", "AGENT", "ACCOUNTANT", "VIEWER"];

export const ROLE_LABELS: Record<Role, string> = {
  OWNER: "Propriétaire",
  ADMIN: "Administrateur",
  MANAGER: "Responsable",
  AGENT: "Gestionnaire",
  ACCOUNTANT: "Comptable",
  VIEWER: "Lecture seule",
};

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLES as readonly string[]).includes(value);
}
