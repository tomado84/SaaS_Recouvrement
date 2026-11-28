"use client";

import Link from "next/link";
import { useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { addClaimAction, deleteClaimAction, updateClaimAction, type EditActionResult } from "@/app/actions/dossier-edits";
import type { EditPolicy } from "@/lib/domain/completeness";
import type { DebtorType } from "@/lib/domain/types";
import {
  blankInvoice,
  claimToInvoiceDraft,
  entryReducer,
  invoiceToClaimEntry,
  singleInvoiceDraft,
  stepErrors,
  type EntryAction,
  type EntryDraft,
  type InvoiceDraft,
  type StoredClaim,
} from "../nouveau/entry-draft";
import { InvoiceCard, type InvoiceEditor } from "../nouveau/invoice-fields";

export const LIMITED_REASON =
  "Dossier en relance : seuls le libellé et la baisse des montants sont possibles. Une somme supplémentaire est une nouvelle créance.";

/**
 * Après une modification : le bandeau de saisie (`?saisie=`) et l'ouverture du formulaire d'ajout
 * (`?ajout=1`) ne valent que pour l'arrivée sur la fiche ; on les retire de l'adresse.
 */
function useRefreshAfterEdit() {
  const router = useRouter();
  return () => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has("saisie") && !url.searchParams.has("ajout")) {
      router.refresh();
      return;
    }
    url.searchParams.delete("saisie");
    url.searchParams.delete("ajout");
    router.replace(`${url.pathname}${url.search}${url.hash}`, { scroll: false });
  };
}

/** Bloc facture de la saisie, piloté pour une seule créance (ajout ou modification depuis la fiche). */
function useInvoiceEditor(debtorType: DebtorType, initial: () => InvoiceDraft, today: string) {
  const [start] = useState(() => singleInvoiceDraft(debtorType, initial()));
  const latest = useRef<EntryDraft>(start);
  const [draft, setDraft] = useState<EntryDraft>(start);
  const [showErrors, setShowErrors] = useState(false);
  const apply = (action: EntryAction) => {
    const next = entryReducer(latest.current, action);
    latest.current = next;
    setDraft(next);
    return next;
  };
  const errors = stepErrors(draft, 3);
  const editor: InvoiceEditor = { draft, apply, fieldErrors: showErrors ? errors : {}, today, review: null, stale: false };
  /** Créance à envoyer, ou null (erreurs affichées sous les champs). */
  const submit = () => {
    setShowErrors(true);
    return Object.keys(errors).length > 0 ? null : invoiceToClaimEntry(draft.invoices[0], debtorType);
  };
  return { editor, invoice: draft.invoices[0], submit };
}

function Refusal({ orgSlug, result, newDossierHref }: { orgSlug: string; result: EditActionResult; newDossierHref: string }) {
  if (!result.error) return null;
  return (
    <div className="space-y-1 text-sm text-red-600" role="alert">
      <p>{result.error}</p>
      {result.newDossier && <Link href={newDossierHref} className="underline">Créer un nouveau dossier</Link>}
      {result.existingDossierId && (
        <Link href={`/app/${orgSlug}/dossiers/${result.existingDossierId}`} className="underline">Voir ce dossier</Link>
      )}
    </div>
  );
}

function ClaimForm({ orgSlug, debtorType, today, initial, lock, submitLabel, newDossierHref, onSave, onCancel }: {
  orgSlug: string; debtorType: DebtorType; today: string; initial: () => InvoiceDraft; lock?: string;
  submitLabel: string; newDossierHref: string;
  onSave: (claim: ReturnType<typeof invoiceToClaimEntry>) => Promise<EditActionResult>;
  onCancel: () => void;
}) {
  const refresh = useRefreshAfterEdit();
  const { editor, invoice, submit } = useInvoiceEditor(debtorType, initial, today);
  const [result, setResult] = useState<EditActionResult>({});
  const [busy, startTransition] = useTransition();

  const save = () => {
    const claim = submit();
    if (claim === null) {
      setResult({ error: "Certains champs sont à corriger." });
      return;
    }
    setResult({});
    startTransition(async () => {
      const out = await onSave(claim);
      if (out.error) {
        setResult(out);
        return;
      }
      onCancel();
      refresh();
    });
  };

  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save(); }} noValidate>
      <InvoiceCard entry={editor} invoice={invoice} index={0} lock={lock} />
      <Refusal orgSlug={orgSlug} result={result} newDossierHref={newDossierHref} />
      <div className="flex gap-2">
        <button type="submit" className="btn" disabled={busy}>{submitLabel}</button>
        <button type="button" className="btn-secondary" onClick={onCancel} disabled={busy}>Annuler</button>
      </div>
    </form>
  );
}

/** « Ajouter une créance » : même bloc que la saisie, rattaché à ce dossier. */
export function AddClaim({ orgSlug, dossierId, debtorType, today, newDossierHref, startOpen = false }: {
  orgSlug: string; dossierId: string; debtorType: DebtorType; today: string; newDossierHref: string; startOpen?: boolean;
}) {
  const [open, setOpen] = useState(startOpen);
  if (!open) return <button type="button" className="btn-secondary" onClick={() => setOpen(true)}>Ajouter une créance</button>;
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-medium">Nouvelle créance</h3>
      <ClaimForm
        orgSlug={orgSlug}
        debtorType={debtorType}
        today={today}
        initial={() => blankInvoice(today)}
        submitLabel="Ajouter la créance"
        newDossierHref={newDossierHref}
        onSave={(claim) => addClaimAction(orgSlug, dossierId, claim)}
        onCancel={() => setOpen(false)}
      />
    </div>
  );
}

/**
 * Une créance de la fiche : son résumé (rendu par le serveur) et, selon la politique de
 * modification, « Modifier » et « Supprimer ».
 */
export function ClaimItem({ orgSlug, claimId, claim, debtorType, policy, today, newDossierHref, children }: {
  orgSlug: string; claimId: string; claim: StoredClaim; debtorType: DebtorType; policy: EditPolicy; today: string;
  newDossierHref: string; children: ReactNode;
}) {
  const refresh = useRefreshAfterEdit();
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, startTransition] = useTransition();
  const limited = policy === "LIMITED";

  const remove = () => {
    if (!window.confirm(`Supprimer la créance ${claim.invoiceRef} ? La suppression est inscrite au journal du dossier.`)) return;
    setError(null);
    startTransition(async () => {
      const out = await deleteClaimAction(orgSlug, claimId);
      if (out.error) setError(out.error);
      else refresh();
    });
  };

  return (
    <div id={`creance-${claimId}`} className="space-y-2 border-t border-slate-100 pt-3 first:border-t-0 first:pt-0">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">{children}</div>
        {policy !== "READ_ONLY" && !editing && (
          <div className="flex gap-2">
            <button type="button" className="btn-secondary" onClick={() => setEditing(true)} disabled={busy}>Modifier</button>
            <button
              type="button"
              className="btn-secondary text-red-600"
              onClick={remove}
              disabled={busy || limited}
              title={limited ? "Une créance ne peut plus être supprimée une fois le dossier en relance." : undefined}
            >
              Supprimer
            </button>
          </div>
        )}
      </div>
      {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
      {editing && (
        <ClaimForm
          orgSlug={orgSlug}
          debtorType={debtorType}
          today={today}
          initial={() => claimToInvoiceDraft(claim, debtorType, limited)}
          lock={limited ? LIMITED_REASON : undefined}
          submitLabel="Enregistrer la créance"
          newDossierHref={newDossierHref}
          onSave={(entry) => updateClaimAction(orgSlug, claimId, entry)}
          onCancel={() => setEditing(false)}
        />
      )}
    </div>
  );
}
