import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Server actions de connexion (`src/app/actions/auth.ts`), sans base : la session et le parcours de
 * connexion sont simulés pour provoquer l'échec du renouvellement de session (`completeMfa`).
 */
const state = vi.hoisted(() => ({
  session: null as { sessionId: string; userId: string; mfaVerified: boolean } | null,
  completeMfaError: null as Error | null,
  completeMfaCalls: 0,
}));

vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));
vi.mock("@/lib/server/session", () => ({
  readSession: async () => state.session,
  getClientMeta: async () => ({}),
  startSession: async () => {},
  endSession: async () => {},
  completeMfa: async () => {
    state.completeMfaCalls++;
    if (state.completeMfaError) throw state.completeMfaError;
  },
}));
vi.mock("@/lib/server/auth/sessions", () => ({ revokeSession: async () => {} }));
vi.mock("@/lib/server/auth/login", () => ({
  LOGIN_ERROR: "Email ou mot de passe invalide.",
  checkCredentials: async () => ({ ok: false, error: "x" }),
  verifySecondFactor: async () => ({ ok: true }),
  confirmEnrollment: async () => ({ ok: true, backupCodes: ["aaaaa-bbbbb", "ccccc-ddddd"] }),
}));

const { confirmEnroll, submitMfa } = await import("@/app/actions/auth");

function form(values: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(values)) fd.set(k, v);
  return fd;
}

beforeEach(() => {
  state.session = { sessionId: "s1", userId: "u1", mfaVerified: false };
  state.completeMfaError = null;
  state.completeMfaCalls = 0;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("submitMfa", () => {
  it("code valide : session renouvelée puis redirection", async () => {
    await expect(submitMfa(undefined, form({ code: "123456" }))).rejects.toThrow("REDIRECT:/app");
    expect(state.completeMfaCalls).toBe(1);
  });

  it("échec du renouvellement de session : message d'erreur, pas d'exception (pas de 500)", async () => {
    state.completeMfaError = new Error("Session invalide");
    const r = await submitMfa(undefined, form({ code: "123456" }));
    expect(r?.error).toMatch(/session/i);
    expect(console.error).toHaveBeenCalled();
  });
});

describe("confirmEnroll", () => {
  it("enrôlement validé : codes de secours renvoyés", async () => {
    const r = await confirmEnroll(undefined, form({ code: "123456" }));
    expect(r).toEqual({ backupCodes: ["aaaaa-bbbbb", "ccccc-ddddd"] });
    expect(state.completeMfaCalls).toBe(1);
  });

  it("enrôlement validé mais renouvellement de session en échec : codes affichés malgré tout, avec un avertissement", async () => {
    state.completeMfaError = new Error("Session invalide");
    const r = await confirmEnroll(undefined, form({ code: "123456" }));
    expect(r?.backupCodes).toEqual(["aaaaa-bbbbb", "ccccc-ddddd"]);
    expect(r?.warning).toBeTruthy();
    expect(r?.error).toBeUndefined();
  });
});
