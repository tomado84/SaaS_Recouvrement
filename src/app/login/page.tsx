import { LoginForm } from "./login-form";

export default function LoginPage() {
  return (
    <main className="flex min-h-screen items-center justify-center px-4">
      <div className="card w-full max-w-sm">
        <h1 className="text-xl font-semibold">Mandato</h1>
        <p className="mb-6 text-sm text-slate-500">Connexion à votre espace de recouvrement</p>
        <LoginForm />
        {process.env.NODE_ENV !== "production" && (
          <p className="mt-6 rounded bg-amber-50 p-3 text-xs text-amber-800">
            Démo locale : <code>gestionnaire@demo.test</code> / <code>demo1234</code> (ou <code>responsable@demo.test</code>)
          </p>
        )}
      </div>
    </main>
  );
}
