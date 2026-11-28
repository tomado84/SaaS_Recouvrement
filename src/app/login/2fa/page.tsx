import { redirect } from "next/navigation";
import { logout } from "@/app/actions/auth";
import { db } from "@/lib/server/db";
import { readSession } from "@/lib/server/session";
import { safeNextPath } from "@/lib/domain/auth-rules";
import { MfaForm } from "./mfa-form";

export default async function MfaPage({ searchParams }: PageProps<"/login/2fa">) {
  // `next` (ex. retour vers une invitation) : revalidé ici, transmis au formulaire puis revalidé par l'action.
  const next = safeNextPath((await searchParams).next);
  const session = await readSession();
  if (!session) redirect(next ? `/login?next=${encodeURIComponent(next)}` : "/login");
  if (session.mfaVerified) redirect(next ?? "/app");
  const user = await db.user.findUnique({ where: { id: session.userId }, select: { totpEnabledAt: true } });
  if (!user?.totpEnabledAt) redirect("/compte/2fa/activer");
  return (
    <main className="flex min-h-screen items-center justify-center px-4">
      <div className="card w-full max-w-sm">
        <h1 className="text-xl font-semibold">Double authentification</h1>
        <p className="mb-6 text-sm text-slate-500">
          Saisissez le code à 6 chiffres affiché par votre application d&apos;authentification, ou l&apos;un de vos codes de secours.
        </p>
        <MfaForm next={next} />
        <form action={logout} className="mt-4 text-center">
          <button className="text-sm text-indigo-600 hover:underline">Annuler et se déconnecter</button>
        </form>
      </div>
    </main>
  );
}

// Page rendue à la requête (session).
export const instant = false;
