"use client";

import { useActionState } from "react";
import { submitMfa } from "@/app/actions/auth";

export function MfaForm({ next }: { next: string | null }) {
  const [state, action, pending] = useActionState(submitMfa, undefined);
  return (
    <form action={action} className="space-y-4">
      {next && <input type="hidden" name="next" value={next} />}
      <div>
        <label className="label" htmlFor="code">Code</label>
        <input
          className="input font-mono tracking-widest"
          id="code"
          name="code"
          type="text"
          autoComplete="one-time-code"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={64}
          placeholder="123456 ou xxxxx-xxxxx"
          autoFocus
          required
        />
      </div>
      {state?.error && <p className="text-sm text-red-600" aria-live="polite">{state.error}</p>}
      <button className="btn w-full" disabled={pending}>{pending ? "Vérification…" : "Valider"}</button>
    </form>
  );
}
