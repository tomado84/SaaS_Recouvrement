"use client";

import { useActionState } from "react";
import { changePasswordAction, regenerateBackupCodesAction } from "@/app/actions/account";

export function ChangePasswordForm({ email }: { email: string }) {
  const [state, action, pending] = useActionState(changePasswordAction, undefined);
  return (
    <form action={action} className="space-y-4">
      {/* Aide les gestionnaires de mots de passe à associer le nouveau mot de passe au compte. */}
      <input type="email" className="sr-only" tabIndex={-1} aria-hidden="true" autoComplete="username" value={email} readOnly />
      <div>
        <label className="label" htmlFor="current">Mot de passe actuel</label>
        <input className="input" id="current" name="current" type="password" autoComplete="current-password" maxLength={1024} required />
      </div>
      <div>
        <label className="label" htmlFor="password">Nouveau mot de passe</label>
        <input className="input" id="password" name="password" type="password" autoComplete="new-password" minLength={12} maxLength={128} required />
        <p className="mt-1 text-xs text-slate-500">12 caractères au moins, sans reprendre votre adresse email.</p>
      </div>
      <div>
        <label className="label" htmlFor="confirm">Confirmation du nouveau mot de passe</label>
        <input className="input" id="confirm" name="confirm" type="password" autoComplete="new-password" minLength={12} maxLength={128} required />
      </div>
      {state?.error && <p className="text-sm text-red-600" aria-live="polite">{state.error}</p>}
      {state?.success && <p className="text-sm text-green-700" aria-live="polite">{state.success}</p>}
      <button className="btn" disabled={pending}>{pending ? "Enregistrement…" : "Changer le mot de passe"}</button>
    </form>
  );
}

export function BackupCodesForm() {
  const [state, action, pending] = useActionState(regenerateBackupCodesAction, undefined);
  if (state?.codes) {
    return (
      <div>
        <p className="mb-3 text-sm text-slate-700">
          Voici vos 10 nouveaux codes de secours. Chacun ne sert qu&apos;une fois. Notez-les et rangez-les en lieu sûr : ils ne
          seront plus affichés.
        </p>
        <ul className="grid grid-cols-2 gap-2 rounded-md bg-slate-50 p-4 font-mono text-sm">
          {state.codes.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
      </div>
    );
  }
  return (
    <form
      action={action}
      onSubmit={(e) => {
        if (!window.confirm("Les codes de secours actuels ne fonctionneront plus. Continuer ?")) e.preventDefault();
      }}
    >
      {state?.error && <p className="mb-3 text-sm text-red-600" aria-live="polite">{state.error}</p>}
      <button className="btn" disabled={pending}>{pending ? "Génération…" : "Générer de nouveaux codes"}</button>
    </form>
  );
}
