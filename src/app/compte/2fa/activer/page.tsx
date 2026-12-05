import { redirect } from "next/navigation";
import { logout } from "@/app/actions/auth";
import { beginEnrollment } from "@/lib/server/auth/login";
import { db } from "@/lib/server/db";
import { readSession } from "@/lib/server/session";
import { EnrollForm, type PendingEnrollment } from "./enroll-form";

export default async function EnrollPage() {
  const session = await readSession();
  if (!session) redirect("/login");
  const user = await db.user.findUnique({ where: { id: session.userId }, select: { totpEnabledAt: true } });
  if (!user) redirect("/login");

  let enrollment: PendingEnrollment | null = null;
  if (user.totpEnabledAt) {
    // Jamais de ré-enrôlement d'un compte déjà protégé : sinon le mot de passe suffirait à contourner la 2FA.
    if (!session.mfaVerified) redirect("/login/2fa");
    // 2FA validée : c'est notamment le nouveau rendu qui suit la confirmation (cookie renouvelé dans
    // l'action). Pas de redirect() ici, pour que le formulaire puisse afficher les codes de secours
    // renvoyés par l'action ; sans codes à afficher, le formulaire renvoie lui-même vers /app.
  } else {
    const { secret, qrDataUrl } = await beginEnrollment(session.userId, session.sessionId);
    enrollment = { secret, qrDataUrl };
  }

  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-8">
      <div className="card w-full max-w-md">
        <EnrollForm enrollment={enrollment} />
        {enrollment && (
          <form action={logout} className="mt-4 text-center">
            <button className="text-sm text-indigo-600 hover:underline">Annuler et se déconnecter</button>
          </form>
        )}
      </div>
    </main>
  );
}

// Page rendue à la requête (session).
export const instant = false;
