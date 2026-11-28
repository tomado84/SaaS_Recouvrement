"use client";

import { useActionState } from "react";
import { cancelInvitationAction, inviteMemberAction, resendInvitationAction, type TeamActionState } from "@/app/actions/members";
import type { Role } from "@/lib/domain/permissions";
import { ROLE_LABELS } from "@/lib/domain/roles";

export function ActionMessage({ state }: { state: TeamActionState }) {
  if (!state) return null;
  return (
    <div className="mt-2 space-y-1 text-sm" aria-live="polite">
      {state.error && <p className="text-red-600">{state.error}</p>}
      {state.success && <p className="text-green-700">{state.success}</p>}
      {state.link && (
        <p className="break-all rounded-md bg-slate-50 p-2 font-mono text-xs text-slate-700">
          <span className="mb-1 block font-sans text-slate-500">Lien d&apos;invitation (valable 7 jours) :</span>
          {state.link}
        </p>
      )}
    </div>
  );
}

/** Formulaire d'invitation : la liste des rôles est déjà filtrée côté serveur (canManageRole). */
export function InviteForm({ orgSlug, roles }: { orgSlug: string; roles: Role[] }) {
  const [state, action, pending] = useActionState(inviteMemberAction, undefined);
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="orgSlug" value={orgSlug} />
      <div>
        <label className="label" htmlFor="invite-email">Email</label>
        <input className="input" id="invite-email" name="email" type="email" maxLength={320} autoComplete="off" required />
      </div>
      <div>
        <label className="label" htmlFor="invite-role">Rôle</label>
        <select className="input" id="invite-role" name="role" defaultValue={roles.includes("AGENT") ? "AGENT" : roles[0]}>
          {roles.map((r) => (
            <option key={r} value={r}>{ROLE_LABELS[r]}</option>
          ))}
        </select>
      </div>
      <button className="btn w-full" disabled={pending}>{pending ? "Envoi…" : "Inviter"}</button>
      <ActionMessage state={state} />
    </form>
  );
}

export function InvitationActions({ orgSlug, invitationId }: { orgSlug: string; invitationId: string }) {
  const [resendState, resend, resending] = useActionState(resendInvitationAction, undefined);
  const [cancelState, cancel, cancelling] = useActionState(cancelInvitationAction, undefined);
  return (
    <div>
      <div className="flex flex-wrap justify-end gap-3">
        <form action={resend}>
          <input type="hidden" name="orgSlug" value={orgSlug} />
          <input type="hidden" name="invitationId" value={invitationId} />
          <button className="text-sm text-indigo-600 hover:underline" disabled={resending}>Renvoyer</button>
        </form>
        <form action={cancel}>
          <input type="hidden" name="orgSlug" value={orgSlug} />
          <input type="hidden" name="invitationId" value={invitationId} />
          <button className="text-sm text-red-600 hover:underline" disabled={cancelling}>Annuler</button>
        </form>
      </div>
      <ActionMessage state={resendState} />
      <ActionMessage state={cancelState} />
    </div>
  );
}
