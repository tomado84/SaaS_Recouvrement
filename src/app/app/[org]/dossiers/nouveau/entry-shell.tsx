"use client";

import { useReducer, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { commitEntryAction, loadDebtorAction, previewEntryAction } from "@/app/actions/dossier-entry";
import type { DebtorProposal, EntryPreview } from "@/lib/server/dossiers/entry";
import {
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
} from "./entry-draft";
import { EntryForm } from "./entry-form";

export type EntryReviewState = { draft: EntryDraft; preview: EntryPreview; dossierConventions: Record<string, string> };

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

function useEntryController(orgSlug: string, today: string, mandants: MandantOption[]): EntryController {
  const router = useRouter();
  const [draft, dispatch] = useReducer(entryReducer, today, emptyDraft);
  const [showErrors, setShowErrors] = useState(false);
  const [debtor, setDebtor] = useState<EntryController["debtor"]>(null);
  const [rejected, setRejected] = useState<string[]>([]);
  const [review, setReview] = useState<EntryReviewState | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, startTransition] = useTransition();
  const probeSeq = useRef(0);

  const apply = (action: EntryAction) => {
    const next = entryReducer(draft, action);
    dispatch(action);
    return next;
  };

  const checked = draftToInput(draft);
  const fieldErrors = showErrors && !checked.ok ? checked.fieldErrors : {};

  const showPreview = (d: EntryDraft, preview: EntryPreview, dossierConventions: Record<string, string>) => {
    setReview({ draft: d, preview, dossierConventions });
    setDebtor({ proposals: preview.debtorProposals, errors: preview.debtorErrors });
  };

  const probe = (d: EntryDraft = draft) => {
    const input = draftToProbe(d, today);
    if (input === null) return;
    const seq = ++probeSeq.current;
    void previewEntryAction(orgSlug, input).then((res) => {
      if (seq !== probeSeq.current || !res.preview) return; // réponse dépassée, ou erreur montrée à la vérification
      setDebtor({ proposals: res.preview.debtorProposals, errors: res.preview.debtorErrors });
    });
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

  const commit = () => {
    if (!review || review.draft !== draft) return;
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
      refresh(apply({ type: "useExistingDebtor", debtorId, fields: out.debtor }));
    });
  };

  const rejectProposal = (debtorId: string) => {
    setRejected((r) => [...r, debtorId]);
    if (draft.debtor.existingDebtorId === debtorId) refresh(apply({ type: "clearExistingDebtor" }));
  };

  const choose: EntryController["choose"] = (index, patch) => {
    refresh(apply({ type: "setInvoice", index, patch }));
  };

  const visible = debtor && { ...debtor, proposals: debtor.proposals.filter((p) => !rejected.includes(p.debtorId)) };

  return {
    orgSlug, today, mandants, draft, apply, fieldErrors,
    debtor: visible,
    review,
    stale: review !== null && review.draft !== draft,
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

export function EntryShell({ orgSlug, today, mandants, initialMode }: {
  orgSlug: string; today: string; mandants: MandantOption[]; initialMode: EntryMode;
}) {
  const [mode, setMode] = useState<EntryMode>(initialMode);
  const entry = useEntryController(orgSlug, today, mandants);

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
      {/* Tâche 8 : l'assistant pas à pas (mêmes blocs, même brouillon). D'ici là, le formulaire est affiché dans les deux modes. */}
      {mode === "assistant" && <p className="text-sm text-slate-500">L’assistant pas à pas sera bientôt disponible ; la saisie se fait sur une seule page.</p>}
      <EntryForm entry={entry} />
    </div>
  );
}
