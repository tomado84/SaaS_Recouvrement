import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Page publique d'invitation : l'affichage ne consomme pas la limite `invitationIp` (réservée sur les
 * actions d'acceptation seulement). Sans base : dépendances simulées.
 */
const calls = vi.hoisted(() => ({ reserve: 0, lookup: 0 }));

vi.mock("@/lib/server/session", () => ({
  readSession: async () => null,
  getClientMeta: async () => ({ ip: "203.0.113.7" }),
}));
vi.mock("@/lib/server/auth/invitations", () => ({
  INVITATION_INVALID: "Invitation invalide ou expirée.",
  INVITATION_TOO_MANY: "Trop de tentatives, réessayez plus tard.",
  reserveInvitationAttempt: async () => {
    calls.reserve++;
    return true;
  },
  lookupInvitation: async () => {
    calls.lookup++;
    return { id: "i1", orgName: "Agence test", email: "a@b.fr", role: "AGENT", accountExists: false };
  },
}));
vi.mock("@/lib/server/db", () => ({ db: {} }));
vi.mock("@/app/actions/auth", () => ({ logout: async () => {} }));
vi.mock("@/app/invitation/[token]/accept-form", () => ({ JoinForm: () => null, NewAccountForm: () => null }));

const { default: InvitationPage } = await import("@/app/invitation/[token]/page");

beforeEach(() => {
  calls.reserve = 0;
  calls.lookup = 0;
});

describe("page d'invitation", () => {
  it("plusieurs affichages depuis la même IP ne réservent aucun essai", async () => {
    for (let i = 0; i < 25; i++) {
      await InvitationPage({ params: Promise.resolve({ token: "jeton" }) } as never);
    }
    expect(calls.lookup).toBe(25);
    expect(calls.reserve).toBe(0);
  });
});
