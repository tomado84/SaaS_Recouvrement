"use client";

import { Field } from "./debtor-fields";
import { allowedLineComponents, COMPONENT_LABELS, type InvoiceDraft } from "./entry-draft";
import type { EntryController } from "./entry-shell";

/** Bloc factures : une ou plusieurs factures, chacune avec ses lignes ventilées. */
export function InvoiceFields({ entry }: { entry: EntryController }) {
  const { draft } = entry;
  return (
    <div className="space-y-4">
      {draft.invoices.map((inv, i) => <InvoiceCard key={inv.key} entry={entry} invoice={inv} index={i} />)}
      <button type="button" className="btn-secondary" onClick={() => entry.apply({ type: "addInvoice", today: entry.today })}>
        + Ajouter une facture
      </button>
    </div>
  );
}

/** Ce dont le bloc facture a besoin : la saisie complète, ou une seule créance éditée depuis la fiche. */
export type InvoiceEditor = Pick<EntryController, "draft" | "apply" | "fieldErrors" | "today" | "review" | "stale">;

/** Erreurs du serveur sur cette facture, tant que la vérification affichée correspond à la saisie. */
function serverErrors(entry: InvoiceEditor, index: number): string[] {
  if (!entry.review || entry.stale) return [];
  return entry.review.preview.invoiceErrors.find((e) => e.index === index)?.messages ?? [];
}

/**
 * `lock` (dossier en relance) : seuls le libellé et les montants restent modifiables ; les autres
 * champs sont grisés avec la raison, et aucune ligne ne peut être ajoutée ni retirée.
 */
export function InvoiceCard({ entry, invoice: inv, index: i, lock }: { entry: InvoiceEditor; invoice: InvoiceDraft; index: number; lock?: string }) {
  const locked = lock !== undefined;
  const { draft, fieldErrors: errors } = entry;
  const p = `invoices.${i}`;
  const set = (patch: Partial<Omit<InvoiceDraft, "key" | "lines">>) => entry.apply({ type: "setInvoice", index: i, patch });
  const allowed = allowedLineComponents(draft.debtor.type, inv.hasEnforceableTitle);
  const server = serverErrors(entry, i);

  return (
    <fieldset className="space-y-3 rounded-md border border-slate-200 p-3">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-medium">Facture {draft.invoices.length > 1 ? i + 1 : ""}</h3>
        {draft.invoices.length > 1 && (
          <button type="button" className="text-xs text-red-600 hover:underline" onClick={() => entry.apply({ type: "removeInvoice", index: i })}>
            Retirer la facture
          </button>
        )}
      </div>
      {locked && <p className="text-xs text-slate-500">{lock}</p>}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <Field label="Facture n°" error={errors[`${p}.invoiceRef`]}>
          <input className="input" disabled={locked} value={inv.invoiceRef} onChange={(e) => set({ invoiceRef: e.target.value })} />
        </Field>
        <Field label="Libellé" error={errors[`${p}.label`]}>
          <input className="input" value={inv.label} onChange={(e) => set({ label: e.target.value })} />
        </Field>
        <Field label="Exigible le" error={errors[`${p}.originDate`]}>
          <input type="date" className="input" disabled={locked} value={inv.originDate} max={entry.today} onChange={(e) => set({ originDate: e.target.value })} />
        </Field>
        <Field label="Prise en charge le" error={errors[`${p}.entrustedAt`]}>
          <input type="date" className="input" disabled={locked} value={inv.entrustedAt} max={entry.today} onChange={(e) => set({ entrustedAt: e.target.value })} />
        </Field>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" disabled={locked} checked={inv.hasEnforceableTitle} onChange={(e) => set({ hasEnforceableTitle: e.target.checked })} />
        Titre exécutoire
      </label>

      <div className="space-y-2">
        {inv.lines.map((line, j) => {
          // La composante choisie reste affichée si elle est devenue interdite (erreur sous la ligne).
          const options = allowed.includes(line.component) ? allowed : [line.component, ...allowed];
          const setLine = (patch: { component?: typeof line.component; amount?: string }) =>
            entry.apply({ type: "setLine", index: i, line: j, patch });
          return (
            <div key={line.key}>
              {/* Sur mobile, la composante occupe sa ligne et le montant passe dessous. */}
              <div className="flex flex-wrap items-start gap-2 sm:flex-nowrap">
                <select
                  className="input w-full sm:w-auto"
                  aria-label={`Composante, ligne ${j + 1}`}
                  disabled={locked}
                  value={line.component}
                  onChange={(e) => setLine({ component: e.target.value as typeof line.component })}
                >
                  {options.map((c) => <option key={c} value={c}>{COMPONENT_LABELS[c]}</option>)}
                </select>
                <input
                  className="input min-w-[7rem] flex-1 text-right tabular-nums"
                  aria-label={`Montant en euros, ligne ${j + 1}`}
                  inputMode="decimal"
                  placeholder="1 234,56"
                  value={line.amount}
                  onChange={(e) => setLine({ amount: e.target.value })}
                />
                <span className="py-2 text-sm text-slate-500">€</span>
                {inv.lines.length > 1 && !locked && (
                  <button type="button" className="px-1 py-2 text-xs text-red-600 hover:underline" onClick={() => entry.apply({ type: "removeLine", index: i, line: j })}>
                    Retirer
                  </button>
                )}
              </div>
              {errors[`${p}.lines.${j}.component`] && <p className="mt-1 text-xs text-red-600">{errors[`${p}.lines.${j}.component`]}</p>}
              {errors[`${p}.lines.${j}.amount`] && <p className="mt-1 text-xs text-red-600">{errors[`${p}.lines.${j}.amount`]}</p>}
            </div>
          );
        })}
        {!locked && (
          <button type="button" className="text-sm text-indigo-600 hover:underline" onClick={() => entry.apply({ type: "addLine", index: i })}>
            + Ajouter une ligne
          </button>
        )}
      </div>

      {draft.debtor.type === "COMPANY" && !locked && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={inv.fixedIndemnity} onChange={(e) => set({ fixedIndemnity: e.target.checked })} />
          Indemnité forfaitaire 40 €
        </label>
      )}

      {server.length > 0 && <ul className="space-y-1 text-sm text-red-600">{server.map((m) => <li key={m}>{m}</li>)}</ul>}
    </fieldset>
  );
}
