import type { Metadata } from "next";
import Link from "next/link";
import { NewPasswordForm } from "./new-password-form";

/**
 * Page publique (hors matcher du proxy). Le jeton n'est vérifié qu'à la soumission : la page
 * s'affiche à l'identique qu'il soit valable ou non (rien à deviner), l'action renvoie le message générique.
 */
export default async function NewPasswordPage({ params }: PageProps<"/mot-de-passe/nouveau/[token]">) {
  const { token } = await params;
  return (
    <main className="flex min-h-screen items-center justify-center px-4">
      <div className="card w-full max-w-sm">
        <h1 className="text-xl font-semibold">Nouveau mot de passe</h1>
        <p className="mb-6 text-sm text-slate-500">Choisissez le nouveau mot de passe de votre compte Mandato.</p>
        <NewPasswordForm token={token} />
        <p className="mt-6 text-center text-sm">
          <Link href="/mot-de-passe/oublie" className="text-indigo-600 hover:underline">Refaire une demande</Link>
        </p>
      </div>
    </main>
  );
}

// Le jeton figure dans l'URL : ne jamais le transmettre en en-tête Referer.
export const metadata: Metadata = { referrer: "no-referrer" };

// Page rendue à la requête (jeton).
export const instant = false;
