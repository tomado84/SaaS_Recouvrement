import Link from "next/link";
import { logout } from "@/app/actions/auth";
import { ROLE_LABELS } from "@/lib/domain/roles";
import { getOrgComplianceIssues } from "@/lib/server/compliance";
import { requireOrg } from "@/lib/server/tenant";

export default async function OrgLayout({ children, params }: LayoutProps<"/app/[org]">) {
  const { org: slug } = await params;
  const ctx = await requireOrg(slug);
  const issues = await getOrgComplianceIssues(ctx.org.id);
  const nav = [
    { href: `/app/${slug}`, label: "Tableau de bord" },
    { href: `/app/${slug}/dossiers`, label: "Dossiers" },
    { href: `/app/${slug}/mandants`, label: "Mandants" },
    { href: `/app/${slug}/conformite`, label: "Conformité" },
    ...(ctx.can("org.members") ? [{ href: `/app/${slug}/equipe`, label: "Équipe" }] : []),
    { href: "/compte", label: "Mon compte" },
  ];
  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <aside className="border-b border-slate-200 bg-white md:w-60 md:border-b-0 md:border-r">
        <div className="p-4">
          <div className="text-lg font-semibold text-indigo-700">Mandato</div>
          <div className="truncate text-xs text-slate-500">{ctx.org.name}</div>
        </div>
        <nav className="flex gap-1 overflow-x-auto px-2 pb-2 md:flex-col">
          {nav.map((n) => (
            <Link key={n.href} href={n.href} className="whitespace-nowrap rounded-md px-3 py-2 text-sm text-slate-700 hover:bg-slate-100">
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="hidden border-t border-slate-200 p-4 text-xs text-slate-500 md:block">
          <div className="truncate">{ctx.user.name ?? ctx.user.email}</div>
          <div className="mb-2">{ROLE_LABELS[ctx.role]}</div>
          <form action={logout}><button className="text-indigo-600 hover:underline">Se déconnecter</button></form>
        </div>
      </aside>
      <main className="flex-1 p-4 md:p-8">
        {issues.length > 0 && (
          <div className="mb-6 rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-800">
            <strong>Envois aux débiteurs bloqués</strong> — conditions d’exercice incomplètes (R124-2 CPCE).{" "}
            <Link href={`/app/${slug}/conformite`} className="underline">Compléter</Link>
          </div>
        )}
        {children}
      </main>
    </div>
  );
}

// Pages authentifiées rendues à la requête (session). Optimisation Suspense/streaming : voir ROADMAP.md.
export const instant = false;
