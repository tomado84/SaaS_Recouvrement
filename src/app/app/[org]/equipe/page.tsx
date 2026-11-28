import { canManageRole } from "@/lib/domain/auth-rules";
import { ROLE_LABELS, ROLES } from "@/lib/domain/roles";
import { listTeam } from "@/lib/server/auth/members";
import { requireOrg } from "@/lib/server/tenant";
import { InvitationActions, InviteForm } from "./invite-form";
import { MemberActions } from "./member-actions";

const DATE_TIME = new Intl.DateTimeFormat("fr-FR", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Paris" });
const DATE = new Intl.DateTimeFormat("fr-FR", { dateStyle: "short", timeZone: "Europe/Paris" });

export default async function TeamPage({ params }: PageProps<"/app/[org]/equipe">) {
  const { org: slug } = await params;
  const ctx = await requireOrg(slug);
  if (!ctx.can("org.members")) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-semibold">Équipe</h1>
        <div className="card text-sm text-slate-700">
          Accès refusé : la gestion de l&apos;équipe est réservée aux propriétaires et aux administrateurs de l&apos;agence.
        </div>
      </div>
    );
  }

  const { members, invitations } = await listTeam(ctx.org.id);
  const manageableRoles = ROLES.filter((r) => canManageRole(ctx.role, r));

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Équipe</h1>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <div className="card overflow-x-auto p-0">
            <table className="w-full text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs text-slate-500">
                <tr>
                  <th className="px-4 py-2">Membre</th>
                  <th className="px-4 py-2">Rôle</th>
                  <th className="px-4 py-2">2FA</th>
                  <th className="px-4 py-2">Dernière activité</th>
                  <th className="px-4 py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {members.map((m) => {
                  const self = m.userId === ctx.user.id;
                  const manageable = !self && canManageRole(ctx.role, m.role);
                  return (
                    <tr key={m.userId} className="border-b border-slate-100 align-top">
                      <td className="px-4 py-2">
                        <div className="font-medium">
                          {m.name ?? "—"}
                          {self && <span className="ml-2 rounded bg-indigo-50 px-2 py-0.5 text-xs text-indigo-700">Vous</span>}
                        </div>
                        <div className="text-xs text-slate-500">{m.email}</div>
                      </td>
                      <td className="px-4 py-2">{ROLE_LABELS[m.role]}</td>
                      <td className="px-4 py-2">
                        {m.mfaEnabled ? <span className="text-green-700">Oui</span> : <span className="text-amber-700">Non</span>}
                      </td>
                      <td className="px-4 py-2 tabular-nums">{m.lastSeenAt ? DATE_TIME.format(m.lastSeenAt) : "—"}</td>
                      <td className="px-4 py-2 text-right">
                        {manageable ? (
                          <MemberActions orgSlug={slug} userId={m.userId} role={m.role} roles={manageableRoles} />
                        ) : (
                          <span className="text-xs text-slate-400">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="card overflow-x-auto p-0">
            <h2 className="px-4 pt-4 font-medium">Invitations en attente</h2>
            {invitations.length === 0 ? (
              <p className="px-4 pb-4 pt-2 text-sm text-slate-500">Aucune invitation en attente.</p>
            ) : (
              <table className="mt-2 w-full text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs text-slate-500">
                  <tr>
                    <th className="px-4 py-2">Email</th>
                    <th className="px-4 py-2">Rôle</th>
                    <th className="px-4 py-2">Expire le</th>
                    <th className="px-4 py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {invitations.map((i) => (
                    <tr key={i.id} className="border-b border-slate-100 align-top">
                      <td className="px-4 py-2">{i.email}</td>
                      <td className="px-4 py-2">{ROLE_LABELS[i.role]}</td>
                      <td className="px-4 py-2 tabular-nums">{DATE.format(i.expiresAt)}</td>
                      <td className="px-4 py-2 text-right">
                        {canManageRole(ctx.role, i.role) ? (
                          <InvitationActions orgSlug={slug} invitationId={i.id} />
                        ) : (
                          <span className="text-xs text-slate-400">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>

        <div className="card h-fit">
          <h2 className="mb-3 font-medium">Inviter un membre</h2>
          <InviteForm orgSlug={slug} roles={manageableRoles} />
        </div>
      </div>
    </div>
  );
}

// Page authentifiée rendue à la requête (session).
export const instant = false;
