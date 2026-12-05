import { describe, expect, it } from "vitest";
import {
  canManageRole,
  checkPassword,
  generateBackupCodes,
  normalizeBackupCode,
  normalizeEmail,
  clientIpFromForwardedFor,
  ipRateLimitKey,
  parseIp,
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
  it("limites de longueur : 11 refusé, 12 accepté", () => {
    expect(checkPassword("Zq7-Wk2-Pv9", "a@x.fr").ok).toBe(false);
    expect(checkPassword("Zq7-Wk2-Pv9x", "a@x.fr")).toEqual({ ok: true });
  });
  it("au plus 72 octets UTF-8 (limite de bcrypt) : 72 accepté, 73, 128 et 129 refusés", () => {
    const base = "Zq7-Wk2-Pv9x";
    const ofLength = (n: number) => base.repeat(11).slice(0, n);
    expect(checkPassword(ofLength(72), "a@x.fr")).toEqual({ ok: true });
    for (const n of [73, 128, 129]) {
      const r = checkPassword(ofLength(n), "a@x.fr");
      expect(r.ok, String(n)).toBe(false);
      if (!r.ok) expect(r.reason).toContain("72 octets au plus");
    }
  });
  it("un caractère accentué compte pour 2 octets", () => {
    expect(checkPassword(`${"é".repeat(30)}Zq7-Wk2-Pv9x`, "a@x.fr")).toEqual({ ok: true }); // 60 + 12 = 72 octets
    expect(checkPassword(`${"é".repeat(31)}Zq7-Wk2-Pv9x`, "a@x.fr").ok).toBe(false); // 74 octets, 43 caractères
  });
  it("€ (3 octets) et emoji (4 octets) : la limite est en octets, le message le dit", () => {
    expect(checkPassword(`${"€".repeat(20)}Zq7-Wk2-Pv9x`, "a@x.fr")).toEqual({ ok: true }); // 60 + 12 = 72
    const euro = checkPassword(`${"€".repeat(21)}Zq7-Wk2-Pv9x`, "a@x.fr"); // 75 octets, 33 caractères
    expect(euro.ok).toBe(false);
    if (!euro.ok) expect(euro.reason).toMatch(/octets.*€.*emoji/);
    expect(checkPassword(`${"🔒".repeat(15)}Zq7-Wk2-Pv9x`, "a@x.fr")).toEqual({ ok: true }); // 60 + 12 = 72
    expect(checkPassword(`${"🔒".repeat(16)}Zq7-Wk2-Pv9x`, "a@x.fr").ok).toBe(false); // 76 octets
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

describe("parseIp", () => {
  it("garde une IPv4 ou une IPv6, sans espaces", () => {
    expect(parseIp(" 203.0.113.7 ")).toBe("203.0.113.7");
    expect(parseIp("2001:db8::1")).toBe("2001:db8::1");
    expect(parseIp("::ffff:192.0.2.128")).toBe("::ffff:192.0.2.128");
    expect(parseIp("::1")).toBe("::1");
    expect(parseIp("1:2:3:4:5:6:7:8")).toBe("1:2:3:4:5:6:7:8");
  });

  it("rejette une valeur absente, vide ou qui n'a pas la forme d'une adresse IP", () => {
    const bad = [null, undefined, "", " ", "unknown", "evil.example", "1.2.3.4<script>", "1.2.3", "1.2.3.4.5", "abc",
      "256.1.1.1", "1:2:3:4:5:6:7:8:9", "1::2::3", ":1", "12345::1", "::ffff:1.2.3.999", "[2001:db8::1]:443"];
    for (const raw of bad) expect(parseIp(raw), String(raw)).toBeUndefined();
  });

  it("rejette une valeur de plus de 45 caractères", () => {
    expect(parseIp("1:".repeat(23) + "1")).toBeUndefined();
  });
});

describe("clientIpFromForwardedFor", () => {
  it("0 proxy de confiance (défaut) : l'en-tête est ignoré", () => {
    expect(clientIpFromForwardedFor("203.0.113.7", 0)).toBeUndefined();
    expect(clientIpFromForwardedFor("198.51.100.1, 203.0.113.7", 0)).toBeUndefined();
  });

  it("1 proxy : le dernier élément (ajouté par le proxy), pas celui fourni par le client", () => {
    expect(clientIpFromForwardedFor("6.6.6.6, 203.0.113.7", 1)).toBe("203.0.113.7");
    expect(clientIpFromForwardedFor("203.0.113.7", 1)).toBe("203.0.113.7");
    expect(clientIpFromForwardedFor(" 2001:db8::1 ", 1)).toBe("2001:db8::1");
  });

  it("2 proxys : l'avant-dernier élément", () => {
    expect(clientIpFromForwardedFor("6.6.6.6, 203.0.113.7, 10.0.0.2", 2)).toBe("203.0.113.7");
  });

  it("chaîne plus courte que le nombre de proxys, en-tête absent ou élément invalide : IP inconnue", () => {
    expect(clientIpFromForwardedFor("203.0.113.7", 2)).toBeUndefined();
    expect(clientIpFromForwardedFor(null, 1)).toBeUndefined();
    expect(clientIpFromForwardedFor(undefined, 1)).toBeUndefined();
    expect(clientIpFromForwardedFor("", 1)).toBeUndefined();
    expect(clientIpFromForwardedFor("203.0.113.7, unknown", 1)).toBeUndefined();
    expect(clientIpFromForwardedFor("203.0.113.7, ", 1)).toBeUndefined();
  });

  it("nombre de proxys invalide : IP inconnue", () => {
    expect(clientIpFromForwardedFor("203.0.113.7", -1)).toBeUndefined();
    expect(clientIpFromForwardedFor("203.0.113.7", 1.5)).toBeUndefined();
    expect(clientIpFromForwardedFor("203.0.113.7", Number.NaN)).toBeUndefined();
  });
});

describe("ipRateLimitKey", () => {
  it("IPv4 telle quelle", () => {
    expect(ipRateLimitKey("203.0.113.7")).toBe("203.0.113.7");
  });

  it("IPv6 agrégée au préfixe /64", () => {
    expect(ipRateLimitKey("2001:db8:1:2:aaaa:bbbb:cccc:dddd")).toBe("2001:db8:1:2::/64");
    expect(ipRateLimitKey("2001:0DB8:0001:0002::1")).toBe("2001:db8:1:2::/64");
    expect(ipRateLimitKey("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(ipRateLimitKey("2001:db8::ffff")).toBe(ipRateLimitKey("2001:db8::1"));
    expect(ipRateLimitKey("2001:db8:0:1::1")).not.toBe(ipRateLimitKey("2001:db8::1"));
  });

  it("IPv4 encapsulée dans une IPv6 : même clé que l'IPv4", () => {
    expect(ipRateLimitKey("::ffff:192.0.2.128")).toBe("192.0.2.128");
    expect(ipRateLimitKey("::ffff:c000:280")).toBe("192.0.2.128");
  });
});
