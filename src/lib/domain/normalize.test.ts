import { describe, expect, it } from "vitest";
import {
  addressKey,
  formatDateOnly,
  isPostalAddressComplete,
  normalizeName,
  normalizePhone,
  normalizeRefKey,
  normalizeSiren,
  parseAmountCents,
  parseDateOnly,
  todayInParis,
  type PostalAddress,
} from "./normalize";

describe("parseAmountCents", () => {
  it.each([
    ["1 234,56", 123456],
    ["1 234,56", 123456],
    ["1 234,56", 123456],
    ["1234.56", 123456],
    ["1234,5", 123450],
    ["1234", 123400],
    ["0", 0],
    ["1 234 567,00", 123456700],
  ])("accepte %j", (input, cents) => {
    expect(parseAmountCents(input)).toEqual({ ok: true, cents });
  });

  it.each(["1.234,56", "12,345", "-5", "abc", "", "1,2,3", "12 34"])("refuse %j", (input) => {
    expect(parseAmountCents(input).ok).toBe(false);
  });

  it("plafonne à 2 147 483 647 centimes (entier 32 bits en base)", () => {
    expect(parseAmountCents("21 474 836,47")).toEqual({ ok: true, cents: 2_147_483_647 });
    expect(parseAmountCents("21 474 836,48")).toEqual({ ok: false, reason: "Montant trop élevé." });
    expect(parseAmountCents("999999999999")).toEqual({ ok: false, reason: "Montant trop élevé." });
  });
});

describe("todayInParis", () => {
  it("jour calendaire de Paris (AAAA-MM-JJ), heure d'hiver et d'été", () => {
    expect(todayInParis(new Date("2026-11-28T22:59:59Z"))).toBe("2026-11-28");
    expect(todayInParis(new Date("2026-11-28T23:00:00Z"))).toBe("2026-11-29"); // minuit à Paris (UTC+1)
    expect(todayInParis(new Date("2026-07-14T21:30:00Z"))).toBe("2026-07-14");
    expect(todayInParis(new Date("2026-07-14T22:00:00Z"))).toBe("2026-07-15"); // UTC+2
  });
});

describe("dates", () => {
  it("parse AAAA-MM-JJ à minuit UTC", () => {
    expect(parseDateOnly("2025-01-01")?.toISOString()).toBe("2025-01-01T00:00:00.000Z");
  });
  it("refuse les dates impossibles ou d'un autre format", () => {
    expect(parseDateOnly("2025-02-31")).toBeNull();
    expect(parseDateOnly("01/01/2025")).toBeNull();
  });
  it("formate en jj/mm/aaaa", () => {
    expect(formatDateOnly(parseDateOnly("2025-01-01")!)).toBe("01/01/2025");
  });
});

describe("normalisations", () => {
  it("normalizeRefKey", () => {
    expect(normalizeRefKey(" cli-0042 ")).toBe("CLI-0042");
    expect(normalizeRefKey("a b-c")).toBe("AB-C");
    expect(normalizeRefKey("  ")).toBeNull();
  });
  it("normalizeSiren", () => {
    expect(normalizeSiren("123 456 789")).toBe("123456789");
  });
  it("normalizeName", () => {
    expect(normalizeName("  Élodie  DUPONT-Martin ")).toBe("elodie dupont martin");
  });
  it("normalizePhone", () => {
    expect(normalizePhone("+33 6 12 34 56 78")).toBe("0612345678");
    expect(normalizePhone("0033612345678")).toBe("0612345678");
  });
});

describe("adresse postale", () => {
  const base: PostalAddress = {
    addressLine1: "1 rue A",
    addressLine2: null,
    postalCode: "75001",
    city: "Paris",
    country: "FR",
  };
  it("complète", () => {
    expect(isPostalAddressComplete(base)).toBe(true);
  });
  it("incomplète sans ville", () => {
    expect(isPostalAddressComplete({ ...base, city: null })).toBe(false);
  });
  it("code postal FR invalide", () => {
    expect(isPostalAddressComplete({ ...base, postalCode: "7501" })).toBe(false);
  });
  it("code postal étranger libre", () => {
    expect(isPostalAddressComplete({ ...base, postalCode: "1000", country: "BE" })).toBe(true);
  });
  it("addressKey", () => {
    expect(addressKey({ ...base, addressLine1: "1 Rue  À" })).toBe("1 rue a|75001");
    expect(addressKey({ ...base, city: "" })).toBeNull();
  });
});
