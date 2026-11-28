"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { updateDebtorAction } from "@/app/actions/dossier-edits";
import { DebtorFieldset, type DebtorEditor } from "../../nouveau/debtor-fields";
import {
  debtorDraftToEntry,
  emptyDraft,
  entryReducer,
  stepErrors,
  type DebtorDraft,
  type EntryAction,
  type EntryDraft,
} from "../../nouveau/entry-draft";

/** Modification du débiteur avec le bloc de la saisie (sans recherche de débiteur connu). */
export function DebtorForm({ orgSlug, debtorId, initial, identityLock, backHref }: {
  orgSlug: string; debtorId: string; initial: Omit<DebtorDraft, "existingDebtorId">; identityLock?: string; backHref: string;
}) {
  const router = useRouter();
  const [start] = useState<EntryDraft>(() => ({ ...emptyDraft(""), invoices: [], debtor: { ...initial } }));
  const latest = useRef(start);
  const [draft, setDraft] = useState(start);
  const [showErrors, setShowErrors] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, startTransition] = useTransition();

  const apply = (action: EntryAction) => {
    const next = entryReducer(latest.current, action);
    latest.current = next;
    setDraft(next);
    return next;
  };
  const errors = stepErrors(draft, 2);
  const editor: DebtorEditor = { draft, apply, fieldErrors: showErrors ? errors : {} };

  const save = () => {
    setShowErrors(true);
    if (Object.keys(errors).length > 0) {
      setError("Certains champs sont à corriger.");
      return;
    }
    setError(null);
    startTransition(async () => {
      const out = await updateDebtorAction(orgSlug, debtorId, debtorDraftToEntry(draft.debtor));
      if (out.error) {
        setError(out.error);
        return;
      }
      router.push(backHref);
    });
  };

  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save(); }} noValidate>
      <DebtorFieldset entry={editor} identityLock={identityLock} />
      {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" className="btn" disabled={busy}>Enregistrer le débiteur</button>
        <button type="button" className="btn-secondary" onClick={() => router.push(backHref)} disabled={busy}>Annuler</button>
      </div>
    </form>
  );
}
