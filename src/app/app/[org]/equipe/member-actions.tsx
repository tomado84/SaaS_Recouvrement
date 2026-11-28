"use client";

import { useActionState } from "react";
import { changeRoleAction, removeMemberAction, resetMfaAction } from "@/app/actions/members";
import type { Role } from "@/lib/domain/permissions";
import { ROLE_LABELS } from "@/lib/domain/roles";
import { ActionMessage } from "./invite-form";

/** Actions sur un membre ; affichées seulement si l'utilisateur peut gérer ce rôle (revérifié côté serveur). */
export function MemberActions({
  orgSlug,
  userId,
  role,
  roles,
}: {
  orgSlug: string;
  userId: string;
  role: Role;
  roles: Role[];
}) {
  const [roleState, changeRole, changing] = useActionState(changeRoleAction, undefined);
  const [removeState, remove, removing] = useActionState(removeMemberAction, undefined);
  const [mfaState, resetMfa, resetting] = useActionState(resetMfaAction, undefined);
  const hidden = (
    <>
      <input type="hidden" name="orgSlug" value={orgSlug} />
      <input type="hidden" name="userId" value={userId} />
    </>
  );
  return (
    <div className="space-y-2">
      <form action={changeRole} className="flex items-center justify-end gap-2">
        {hidden}
        <select name="role" defaultValue={role} className="input w-auto py-1 text-sm" aria-label="Nouveau rôle">
          {roles.map((r) => (
            <option key={r} value={r}>{ROLE_LABELS[r]}</option>
          ))}
        </select>
        <button className="text-sm text-indigo-600 hover:underline" disabled={changing}>Changer</button>
      </form>
      <details className="text-right text-sm">
        <summary className="cursor-pointer text-slate-600 hover:underline">Plus d&apos;actions</summary>
        <div className="mt-2 space-y-3 rounded-md border border-slate-200 p-3 text-left">
          <form action={resetMfa} className="space-y-1">
            {hidden}
            <label className="flex items-start gap-2 text-xs text-slate-600">
              <input type="checkbox" name="confirm" value="oui" required className="mt-0.5" />
              Je confirme : sa double authentification et ses codes de secours seront effacés, ses sessions fermées.
            </label>
            <button className="text-sm text-amber-700 hover:underline" disabled={resetting}>Réinitialiser la 2FA</button>
          </form>
          <form action={remove} className="space-y-1">
            {hidden}
            <label className="flex items-start gap-2 text-xs text-slate-600">
              <input type="checkbox" name="confirm" value="oui" required className="mt-0.5" />
              Je confirme le retrait : il perd immédiatement l&apos;accès à l&apos;agence.
            </label>
            <button className="text-sm text-red-600 hover:underline" disabled={removing}>Retirer de l&apos;agence</button>
          </form>
        </div>
      </details>
      <ActionMessage state={roleState} />
      <ActionMessage state={mfaState} />
      <ActionMessage state={removeState} />
    </div>
  );
}
