import { beforeEach, describe, expect, it, vi } from "vitest";
import { can, type Role } from "@/lib/domain/permissions";

/**
 * Actions de l'écran Équipe (`src/app/actions/members.ts`), sans base : un membre sans le droit
 * `org.members` qui rejoue une action reçoit un message, pas une erreur 500.
 */
const state = vi.hoisted(() => ({ role: "VIEWER" as string, serviceCalls: 0 }));

vi.mock("next/cache", () => ({ refresh: () => {} }));
vi.mock("@/lib/server/tenant", () => ({
  requireOrg: async () => {
    const role = state.role as Role;
    return {
      org: { id: "o1", slug: "agence" },
      user: { id: "u1" },
      role,
      can: (action: Parameters<typeof can>[1]) => can(role, action),
      assert: () => {
        throw new Error("assert ne doit plus être utilisé par les actions Équipe");
      },
    };
  },
}));
vi.mock("@/lib/server/auth/members", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/server/auth/members")>();
  const service = async () => {
    state.serviceCalls++;
    return { ok: true, link: "https://x.fr/invitation/t", emailSent: true };
  };
  return {
    NOT_ALLOWED: original.NOT_ALLOWED,
    inviteMember: service,
    resendInvitation: service,
    cancelInvitation: service,
    changeMemberRole: service,
    removeMember: service,
    resetMemberMfa: service,
  };
});

const actions = await import("@/app/actions/members");
const { NOT_ALLOWED } = await import("@/lib/server/auth/members");

function form(values: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(values)) fd.set(k, v);
  return fd;
}

const full = form({ orgSlug: "agence", email: "a@b.fr", role: "AGENT", invitationId: "i1", userId: "u2", confirm: "oui" });
const all = [
  actions.inviteMemberAction,
  actions.resendInvitationAction,
  actions.cancelInvitationAction,
  actions.changeRoleAction,
  actions.removeMemberAction,
  actions.resetMfaAction,
];

beforeEach(() => {
  state.serviceCalls = 0;
});

describe("actions Équipe : droit org.members", () => {
  it("VIEWER ou AGENT : message d'erreur pour chaque action, aucun service appelé", async () => {
    for (const role of ["VIEWER", "AGENT"]) {
      state.role = role;
      for (const action of all) expect(await action(undefined, full)).toEqual({ error: NOT_ALLOWED });
    }
    expect(state.serviceCalls).toBe(0);
  });

  it("ADMIN : les actions atteignent le service", async () => {
    state.role = "ADMIN";
    for (const action of all) expect((await action(undefined, full))?.error).toBeUndefined();
    expect(state.serviceCalls).toBe(all.length);
  });

  it("formulaire sans agence : « Formulaire invalide. »", async () => {
    state.role = "ADMIN";
    expect(await actions.removeMemberAction(undefined, form({ userId: "u2", confirm: "oui" }))).toEqual({ error: "Formulaire invalide." });
  });
});
