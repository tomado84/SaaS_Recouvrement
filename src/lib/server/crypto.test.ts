import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { decrypt, encrypt, generateToken, sha256 } from "./crypto";
import { getEncryptionKey } from "./env";

const TEST_KEY = Buffer.alloc(32, 9).toString("base64");
let previousKey: string | undefined;

beforeEach(() => {
  previousKey = process.env.ENCRYPTION_KEY;
  process.env.ENCRYPTION_KEY = TEST_KEY;
});

afterEach(() => {
  if (previousKey === undefined) delete process.env.ENCRYPTION_KEY;
  else process.env.ENCRYPTION_KEY = previousKey;
});

describe("crypto", () => {
  it("generateToken produit 43 caractères base64url, différents à chaque appel", () => {
    const a = generateToken();
    const b = generateToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(b).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a).not.toBe(b);
  });

  it("sha256 rend l'empreinte hexadécimale attendue", () => {
    expect(sha256("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });

  it("decrypt(encrypt(x)) rend x et deux chiffrements diffèrent", () => {
    const secret = "JBSWY3DPEHPK3PXP";
    const a = encrypt(secret);
    const b = encrypt(secret);
    expect(decrypt(a)).toBe(secret);
    expect(a).not.toBe(b);
    expect(a.split(".")).toHaveLength(3);
  });

  it("decrypt échoue si le chiffré a été modifié", () => {
    const [iv, tag, cipher] = encrypt("JBSWY3DPEHPK3PXP").split(".");
    const flipped = (cipher[0] === "A" ? "B" : "A") + cipher.slice(1);
    expect(() => decrypt([iv, tag, flipped].join("."))).toThrow();
  });

  it("decrypt refuse une étiquette d'authentification tronquée", () => {
    const [iv, tag, cipher] = encrypt("JBSWY3DPEHPK3PXP").split(".");
    const short = Buffer.from(tag, "base64url").subarray(0, 4).toString("base64url");
    expect(() => decrypt([iv, short, cipher].join("."))).toThrow("Données chiffrées invalides");
  });

  it("decrypt refuse un vecteur d'initialisation qui ne fait pas 12 octets", () => {
    const [iv, tag, cipher] = encrypt("JBSWY3DPEHPK3PXP").split(".");
    const longIv = Buffer.concat([Buffer.from(iv, "base64url"), Buffer.alloc(4)]).toString("base64url");
    expect(() => decrypt([longIv, tag, cipher].join("."))).toThrow("Données chiffrées invalides");
  });

  it("getEncryptionKey refuse une clé invalide", () => {
    process.env.ENCRYPTION_KEY = "trop-court";
    expect(() => getEncryptionKey()).toThrow(
      "ENCRYPTION_KEY manquante ou invalide (32 octets en base64)",
    );
  });

  it("getEncryptionKey exige un base64 strict de 32 octets", () => {
    expect(getEncryptionKey()).toEqual(Buffer.alloc(32, 9));
    const urlSafe = Buffer.alloc(32, 0xfb).toString("base64url"); // « - » et « _ », sans « = »
    for (const bad of [`${TEST_KEY}!!`, ` ${TEST_KEY}`, urlSafe, TEST_KEY.slice(0, -1), Buffer.alloc(33, 1).toString("base64")]) {
      process.env.ENCRYPTION_KEY = bad;
      expect(() => getEncryptionKey(), bad).toThrow("ENCRYPTION_KEY manquante ou invalide");
    }
  });
});
