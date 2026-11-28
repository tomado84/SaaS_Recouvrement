import Link from "next/link";
import { ForgotForm } from "./forgot-form";

/** Page publique (hors matcher du proxy). */
export default function ForgotPasswordPage() {
  return (
    <main className="flex min-h-screen items-center justify-center px-4">
      <div className="card w-full max-w-sm">
        <h1 className="text-xl font-semibold">Mot de passe oublié</h1>
        <p className="mb-6 text-sm text-slate-500">
          Indiquez l&apos;adresse email de votre compte : nous vous enverrons un lien pour choisir un nouveau mot de passe.
        </p>
        <ForgotForm />
        <p className="mt-6 text-center text-sm">
          <Link href="/login" className="text-indigo-600 hover:underline">Retour à la connexion</Link>
        </p>
      </div>
    </main>
  );
}
