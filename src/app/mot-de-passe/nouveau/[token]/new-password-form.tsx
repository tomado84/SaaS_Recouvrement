"use client";

import { useActionState } from "react";
import { submitNewPassword } from "@/app/actions/account";

export function NewPasswordForm({ token }: { token: string }) {
  const [state, action, pending] = useActionState(submitNewPassword, undefined);
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="token" value={token} />
      <div>
        <label className="label" htmlFor="password">Nouveau mot de passe</label>
        <input className="input" id="password" name="password" type="password" autoComplete="new-password" minLength={12} maxLength={128} required />
        <p className="mt-1 text-xs text-slate-500">12 caractères au moins, sans reprendre votre adresse email.</p>
      </div>
      <div>
        <label className="label" htmlFor="confirm">Confirmation du mot de passe</label>
        <input className="input" id="confirm" name="confirm" type="password" autoComplete="new-password" minLength={12} maxLength={128} required />
      </div>
      {state?.error && <p className="text-sm text-red-600" aria-live="polite">{state.error}</p>}
      <button className="btn w-full" disabled={pending}>{pending ? "Enregistrement…" : "Enregistrer le mot de passe"}</button>
    </form>
  );
}
