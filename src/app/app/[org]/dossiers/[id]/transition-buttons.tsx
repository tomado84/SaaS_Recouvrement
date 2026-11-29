"use client";

import { useActionState } from "react";
import { transitionDossier } from "@/app/actions/dossiers";
import { APPROVAL_REQUIRED, STATUS_LABELS, type DossierStatus } from "@/lib/domain/dossier-status";

/** Boutons de changement de statut ; un refus du service s'affiche dessous au lieu d'une page d'erreur. */
export function TransitionButtons({ orgSlug, dossierId, transitions }: { orgSlug: string; dossierId: string; transitions: DossierStatus[] }) {
  const [state, action, pending] = useActionState(transitionDossier, undefined);
  return (
    <>
      <form action={action} className="flex flex-wrap gap-2">
        <input type="hidden" name="orgSlug" value={orgSlug} />
        <input type="hidden" name="dossierId" value={dossierId} />
        {transitions.map((t) => (
          <button key={t} name="to" value={t} disabled={pending} className={APPROVAL_REQUIRED.includes(t) ? "btn" : "btn-secondary"}>
            {STATUS_LABELS[t]}
          </button>
        ))}
      </form>
      {state?.error && <p className="mt-2 text-sm text-red-600" role="alert">{state.error}</p>}
    </>
  );
}
