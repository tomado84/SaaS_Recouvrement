"use client";

import Link from "next/link";
import type { AttachmentAlert, EntryTarget } from "@/lib/domain/dossier-grouping";
import { normalizeRefKey } from "@/lib/domain/normalize";
import { conventionLabel, type ConventionOption } from "./entry-draft";
import type { EntryController } from "./entry-shell";

export const ALERT_LABELS: Record<AttachmentAlert, string> = {
  INSOLVENCY_DECLARE: "Débiteur en procédure collective : cette créance doit aussi être déclarée.",
  JUDICIAL_SEPARATE: "Un dossier de ce débiteur est au judiciaire : nouveau dossier séparé.",
  RENEGOTIATE: "Promesse ou échéancier en cours : à renégocier avec le débiteur.",
  DISPUTE_OPEN: "Litige en cours sur ce dossier.",
};

/** Récapitulatif facture par facture, choix demandés, puis « Créer le dossier ». */
export function EntryReview({ entry }: { entry: EntryController }) {
  const { review } = entry;
  if (!review) return null;
  const { draft, preview, dossierConventions } = review;
  const { plan, references } = preview;
  const conventions = new Map<string, ConventionOption>(
    (entry.mandants.find((m) => m.id === draft.mandantId)?.conventions ?? []).map((c) => [c.id, c]),
  );
  const convention = (id: string | undefined) => {
    const c = id === undefined ? undefined : conventions.get(id);
    return c ? conventionLabel(c) : "—";
  };
  const newTargets = plan.targets.filter((t) => t.kind === "NEW");
  const destination = (t: EntryTarget) => {
    if (t.kind === "EXISTING") return `Rattachée au dossier ${references[t.dossierId] ?? "—"} · convention ${convention(dossierConventions[t.dossierId])}`;
    const n = newTargets.indexOf(t) + 1;
    return `Nouveau dossier${newTargets.length > 1 ? ` n° ${n}` : ""} · convention ${convention(t.conventionId)}`;
  };

  const blocked = preview.debtorErrors.length > 0 || preview.invoiceErrors.length > 0 || plan.pending.length > 0 || plan.rejected.length > 0;
  const canCreate = !blocked && !entry.stale && !entry.busy;

  return (
    <div className="space-y-3">
      {/* Les messages eux-mêmes sont affichés une seule fois, dans le bloc débiteur. */}
      {preview.debtorErrors.length > 0 && <p className="text-sm text-red-600">Le débiteur est à corriger : voir le bloc Débiteur.</p>}
      <ul className="divide-y divide-slate-100 rounded-md border border-slate-200 text-sm">
        {draft.invoices.map((inv, i) => {
          const key = normalizeRefKey(inv.invoiceRef);
          const errors = preview.invoiceErrors.find((e) => e.index === i)?.messages ?? [];
          const target = plan.targets.find((t) => key !== null && t.invoiceKeys.includes(key));
          const pending = plan.pending.find((x) => x.invoiceKey === key);
          const rejected = plan.rejected.find((x) => x.invoiceKey === key);
          return (
            <li key={inv.key} className="space-y-1 p-3">
              <p className="font-medium">Facture {inv.invoiceRef.trim() || `n° ${i + 1}`}</p>
              {target && <p>{destination(target)}</p>}
              {target?.alerts.map((a) => <p key={a} className="text-amber-700">{ALERT_LABELS[a]}</p>)}
              {pending && (
                <label className="block">
                  <span className="label">{pending.need === "CONVENTION" ? "Plusieurs conventions conviennent : choisissez-en une" : "Plusieurs dossiers ouverts conviennent : choisissez celui à compléter"}</span>
                  <select
                    className="input"
                    value=""
                    disabled={entry.busy}
                    onChange={(e) => entry.choose(i, pending.need === "CONVENTION" ? { chosenConventionId: e.target.value } : { chosenDossierId: e.target.value })}
                  >
                    <option value="" disabled>— Choisir —</option>
                    {pending.options.map((id, k) => (
                      <option key={id} value={id}>
                        {pending.need === "CONVENTION" ? convention(id) : `${references[id] ?? id}${k === 0 ? " (le plus récent)" : ""}`}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {rejected?.reason === "NO_CONVENTION" && (
                <p className="text-red-600">
                  Aucune convention de ce mandant ne couvre cette date de prise en charge et ce type de débiteur.{" "}
                  <Link href={`/app/${entry.orgSlug}/mandants`} className="underline">Voir les mandants</Link>
                </p>
              )}
              {rejected?.reason === "INVALID_CHOICE" && <p className="text-red-600">Le choix fait n’est plus possible : vérifiez à nouveau.</p>}
              {errors.map((m) => <p key={m} className="text-red-600">{m}</p>)}
            </li>
          );
        })}
      </ul>
      {entry.stale && <p className="text-sm text-amber-700">La saisie a changé depuis la vérification : vérifiez à nouveau.</p>}
      <button type="button" className="btn" onClick={entry.commit} disabled={!canCreate}>
        {entry.busy ? "Enregistrement…" : "Créer le dossier"}
      </button>
    </div>
  );
}
