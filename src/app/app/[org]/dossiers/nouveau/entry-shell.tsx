"use client";

import { useReducer, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { commitEntryAction, loadDebtorAction, previewEntryAction } from "@/app/actions/dossier-entry";
import type { DebtorProposal, EntryPreview } from "@/lib/server/dossiers/entry";
import {
  draftKey,
  draftToInput,
  draftToProbe,
  emptyDraft,
  entryReducer,
  ENTRY_MODE_COOKIE,
  type EntryAction,
  type EntryDraft,
  type EntryMode,
  type InvoiceDraft,
  type MandantOption,
  type WizardStep,
  unansweredProposals,
  visibleDebtorInfo,
} from "./entry-draft";
import { EntryForm } from "./entry-form";
import { EntryWizard } from "./entry-wizard";

/** `key` : empreinte (draftKey) du brouillon vérifié ; `draft` sert à l'affichage facture par facture. */
export type EntryReviewState = { draft: EntryDraft; key: string; preview: EntryPreview; dossierConventions: Record<string, string> };
type DebtorInfo = { mandantId: string; proposals: DebtorProposal[]; errors: string[] };

/** État et opérations de la saisie, communs aux modes formulaire et assistant. */
export type EntryController = {
  orgSlug: string;
  today: string;
  mandants: MandantOption[];
  draft: EntryDraft;
  apply: (action: EntryAction) => EntryDraft;
  fieldErrors: Record<string, string>;
  /** Propositions et erreurs du débiteur issues du dernier aperçu (sortie de champ ou vérification). */
  debtor: { proposals: DebtorProposal[]; errors: string[] } | null;
  /** Propositions affichées sans réponse « Oui » / « Non » : bloquent la suite et la création. */
  unanswered: DebtorProposal[];
  review: EntryReviewState | null;
  /** La saisie a changé depuis la dernière vérification. */
  stale: boolean;
  message: string | null;
  busy: boolean;
  probe: () => void;
  verify: (draft?: EntryDraft) => boolean;
  commit: () => void;
  acceptProposal: (debtorId: string) => void;
  rejectProposal: (debtorId: string) => void;
  choose: (index: number, patch: Pick<InvoiceDraft, "chosenConventionId" | "chosenDossierId">) => void;
};

function useEntryController(orgSlug: string, today: string, mandants: MandantOption[], initialDraft?: EntryDraft): EntryController {
  const router = useRouter();
  const [initial] = useState(() => initialDraft ?? emptyDraft(today));
  const [draft, dispatch] = useReducer(entryReducer, initial);
  // Dernier brouillon connu, tenu à jour par `apply` (seul point de modification) : les suites
  // asynchrones (après un await) partent du brouillon réel et non de celui capturé au clic.
  const latest = useRef(initial);
  const [showErrors, setShowErrors] = useState(false);
  const [debtor, setDebtor] = useState<DebtorInfo | null>(null);
  const [review, setReview] = useState<EntryReviewState | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, startTransition] = useTransition();
  const probeSeq = useRef(0);

  const apply = (action: EntryAction) => {
    const next = entryReducer(latest.current, action);
    latest.current = next;
    dispatch(action);
    if (action.type === "setMandant") {
      probeSeq.current++; // recherche en vol pour l'ancien mandant : ignorée
      setDebtor(null);
    }
    return next;
  };

  const checked = draftToInput(draft);
  const fieldErrors = showErrors && !checked.ok ? checked.fieldErrors : {};

  const showPreview = (d: EntryDraft, preview: EntryPreview, dossierConventions: Record<string, string>) => {
    setReview({ draft: d, key: draftKey(d), preview, dossierConventions });
    setDebtor({ mandantId: d.mandantId, proposals: preview.debtorProposals, errors: preview.debtorErrors });
  };

  const probe = (d: EntryDraft = draft) => {
    const input = draftToProbe(d, today);
    if (input === null) return;
    const seq = ++probeSeq.current;
    previewEntryAction(orgSlug, input).then((res) => {
      if (seq !== probeSeq.current || !res.preview) return; // réponse dépassée, ou erreur montrée à la vérification
      setDebtor({ mandantId: input.mandantId, proposals: res.preview.debtorProposals, errors: res.preview.debtorErrors });
    }).catch(() => {}); // recherche d'appoint : un échec ne bloque rien, « Vérifier » le signalera
  };

  const verify = (d: EntryDraft = draft) => {
    const res = draftToInput(d);
    setShowErrors(true);
    if (!res.ok) {
      setMessage("Certains champs sont à corriger.");
      return false;
    }
    setMessage(null);
    probeSeq.current++; // l'aperçu complet remplace toute recherche en cours
    startTransition(async () => {
      const out = await previewEntryAction(orgSlug, res.input);
      if (out.error || !out.preview) {
        setMessage(out.error ?? "Aperçu impossible.");
        return;
      }
      showPreview(d, out.preview, out.dossierConventions ?? {});
    });
    return true;
  };

  /** Après un choix : nouvel aperçu complet si une vérification est affichée, sinon simple recherche. */
  const refresh = (next: EntryDraft) => {
    if (review) verify(next);
    else probe(next);
  };

  const stale = review !== null && review.key !== draftKey(draft);

  const commit = () => {
    if (!review || stale) return;
    const res = draftToInput(draft);
    if (!res.ok) return;
    setMessage(null);
    startTransition(async () => {
      const out = await commitEntryAction(orgSlug, res.input, review.preview.fingerprint);
      if (out.error || !out.result) {
        setMessage(out.error ?? "Enregistrement impossible.");
        return;
      }
      const result = out.result;
      if (result.status === "OK") {
        const ids = result.dossiers.map((x) => x.dossierId);
        router.push(`/app/${orgSlug}/dossiers/${ids[0]}?saisie=${ids.join(",")}`);
        return;
      }
      showPreview(draft, result.preview, out.dossierConventions ?? {});
      if (result.status === "CHANGED" && result.debtor) {
        // Débiteur modifié par ailleurs : coordonnées rechargées, saisies du gestionnaire conservées.
        apply({ type: "rebaseDebtor", base: result.debtor });
        setMessage("Les coordonnées du débiteur ont été modifiées entre-temps : elles ont été rechargées (vos modifications sont conservées). Relisez-les puis vérifiez à nouveau.");
        return;
      }
      setMessage(result.status === "CHANGED"
        ? "La situation a changé, vérifiez à nouveau"
        : "La saisie comporte des erreurs : corrigez-les puis vérifiez à nouveau.");
    });
  };

  const acceptProposal = (debtorId: string) => {
    const mandantId = draft.mandantId;
    startTransition(async () => {
      const out = await loadDebtorAction(orgSlug, mandantId, debtorId);
      if (out.error || !out.debtor) {
        setMessage(out.error ?? "Débiteur introuvable.");
        return;
      }
      if (latest.current.mandantId !== mandantId) return; // mandant changé pendant le chargement
      refresh(apply({ type: "useExistingDebtor", debtorId, base: out.debtor }));
    });
  };

  const rejectProposal = (debtorId: string) => {
    // Le refus fait partie de la saisie (envoyé au serveur) : nouvel aperçu ou nouvelle recherche.
    refresh(apply({ type: "declineDebtor", debtorId }));
  };

  const choose: EntryController["choose"] = (index, patch) => {
    refresh(apply({ type: "setInvoice", index, patch }));
  };

  const visible = visibleDebtorInfo(debtor, draft);
  return {
    orgSlug, today, mandants, draft, apply, fieldErrors,
    debtor: visible,
    unanswered: unansweredProposals(visible, draft),
    review,
    stale,
    message, busy,
    probe: () => probe(),
    verify,
    commit, acceptProposal, rejectProposal, choose,
  };
}

const MODES: { mode: EntryMode; label: string }[] = [
  { mode: "assistant", label: "Assistant" },
  { mode: "formulaire", label: "Formulaire" },
];

/** Dernier mode choisi, mémorisé un an sur ce navigateur. */
function rememberMode(mode: EntryMode) {
  document.cookie = `${ENTRY_MODE_COOKIE}=${mode}; max-age=${60 * 60 * 24 * 365}; path=/; SameSite=Lax`;
}

/** `initialDraft` : saisie préremplie (« Créer un nouveau dossier » depuis une fiche). */
export function EntryShell({ orgSlug, today, mandants, initialMode, initialDraft }: {
  orgSlug: string; today: string; mandants: MandantOption[]; initialMode: EntryMode; initialDraft?: EntryDraft;
}) {
  const [mode, setMode] = useState<EntryMode>(initialMode);
  const entry = useEntryController(orgSlug, today, mandants, initialDraft);
  // L'étape vit ici : passer en mode formulaire démonte l'assistant sans perdre où l'on en était.
  const [step, setStep] = useState<WizardStep>(1);
  const [maxStep, setMaxStep] = useState<WizardStep>(1); // étape la plus avancée atteinte
  const goStep = (s: WizardStep) => {
    setStep(s);
    setMaxStep((m) => (s > m ? s : m));
  };

  const select = (m: EntryMode) => {
    setMode(m);
    rememberMode(m);
  };

  return (
    <div className="space-y-4">
      <div className="inline-flex rounded-md border border-slate-300 p-0.5 text-sm" role="group" aria-label="Mode de saisie">
        {MODES.map(({ mode: m, label }) => (
          <button
            key={m}
            type="button"
            onClick={() => select(m)}
            aria-pressed={mode === m}
            className={`rounded px-3 py-1 ${mode === m ? "bg-indigo-600 text-white" : "text-slate-600 hover:bg-slate-100"}`}
          >
            {label}
          </button>
        ))}
      </div>
      {mode === "assistant" ? <EntryWizard entry={entry} step={step} maxStep={maxStep} onStep={goStep} /> : <EntryForm entry={entry} />}
    </div>
  );
}
