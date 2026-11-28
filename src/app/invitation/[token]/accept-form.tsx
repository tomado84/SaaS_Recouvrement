"use client";

import { useActionState } from "react";
import { acceptNewAccount, joinOrganization } from "@/app/actions/invitations";

/** Compte inexistant : nom, mot de passe et confirmation. */
export function NewAccountForm({ token, email }: { token: string; email: string }) {
  const [state, action, pending] = useActionState(acceptNewAccount, undefined);
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="token" value={token} />
      <div>
        <label className="label" htmlFor="email">Email</label>
        {/* Lecture seule : fixé par l'invitation ; aide les gestionnaires de mots de passe. */}
        <input className="input bg-slate-50" id="email" type="email" autoComplete="username" value={email} readOnly />
      </div>
      <div>
        <label className="label" htmlFor="name">Nom</label>
        <input className="input" id="name" name="name" type="text" autoComplete="name" maxLength={100} required />
      </div>
      <div>
        <label className="label" htmlFor="password">Mot de passe</label>
        <input className="input" id="password" name="password" type="password" autoComplete="new-password" minLength={12} maxLength={128} required />
        <p className="mt-1 text-xs text-slate-500">12 caractères au moins, sans reprendre votre adresse email.</p>
      </div>
      <div>
        <label className="label" htmlFor="confirm">Confirmation du mot de passe</label>
        <input className="input" id="confirm" name="confirm" type="password" autoComplete="new-password" minLength={12} maxLength={128} required />
      </div>
      {state?.error && <p className="text-sm text-red-600" aria-live="polite">{state.error}</p>}
      <button className="btn w-full" disabled={pending}>{pending ? "Création du compte…" : "Créer mon compte"}</button>
    </form>
  );
}

/** Compte existant, connecté avec 2FA validée. */
export function JoinForm({ token, orgName }: { token: string; orgName: string }) {
  const [state, action, pending] = useActionState(joinOrganization, undefined);
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="token" value={token} />
      {state?.error && <p className="text-sm text-red-600" aria-live="polite">{state.error}</p>}
      <button className="btn w-full" disabled={pending}>{pending ? "Un instant…" : `Rejoindre ${orgName}`}</button>
    </form>
  );
}
