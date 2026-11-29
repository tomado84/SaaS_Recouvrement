"use client";

import { useState } from "react";
import { DebtorFields, DebtorMatch } from "./debtor-fields";
import { MandantFields } from "./entry-form";
import { stepErrors, type WizardStep } from "./entry-draft";
import { EntryReview } from "./entry-review";
import type { EntryController } from "./entry-shell";
import { InvoiceFields } from "./invoice-fields";

const STEPS: { step: WizardStep; label: string }[] = [
  { step: 1, label: "Mandant" },
  { step: 2, label: "Débiteur" },
  { step: 3, label: "Créances" },
  { step: 4, label: "Vérification" },
];

/**
 * Mode assistant : les mêmes blocs que le formulaire, une étape à la fois. L'étape courante est
 * tenue par le parent (elle survit au passage en mode formulaire) ; seul l'affichage des erreurs
 * (après un « Continuer » refusé) est local.
 */
export function EntryWizard({ entry, step, maxStep, onStep }: { entry: EntryController; step: WizardStep; maxStep: WizardStep; onStep: (s: WizardStep) => void }) {
  const [showErrors, setShowErrors] = useState(false);
  const draft = entry.draft;
  const errors = stepErrors(draft, step);
  const shown = { ...entry, fieldErrors: showErrors ? errors : {} };

  // L'étape Débiteur n'est franchie qu'une fois chaque proposition de débiteur connu tranchée.
  const unanswered = entry.unanswered.length > 0;
  const valid = (s: WizardStep) => Object.keys(stepErrors(draft, s)).length === 0 && (s !== 2 || !unanswered);
  // Seules les étapes déjà atteintes sont cliquables, si toutes les précédentes sont encore valides.
  const reachable = (s: WizardStep) => s <= Math.max(step, maxStep) && ([1, 2, 3] as WizardStep[]).filter((x) => x < s).every(valid);

  const go = (s: WizardStep) => {
    if (s === step) return;
    setShowErrors(false);
    onStep(s);
    if (s === 4 && (entry.review === null || entry.stale)) entry.verify();
  };

  const next = () => {
    if (!valid(step)) {
      setShowErrors(true);
      return;
    }
    if (step < 4) go((step + 1) as WizardStep);
  };

  return (
    <div className="space-y-4">
      <ol className="flex flex-wrap gap-2 text-sm" aria-label="Étapes">
        {STEPS.map(({ step: s, label }) => (
          <li key={s}>
            <button
              type="button"
              disabled={!reachable(s)}
              onClick={() => go(s)}
              aria-current={s === step ? "step" : undefined}
              className={`rounded-full border px-3 py-1 ${s === step ? "border-indigo-600 bg-indigo-600 text-white" : "border-slate-300 text-slate-600 hover:bg-slate-100 disabled:opacity-40 disabled:hover:bg-transparent"}`}
            >
              {s}. {label}
            </button>
          </li>
        ))}
      </ol>

      <section className="card space-y-3">
        <h2 className="font-medium">{step}. {STEPS[step - 1].label}</h2>
        {step === 1 && <MandantFields entry={shown} />}
        {step === 2 && <DebtorFields entry={shown} />}
        {step === 3 && <InvoiceFields entry={shown} />}
        {step === 4 && (
          <div className="space-y-3">
            {entry.busy && entry.review === null && <p className="text-sm text-slate-500">Vérification en cours…</p>}
            {entry.message && <p className="text-sm text-red-600" role="alert">{entry.message}</p>}
            {((entry.review === null && !entry.busy) || entry.stale) && (
              <button type="button" className="btn-secondary" onClick={() => entry.verify()} disabled={entry.busy}>Vérifier</button>
            )}
            {unanswered && (
              <div className="space-y-2">
                <DebtorMatch entry={entry} />
              </div>
            )}
            <EntryReview entry={entry} />
          </div>
        )}
      </section>

      {showErrors && Object.keys(errors).length > 0 && (
        <p className="text-sm text-red-600" role="alert">Corrigez les champs signalés pour continuer.</p>
      )}
      {showErrors && step === 2 && Object.keys(errors).length === 0 && unanswered && (
        <p className="text-sm text-red-600" role="alert">Indiquez si le débiteur déjà connu est le bon (« Oui, c’est lui » ou « Non ») pour continuer.</p>
      )}
      <div className="flex justify-between">
        <button type="button" className="btn-secondary" disabled={step === 1} onClick={() => go((step - 1) as WizardStep)}>Retour</button>
        {step < 4 && <button type="button" className="btn" onClick={next}>Continuer</button>}
      </div>
    </div>
  );
}
