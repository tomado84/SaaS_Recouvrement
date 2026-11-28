import Link from "next/link";
import { safeNextPath } from "@/lib/domain/auth-rules";
import { LoginForm } from "./login-form";

const NOTICES: Record<string, { text: string; tone: "error" | "success" }> = {
  "2fa": { text: "Trop de codes erronés : votre session a été fermée. Reconnectez-vous.", tone: "error" },
  "mot-de-passe": { text: "Mot de passe modifié. Connectez-vous.", tone: "success" },
};

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const { raison, next: rawNext } = await searchParams;
  const next = safeNextPath(rawNext);
  const notice = typeof raison === "string" ? NOTICES[raison] : undefined;
  return (
    <main className="flex min-h-screen items-center justify-center px-4">
      <div className="card w-full max-w-sm">
        <h1 className="text-xl font-semibold">Mandato</h1>
        <p className="mb-6 text-sm text-slate-500">Connexion à votre espace de recouvrement</p>
        {notice && (
          <p
            className={`mb-4 rounded p-3 text-sm ${notice.tone === "success" ? "bg-green-50 text-green-800" : "bg-red-50 text-red-700"}`}
          >
            {notice.text}
          </p>
        )}
        <LoginForm next={next} />
        <p className="mt-4 text-center text-sm">
          <Link href="/mot-de-passe/oublie" className="text-indigo-600 hover:underline">Mot de passe oublié ?</Link>
        </p>
        {process.env.NODE_ENV !== "production" && (
          <div className="mt-6 space-y-1 rounded bg-amber-50 p-3 text-xs text-amber-800">
            <p>
              Démo locale : <code>gestionnaire@demo.test</code> / <code>demo1234</code> (ou <code>responsable@demo.test</code>).
            </p>
            <p>
              Double authentification : ajoutez le secret TOTP de démonstration affiché par <code>npm run db:seed</code> (et
              indiqué dans le README) à une application d&apos;authentification, puis saisissez le code à 6 chiffres. Le seed
              affiche aussi le code valable au moment de son exécution (~30 s).
            </p>
          </div>
        )}
      </div>
    </main>
  );
}

// Page rendue à la requête (paramètre de recherche).
export const instant = false;
