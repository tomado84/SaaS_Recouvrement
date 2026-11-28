import Link from "next/link";
import type { ReactNode } from "react";
import { logout } from "@/app/actions/auth";
import { normalizeEmail } from "@/lib/domain/auth-rules";
import {
  INVITATION_INVALID,
  INVITATION_TOO_MANY,
  lookupInvitation,
  reserveInvitationAttempt,
} from "@/lib/server/auth/invitations";
import { db } from "@/lib/server/db";
import { getClientMeta, readSession } from "@/lib/server/session";
import { JoinForm, NewAccountForm } from "./accept-form";

const ROLE_LABELS: Record<string, string> = {
  OWNER: "Propriétaire",
  ADMIN: "Administrateur",
  MANAGER: "Responsable",
  AGENT: "Gestionnaire",
  ACCOUNTANT: "Comptable",
  VIEWER: "Lecture seule",
};

function Shell({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-8">
      <div className="card w-full max-w-sm">
        <h1 className="text-xl font-semibold">{title}</h1>
        {children}
      </div>
    </main>
  );
}

function Message({ text }: { text: string }) {
  return (
    <Shell title="Invitation">
      <p className="mt-4 rounded bg-red-50 p-3 text-sm text-red-700">{text}</p>
    </Shell>
  );
}

/** Page publique (hors matcher du proxy) : acceptation d'une invitation. */
export default async function InvitationPage({ params }: PageProps<"/invitation/[token]">) {
  const { token } = await params;
  // readSession appelle connection() : rendu lié à la requête avant tout calcul de date.
  const session = await readSession();
  // Limite par IP réservée AVANT la recherche du jeton.
  if (!(await reserveInvitationAttempt(await getClientMeta()))) return <Message text={INVITATION_TOO_MANY} />;
  const invitation = await lookupInvitation(token);
  if (!invitation) return <Message text={INVITATION_INVALID} />;

  const intro = (
    <p className="mb-6 mt-1 text-sm text-slate-500">
      Vous êtes invité à rejoindre l&apos;agence <strong>{invitation.orgName}</strong> sur Mandato, avec le rôle :{" "}
      {ROLE_LABELS[invitation.role] ?? invitation.role}.
    </p>
  );

  if (!invitation.accountExists) {
    return (
      <Shell title="Créer votre compte">
        {intro}
        <NewAccountForm token={token} email={invitation.email} />
        <p className="mt-4 text-xs text-slate-500">
          Vous configurerez ensuite la double authentification, obligatoire pour accéder à l&apos;agence.
        </p>
      </Shell>
    );
  }

  const back = encodeURIComponent(`/invitation/${token}`);
  if (!session) {
    return (
      <Shell title="Rejoindre l'agence">
        {intro}
        <p className="mb-4 text-sm">Un compte existe déjà pour {invitation.email}. Connectez-vous pour accepter l&apos;invitation.</p>
        <Link href={`/login?next=${back}`} className="btn block w-full text-center">Se connecter</Link>
      </Shell>
    );
  }
  if (!session.mfaVerified) {
    return (
      <Shell title="Rejoindre l'agence">
        {intro}
        <p className="mb-4 text-sm">Terminez la double authentification pour accepter l&apos;invitation.</p>
        <Link href={`/login/2fa?next=${back}`} className="btn block w-full text-center">Continuer</Link>
      </Shell>
    );
  }

  const user = await db.user.findUnique({ where: { id: session.userId }, select: { email: true } });
  if (!user || normalizeEmail(user.email) !== invitation.email) {
    return (
      <Shell title="Rejoindre l'agence">
        {intro}
        <p className="mb-4 rounded bg-amber-50 p-3 text-sm text-amber-800">
          Cette invitation est destinée à {invitation.email}, mais vous êtes connecté avec une autre adresse
          {user ? ` (${user.email})` : ""}. Déconnectez-vous, puis rouvrez le lien de l&apos;invitation.
        </p>
        <form action={logout}>
          <button className="btn w-full">Se déconnecter</button>
        </form>
      </Shell>
    );
  }

  return (
    <Shell title="Rejoindre l'agence">
      {intro}
      <JoinForm token={token} orgName={invitation.orgName} />
    </Shell>
  );
}

// Page rendue à la requête (session, jeton).
export const instant = false;
