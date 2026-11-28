"use client";

import { useActionState } from "react";
import { forgotPassword } from "@/app/actions/account";

export function ForgotForm() {
  const [state, action, pending] = useActionState(forgotPassword, undefined);
  if (state?.message) {
    return <p className="rounded bg-green-50 p-3 text-sm text-green-800" aria-live="polite">{state.message}</p>;
  }
  return (
    <form action={action} className="space-y-4">
      <div>
        <label className="label" htmlFor="email">Email</label>
        <input className="input" id="email" name="email" type="email" autoComplete="username" maxLength={320} required />
      </div>
      <button className="btn w-full" disabled={pending}>{pending ? "Envoi…" : "Recevoir un lien"}</button>
    </form>
  );
}
