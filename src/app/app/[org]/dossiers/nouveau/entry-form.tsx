"use client";

import Link from "next/link";
import { DebtorFields, Field } from "./debtor-fields";
import { conventionLabel, SCOPE_LABELS } from "./entry-draft";
import { EntryReview } from "./entry-review";
import type { EntryController } from "./entry-shell";
import { InvoiceFields } from "./invoice-fields";

/** Bloc mandant : choix du mandant et, pour information, ses conventions et leurs périodes. */
export function MandantFields({ entry }: { entry: EntryController }) {
  const mandant = entry.mandants.find((m) => m.id === entry.draft.mandantId);
  return (
    <div className="space-y-2">
      <Field label="Mandant" error={entry.fieldErrors["mandantId"]}>
        <select
          className="input"
          value={entry.draft.mandantId}
          onChange={(e) => entry.apply({ type: "setMandant", mandantId: e.target.value })}
          onBlur={entry.probe}
        >
          <option value="">— Choisir un mandant —</option>
          {entry.mandants.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
      </Field>
      {mandant && (mandant.conventions.length === 0 ? (
        <p className="text-sm text-red-600">
          Ce mandant n’a aucune convention : aucune facture ne peut lui être rattachée.{" "}
          <Link href={`/app/${entry.orgSlug}/mandants`} className="underline">Voir les mandants</Link>
        </p>
      ) : (
        <ul className="text-xs text-slate-500">
          {mandant.conventions.map((c) => (
            <li key={c.id}>
              Convention {conventionLabel(c)} · {SCOPE_LABELS[c.debtorScope]}{c.oneDossierPerClaim && " · un dossier par facture"}
            </li>
          ))}
        </ul>
      ))}
      <p className="text-xs text-slate-500">La convention de chaque facture est déduite de sa date de prise en charge et du type de débiteur.</p>
    </div>
  );
}

/** Mode formulaire : tous les blocs sur une page, récapitulatif au-dessus de « Créer le dossier ». */
export function EntryForm({ entry }: { entry: EntryController }) {
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); entry.verify(); }} noValidate>
      <section className="card space-y-3">
        <h2 className="font-medium">Mandant</h2>
        <MandantFields entry={entry} />
      </section>
      <section className="card space-y-3">
        <h2 className="font-medium">Débiteur</h2>
        <DebtorFields entry={entry} />
      </section>
      <section className="card space-y-3">
        <h2 className="font-medium">Factures</h2>
        <InvoiceFields entry={entry} />
      </section>
      <section className="card space-y-3">
        <h2 className="font-medium">Vérification</h2>
        <button type="submit" className="btn-secondary" disabled={entry.busy}>Vérifier</button>
        {entry.message && <p className="text-sm text-red-600" role="alert">{entry.message}</p>}
        <EntryReview entry={entry} />
      </section>
    </form>
  );
}
