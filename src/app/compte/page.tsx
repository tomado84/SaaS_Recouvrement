import Link from "next/link";
import { redirect } from "next/navigation";
import { logout } from "@/app/actions/auth";
import { revokeSessionAction } from "@/app/actions/account";
import { listActiveSessions } from "@/lib/server/auth/sessions";
import { db } from "@/lib/server/db";
import { readSession } from "@/lib/server/session";
import { BackupCodesForm, ChangePasswordForm } from "./account-forms";

const DATE_FORMAT = new Intl.DateTimeFormat("fr-FR", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Paris" });

/** Libellé court d'un user-agent (navigateur et système), sans dépendance. */
function describeAgent(ua: string | null): string {
  if (!ua) return "Appareil inconnu";
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /Firefox\//.test(ua)
      ? "Firefox"
      : /Chrome\//.test(ua)
        ? "Chrome"
        : /Safari\//.test(ua)
          ? "Safari"
          : null;
  const os = /Windows/.test(ua)
    ? "Windows"
    : /Android/.test(ua)
      ? "Android"
      : /iPhone|iPad/.test(ua)
        ? "iOS"
        : /Mac OS X/.test(ua)
          ? "macOS"
          : /Linux/.test(ua)
            ? "Linux"
            : null;
  if (!browser && !os) return ua.slice(0, 60);
  return [browser, os].filter(Boolean).join(" · ");
}

/** Mon compte : accessible à toute session dont la 2FA est validée (hors agence). */
export default async function AccountPage() {
  const session = await readSession();
  if (!session) redirect("/login");
  if (!session.mfaVerified) redirect("/login/2fa");

  const user = await db.user.findUnique({
    where: { id: session.userId },
    select: {
      email: true,
      name: true,
      memberships: { where: { organization: { deletedAt: null } }, select: { organization: { select: { slug: true, name: true } } } },
    },
  });
  if (!user) redirect("/login");
  const sessions = await listActiveSessions(session.userId);

  return (
    <main className="mx-auto max-w-2xl space-y-6 px-4 py-8">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold">Mon compte</h1>
          <p className="text-sm text-slate-500">{user.name ? `${user.name} · ${user.email}` : user.email}</p>
        </div>
        <div className="flex flex-wrap gap-3 text-sm">
          {user.memberships.map((m) => (
            <Link key={m.organization.slug} href={`/app/${m.organization.slug}`} className="text-indigo-600 hover:underline">
              ← Retour à {m.organization.name}
            </Link>
          ))}
        </div>
      </div>

      <section className="card">
        <h2 className="mb-4 text-lg font-semibold">Changer de mot de passe</h2>
        <ChangePasswordForm email={user.email} />
      </section>

      <section className="card">
        <h2 className="text-lg font-semibold">Codes de secours</h2>
        <p className="mb-4 mt-1 text-sm text-slate-600">
          Ils remplacent votre application d&apos;authentification si vous n&apos;y avez plus accès. En générer de nouveaux rend
          les anciens inutilisables.
        </p>
        <BackupCodesForm />
      </section>

      <section className="card">
        <h2 className="mb-4 text-lg font-semibold">Sessions actives</h2>
        <ul className="divide-y divide-slate-100">
          {sessions.map((s) => {
            const current = s.id === session.sessionId;
            return (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                <div>
                  <div className="font-medium text-slate-800">
                    {describeAgent(s.userAgent)}
                    {current && <span className="ml-2 rounded bg-indigo-50 px-2 py-0.5 text-xs text-indigo-700">Cette session</span>}
                  </div>
                  <div className="text-xs text-slate-500">
                    {s.ip ?? "IP inconnue"} · ouverte le {DATE_FORMAT.format(s.createdAt)} · dernière activité le{" "}
                    {DATE_FORMAT.format(s.lastSeenAt)}
                  </div>
                </div>
                {!current && (
                  <form action={revokeSessionAction}>
                    <input type="hidden" name="sessionId" value={s.id} />
                    <button className="text-sm text-red-600 hover:underline">Révoquer</button>
                  </form>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      <form action={logout} className="text-center">
        <button className="text-sm text-indigo-600 hover:underline">Se déconnecter</button>
      </form>
    </main>
  );
}

// Page rendue à la requête (session).
export const instant = false;
