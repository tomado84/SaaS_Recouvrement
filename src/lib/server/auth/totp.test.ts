import { describe, expect, it } from "vitest";
import {
  currentTotp,
  generateTotpSecret,
  totpQrDataUrl,
  totpUri,
  verifyTotp,
} from "./totp";

const SECRET = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
const NOW = new Date("2026-01-15T10:00:10.000Z");
const STEP = Math.floor(NOW.getTime() / 30000);
const at = (offset: number) => new Date(NOW.getTime() + offset * 30000);

describe("totp", () => {
  it("génère un secret base32", () => {
    expect(generateTotpSecret()).toMatch(/^[A-Z2-7]{16,}$/);
  });

  it("accepte le code courant et renvoie son pas", () => {
    expect(verifyTotp(SECRET, currentTotp(SECRET, NOW), null, NOW)).toEqual({
      ok: true,
      step: STEP,
    });
  });

  it("accepte le code du pas précédent", () => {
    const r = verifyTotp(SECRET, currentTotp(SECRET, at(-1)), null, NOW);
    expect(r).toEqual({ ok: true, step: STEP - 1 });
  });

  it("accepte le code du pas suivant", () => {
    const r = verifyTotp(SECRET, currentTotp(SECRET, at(1)), null, NOW);
    expect(r).toEqual({ ok: true, step: STEP + 1 });
  });

  it("refuse un code de 2 pas avant", () => {
    expect(verifyTotp(SECRET, currentTotp(SECRET, at(-2)), null, NOW)).toEqual({
      ok: false,
    });
  });

  it("refuse le rejeu (step <= lastStep)", () => {
    const code = currentTotp(SECRET, NOW);
    expect(verifyTotp(SECRET, code, STEP, NOW)).toEqual({ ok: false });
    expect(verifyTotp(SECRET, code, STEP + 1, NOW)).toEqual({ ok: false });
    expect(verifyTotp(SECRET, code, STEP - 1, NOW)).toEqual({
      ok: true,
      step: STEP,
    });
  });

  it("normalise et refuse les formats invalides", () => {
    expect(verifyTotp(SECRET, "12345", null, NOW)).toEqual({ ok: false });
    expect(verifyTotp(SECRET, "abcdef", null, NOW)).toEqual({ ok: false });
    const code = currentTotp(SECRET, NOW);
    const spaced = ` ${code.slice(0, 3)} ${code.slice(3)} `;
    expect(verifyTotp(SECRET, spaced, null, NOW)).toEqual({
      ok: true,
      step: STEP,
    });
  });

  it("produit le vecteur connu RFC 6238 (SHA-1, 8 chiffres tronqués à 6)", () => {
    // secret ASCII "12345678901234567890" en base32, t=59 -> 94287082 -> 287082
    expect(
      currentTotp("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", new Date(59000)),
    ).toBe("287082");
  });

  it("totpUri", () => {
    const uri = totpUri(SECRET, "a@b.fr");
    expect(uri.startsWith("otpauth://totp/Mandato:")).toBe(true);
    expect(uri).toContain("issuer=Mandato");
  });

  it("totpUri : le libellé (email) est encodé, la requête reste intacte", () => {
    for (const email of ["jean+test@exemple.fr", "élodie.dupont@exemple.fr", "a&b?c#d/e@exemple.fr"]) {
      const uri = totpUri(SECRET, email);
      const url = new URL(uri);
      expect(url.protocol).toBe("otpauth:");
      const label = url.pathname.replace(/^\/\//, "").replace(/^\//, "");
      expect(label.startsWith("Mandato:")).toBe(true);
      expect(decodeURIComponent(label.slice("Mandato:".length)), email).toBe(email);
      expect(url.searchParams.get("secret")).toBe(SECRET);
      expect(url.searchParams.get("issuer")).toBe("Mandato");
      expect([...url.searchParams.keys()].sort()).toEqual(["issuer", "secret"]);
    }
    // « + » encodé (sinon lu comme une espace) et « @ » encodé.
    expect(totpUri(SECRET, "jean+test@exemple.fr")).toContain("Mandato:jean%2Btest%40exemple.fr?");
  });

  it("totpQrDataUrl", async () => {
    expect(await totpQrDataUrl(totpUri(SECRET, "a@b.fr"))).toMatch(
      /^data:image\/png;base64,/,
    );
  });
});
