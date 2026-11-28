import { describe, expect, it } from "vitest";
import {
  canManageRole,
  checkPassword,
  generateBackupCodes,
  normalizeBackupCode,
  normalizeEmail,
  normalizeIp,
  safeNextPath,
  wouldLeaveNoOwner,
} from "./auth-rules";

describe("normalizeEmail", () => {
  it("retire les espaces et passe en minuscules", () => {
    expect(normalizeEmail("  Dirigeant@Exemple.FR ")).toBe("dirigeant@exemple.fr");
  });
});

describe("checkPassword", () => {
  it("refuse un mot de passe trop court", () => {
    const r = checkPassword("court", "a@x.fr");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain("12 caractères");
  });
  it("refuse plus de 128 caractères", () => {
    expect(checkPassword("a1B-".repeat(33), "a@x.fr").ok).toBe(false);
    expect(checkPassword("x".repeat(129), "a@x.fr").ok).toBe(false);
  });
  it("refuse un mot de passe courant", () => {
    expect(checkPassword("motdepasse123", "a@x.fr").ok).toBe(false);
    expect(checkPassword("MotDePasse123", "a@x.fr").ok).toBe(false);
  });
  it("refuse la partie locale de l'email", () => {
    expect(checkPassword("jean.dupont-2026!", "jean.dupont@x.fr").ok).toBe(false);
    expect(checkPassword("JeanDupont-2026!", "Jean.Dupont@x.fr").ok).toBe(false);
  });
  it("accepte un bon mot de passe", () => {
    expect(checkPassword("Cheval-Agrafe-Batterie-9", "jean.dupont@x.fr")).toEqual({ ok: true });
  });
});

describe("canManageRole", () => {
  it("applique la hiérarchie", () => {
    expect(canManageRole("ADMIN", "OWNER")).toBe(false);
    expect(canManageRole("ADMIN", "ADMIN")).toBe(false);
    expect(canManageRole("ADMIN", "AGENT")).toBe(true);
    expect(canManageRole("OWNER", "ADMIN")).toBe(true);
    expect(canManageRole("OWNER", "OWNER")).toBe(true);
    expect(canManageRole("MANAGER", "VIEWER")).toBe(false);
  });
});

describe("wouldLeaveNoOwner", () => {
  const one = [{ userId: "u1", role: "OWNER" as const }, { userId: "u2", role: "ADMIN" as const }];
  it("détecte la rétrogradation du seul propriétaire", () => {
    expect(wouldLeaveNoOwner(one, { userId: "u1", newRole: "ADMIN" })).toBe(true);
  });
  it("détecte le retrait du seul propriétaire", () => {
    expect(wouldLeaveNoOwner(one, { userId: "u1", newRole: null })).toBe(true);
  });
  it("autorise avec deux propriétaires", () => {
    const two = [{ userId: "u1", role: "OWNER" as const }, { userId: "u2", role: "OWNER" as const }];
    expect(wouldLeaveNoOwner(two, { userId: "u1", newRole: "ADMIN" })).toBe(false);
  });
});

describe("codes de secours", () => {
  it("génère 10 codes uniques au bon format", () => {
    const codes = generateBackupCodes();
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    for (const c of codes) expect(c).toMatch(/^[a-hj-km-np-z2-9]{5}-[a-hj-km-np-z2-9]{5}$/);
  });
  it("normalise la saisie", () => {
    expect(normalizeBackupCode(" ABCDE fghjk ")).toBe("abcde-fghjk");
    expect(normalizeBackupCode("abcde-fghjk")).toBe("abcde-fghjk");
  });
});

describe("safeNextPath", () => {
  it("accepte un chemin relatif à l'application", () => {
    expect(safeNextPath("/invitation/abc")).toBe("/invitation/abc");
    expect(safeNextPath("/app/demo?onglet=1")).toBe("/app/demo?onglet=1");
  });
  it("refuse les redirections ouvertes", () => {
    for (const raw of ["//evil.com", "/\\evil.com", "https://evil.com", "evil.com", "javascript:alert(1)", "/\t/evil.com", "/\n/evil.com", "/ok\\..\\evil"]) {
      expect(safeNextPath(raw)).toBeNull();
    }
  });
  it("refuse les valeurs vides, non textuelles ou trop longues", () => {
    expect(safeNextPath("")).toBeNull();
    expect(safeNextPath(null)).toBeNull();
    expect(safeNextPath(undefined)).toBeNull();
    expect(safeNextPath(["/app"])).toBeNull();
    expect(safeNextPath(`/${"a".repeat(199)}`)).toBe(`/${"a".repeat(199)}`);
    expect(safeNextPath(`/${"a".repeat(200)}`)).toBeNull();
  });
});

describe("normalizeIp", () => {
  it("garde le premier élément de X-Forwarded-For, sans espaces", () => {
    expect(normalizeIp(" 203.0.113.7 , 10.0.0.1")).toBe("203.0.113.7");
    expect(normalizeIp("2001:db8::1")).toBe("2001:db8::1");
    expect(normalizeIp("::ffff:192.0.2.128")).toBe("::ffff:192.0.2.128");
  });

  it("rejette une valeur absente, vide ou qui n'a pas la forme d'une adresse IP", () => {
    for (const raw of [null, undefined, "", " , 10.0.0.1", "unknown", "evil.example", "1.2.3.4<script>", "1.2.3", "1.2.3.4.5", "abc"]) {
      expect(normalizeIp(raw), String(raw)).toBeUndefined();
    }
  });

  it("rejette une valeur de plus de 45 caractères", () => {
    expect(normalizeIp("1:".repeat(23) + "1")).toBeUndefined();
  });
});
