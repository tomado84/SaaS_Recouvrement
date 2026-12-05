"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { updateMandantAction } from "@/app/actions/mandants";
import { MandantContactFields, submitKeepingInput, type MandantContactValues } from "../mandant-form";

/** « Modifier les coordonnées » d'un mandant ; la complétude de ses dossiers est recalculée par le serveur. */
export function MandantContactForm({ orgSlug, mandantId, values }: { orgSlug: string; mandantId: string; values: MandantContactValues }) {
  const router = useRouter();
  const [state, setState] = useState<{ error?: string; ok?: boolean }>({});
  const [busy, startTransition] = useTransition();

  const submit = (formData: FormData) => {
    setState({});
    const data = Object.fromEntries([...formData.entries()].map(([k, v]) => [k, typeof v === "string" ? v : ""]));
    startTransition(async () => {
      const out = await updateMandantAction(orgSlug, mandantId, data);
      setState(out.error ? { error: out.error } : { ok: true });
      if (!out.error) router.refresh();
    });
  };

  return (
    <form onSubmit={submitKeepingInput(submit)} className="space-y-3">
      <MandantContactFields values={values} />
      {state.error && <p className="text-sm text-red-600" role="alert">{state.error}</p>}
      {state.ok && <p className="text-sm text-green-700" role="status">Coordonnées enregistrées.</p>}
      <button className="btn" disabled={busy}>Enregistrer les coordonnées</button>
    </form>
  );
}
