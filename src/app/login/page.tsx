import { safeNextPath } from "@/lib/domain/auth-rules";
import { LoginForm } from "./login-form";

const NOTICES: Record<string, string> = {
  "2fa": "Trop de codes erronés : votre session a été fermée. Reconnectez-vous.",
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
        {notice && <p className="mb-4 rounded bg-red-50 p-3 text-sm text-red-700">{notice}</p>}
        <LoginForm next={next} />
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
