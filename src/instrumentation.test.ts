import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { register } from "./instrumentation";

const GOOD_KEY = Buffer.alloc(32, 7).toString("base64");

beforeEach(() => {
  vi.stubEnv("NEXT_RUNTIME", "nodejs");
  vi.stubEnv("NEXT_PHASE", "");
  vi.stubEnv("ENCRYPTION_KEY", GOOD_KEY);
  vi.stubEnv("APP_URL", "http://localhost:3000");
  vi.stubEnv("BREVO_API_KEY", "");
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("TRUSTED_PROXY_HOPS", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("instrumentation : contrôle de l'environnement au démarrage", () => {
  it("passe avec une configuration valide", async () => {
    await expect(register()).resolves.toBeUndefined();
  });

  it("refuse une ENCRYPTION_KEY invalide", async () => {
    vi.stubEnv("ENCRYPTION_KEY", "trop-court");
    await expect(register()).rejects.toThrow("ENCRYPTION_KEY manquante ou invalide");
  });

  it("refuse une ENCRYPTION_KEY absente", async () => {
    vi.stubEnv("ENCRYPTION_KEY", "");
    await expect(register()).rejects.toThrow("ENCRYPTION_KEY manquante ou invalide");
  });

  it("en production : APP_URL et BREVO_API_KEY obligatoires", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("APP_URL", "https://app.exemple.fr");
    await expect(register()).rejects.toThrow("BREVO_API_KEY manquante en production");
    vi.stubEnv("BREVO_API_KEY", "xkeysib-test");
    vi.stubEnv("APP_URL", "");
    await expect(register()).rejects.toThrow("APP_URL manquante en production");
    vi.stubEnv("APP_URL", "https://app.exemple.fr");
    await expect(register()).rejects.toThrow("TRUSTED_PROXY_HOPS manquante en production");
    vi.stubEnv("TRUSTED_PROXY_HOPS", "  ");
    await expect(register()).rejects.toThrow("TRUSTED_PROXY_HOPS manquante en production");
    vi.stubEnv("TRUSTED_PROXY_HOPS", "0");
    await expect(register()).resolves.toBeUndefined();
    vi.stubEnv("TRUSTED_PROXY_HOPS", "1");
    await expect(register()).resolves.toBeUndefined();
  });

  it("TRUSTED_PROXY_HOPS : entier positif ou nul, absent accepté hors production (0)", async () => {
    for (const ok of ["", "0", "1", "2"]) {
      vi.stubEnv("TRUSTED_PROXY_HOPS", ok);
      await expect(register(), ok).resolves.toBeUndefined();
    }
    for (const bad of ["-1", "1.5", "un", "1 2", "999"]) {
      vi.stubEnv("TRUSTED_PROXY_HOPS", bad);
      await expect(register(), bad).rejects.toThrow("TRUSTED_PROXY_HOPS invalide");
    }
  });

  it("ne contrôle rien hors du runtime Node.js ni pendant next build", async () => {
    vi.stubEnv("ENCRYPTION_KEY", "");
    vi.stubEnv("NEXT_RUNTIME", "edge");
    await expect(register()).resolves.toBeUndefined();
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("NEXT_PHASE", "phase-production-build");
    await expect(register()).resolves.toBeUndefined();
  });
});
