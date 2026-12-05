"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useActionState, useEffect } from "react";
import { confirmEnroll } from "@/app/actions/auth";

export type PendingEnrollment = { secret: string; qrDataUrl: string };

/** Clé affichée par groupes de 4 pour la saisie manuelle. */
function groupSecret(secret: string): string {
  return secret.match(/.{1,4}/g)?.join(" ") ?? secret;
}

export function EnrollForm({ enrollment }: { enrollment: PendingEnrollment | null }) {
  const [state, action, pending] = useActionState(confirmEnroll, undefined);
  const router = useRouter();
  const codes = state?.backupCodes;

  // 2FA déjà activée et aucun code à afficher : rien à faire ici.
  useEffect(() => {
    if (!enrollment && !codes) router.replace("/app");
  }, [enrollment, codes, router]);

  if (codes) {
    return (
      <div>
        <h1 className="text-xl font-semibold">Double authentification activée</h1>
        <p className="mb-4 mt-1 text-sm text-slate-600">
          Voici vos 10 codes de secours. Chacun ne sert qu&apos;une fois, si vous n&apos;avez plus accès à votre application
          d&apos;authentification. Notez-les et rangez-les en lieu sûr : ils ne seront plus affichés.
        </p>
        {state?.warning && <p className="mb-4 rounded bg-amber-50 p-3 text-sm text-amber-800">{state.warning}</p>}
        <ul className="mb-6 grid grid-cols-2 gap-2 rounded-md bg-slate-50 p-4 font-mono text-sm">
          {codes.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
        <Link href="/app" className="btn block w-full text-center">J&apos;ai noté mes codes</Link>
      </div>
    );
  }

  if (!enrollment) {
    return (
      <p className="text-sm text-slate-600">
        La double authentification est déjà activée sur votre compte.{" "}
        <Link href="/app" className="text-indigo-600 underline">Continuer</Link>
      </p>
    );
  }

  return (
    <div>
      <h1 className="text-xl font-semibold">Activer la double authentification</h1>
      <p className="mb-4 mt-1 text-sm text-slate-500">Obligatoire pour accéder aux données de votre agence.</p>
      <ol className="mb-4 list-decimal space-y-1 pl-5 text-sm text-slate-700">
        <li>Ouvrez une application d&apos;authentification (Google Authenticator, Microsoft Authenticator, Aegis…).</li>
        <li>Scannez ce QR code, ou saisissez la clé ci-dessous.</li>
        <li>Entrez le code à 6 chiffres affiché par l&apos;application.</li>
      </ol>
      {/* eslint-disable-next-line @next/next/no-img-element -- QR code en data URL généré côté serveur */}
      <img
        src={enrollment.qrDataUrl}
        alt="QR code à scanner avec votre application d'authentification"
        width={192}
        height={192}
        className="mx-auto mb-3"
      />
      <p className="mb-6 text-center text-xs text-slate-500">
        Clé de configuration : <code className="select-all break-all font-mono text-slate-800">{groupSecret(enrollment.secret)}</code>
      </p>
      <form action={action} className="space-y-4">
        <div>
          <label className="label" htmlFor="code">Code à 6 chiffres</label>
          <input
            className="input font-mono tracking-widest"
            id="code"
            name="code"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={7}
            required
          />
        </div>
        {state?.error && <p className="text-sm text-red-600" aria-live="polite">{state.error}</p>}
        <button className="btn w-full" disabled={pending}>{pending ? "Vérification…" : "Activer"}</button>
      </form>
    </div>
  );
}
