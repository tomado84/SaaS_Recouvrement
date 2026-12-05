"use client";

import { startTransition, useActionState, useEffect, useId, useRef, type FormEvent } from "react";
import { createMandant } from "@/app/actions/mandants";

export type MandantContactValues = {
  name: string; siren: string; email: string;
  addressLine1: string; addressLine2: string; postalCode: string; city: string; country: string;
};

/**
 * Envoi sans la réinitialisation automatique de React 19 (`<form action>` vide ses champs non
 * contrôlés dès la fin de l'action) : la saisie reste en place si le serveur la refuse.
 */
export function submitKeepingInput(send: (data: FormData) => void) {
  return (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    send(new FormData(e.currentTarget));
  };
}

/** Nom, SIREN, email et adresse postale du mandant (champs nommés, lus par FormData). */
export function MandantContactFields({ values }: { values?: MandantContactValues }) {
  const id = useId();
  return (
    <>
      <div><label className="label" htmlFor={`${id}-name`}>Raison sociale</label><input id={`${id}-name`} name="name" className="input" required defaultValue={values?.name} /></div>
      <div className="grid grid-cols-2 gap-2">
        <div><label className="label" htmlFor={`${id}-siren`}>SIREN</label><input id={`${id}-siren`} name="siren" className="input" inputMode="numeric" defaultValue={values?.siren} /></div>
        <div><label className="label" htmlFor={`${id}-email`}>Email</label><input id={`${id}-email`} name="email" type="email" className="input" defaultValue={values?.email} /></div>
      </div>
      <fieldset className="space-y-2">
        <legend className="label">Adresse postale</legend>
        <input name="addressLine1" className="input" placeholder="Numéro et voie" aria-label="Adresse ligne 1" defaultValue={values?.addressLine1} />
        <input name="addressLine2" className="input" placeholder="Complément" aria-label="Adresse ligne 2" defaultValue={values?.addressLine2} />
        <div className="grid grid-cols-3 gap-2">
          <input name="postalCode" className="input" placeholder="Code postal" aria-label="Code postal" defaultValue={values?.postalCode} />
          <input name="city" className="input col-span-2" placeholder="Ville" aria-label="Ville" defaultValue={values?.city} />
        </div>
        <input name="country" className="input w-24" placeholder="Pays" aria-label="Pays (code à 2 lettres)" maxLength={2} defaultValue={values?.country ?? "FR"} />
      </fieldset>
    </>
  );
}

export function MandantForm({ orgSlug }: { orgSlug: string }) {
  const [state, action, pending] = useActionState(createMandant, undefined);
  const form = useRef<HTMLFormElement>(null);
  const id = useId();
  // Saisie conservée en cas d'erreur ; vidée seulement une fois le mandant créé.
  useEffect(() => {
    if (state?.ok) form.current?.reset();
  }, [state]);
  return (
    <form ref={form} onSubmit={submitKeepingInput((data) => startTransition(() => action(data)))} className="space-y-3">
      <input type="hidden" name="orgSlug" value={orgSlug} />
      <MandantContactFields />
      <fieldset className="space-y-3 rounded-md border border-slate-200 p-3">
        <legend className="px-1 text-xs font-medium text-slate-600">Convention de recouvrement (R124-3)</legend>
        <div className="grid grid-cols-2 gap-2">
          <div><label className="label" htmlFor={`${id}-ref`}>Référence</label><input id={`${id}-ref`} name="conventionRef" className="input" required /></div>
          <div><label className="label" htmlFor={`${id}-signed`}>Signée le</label><input id={`${id}-signed`} name="signedAt" type="date" className="input" required /></div>
        </div>
        <div>
          <label className="label" htmlFor={`${id}-scope`}>Débiteurs concernés</label>
          <select id={`${id}-scope`} name="debtorScope" className="input" defaultValue="MIXED">
            <option value="B2B">Professionnels (B2B)</option>
            <option value="B2C">Consommateurs (B2C)</option>
            <option value="MIXED">Mixte</option>
          </select>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div><label className="label" htmlFor={`${id}-fee`}>Honoraires (%)</label><input id={`${id}-fee`} name="feeRatePercent" type="number" step="0.01" min="0" max="100" defaultValue="15" className="input" required /></div>
          <div><label className="label" htmlFor={`${id}-days`}>Reversement (jours)</label><input id={`${id}-days`} name="remittanceDays" type="number" min="1" max="90" defaultValue="30" className="input" required /></div>
        </div>
      </fieldset>
      {state?.error && <p className="text-sm text-red-600" role="alert">{state.error}</p>}
      {state?.ok && <p className="text-sm text-green-700" role="status">Mandant créé.</p>}
      <button className="btn w-full" disabled={pending}>Créer le mandant</button>
    </form>
  );
}
