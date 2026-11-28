import Link from "next/link";
import { StatusBadge } from "@/components/status-badge";
import { STATUS_LABELS, type DossierStatus } from "@/lib/domain/dossier-status";
import { formatEUR } from "@/lib/domain/money";
import { listDossiers } from "@/lib/server/queries";
import { requireOrg } from "@/lib/server/tenant";

export default async function DossiersPage({ params, searchParams }: PageProps<"/app/[org]/dossiers">) {
  const { org: slug } = await params;
  const sp = await searchParams;
  const ctx = await requireOrg(slug);
  const status = typeof sp.status === "string" && sp.status in STATUS_LABELS ? (sp.status as DossierStatus) : undefined;
  const dossiers = await listDossiers(ctx.org.id, { status });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">Dossiers</h1>
        <div className="flex flex-wrap items-center gap-2">
          <form className="flex gap-2">
            <select name="status" defaultValue={status ?? ""} className="input w-auto">
              <option value="">Tous les statuts</option>
              {Object.entries(STATUS_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            <button className="btn-secondary">Filtrer</button>
          </form>
          {ctx.can("dossier.write") && <Link href={`/app/${slug}/dossiers/nouveau`} className="btn">Nouveau dossier</Link>}
        </div>
      </div>
      <div className="card overflow-x-auto p-0">
        <table className="w-full text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs text-slate-500">
            <tr>
              <th className="px-4 py-2">Référence</th>
              <th className="px-4 py-2">Débiteur</th>
              <th className="px-4 py-2">Mandant</th>
              <th className="px-4 py-2">Statut</th>
              <th className="px-4 py-2 text-right">Solde</th>
            </tr>
          </thead>
          <tbody>
            {dossiers.map((d) => (
              <tr key={d.id} className="border-b border-slate-100 hover:bg-slate-50">
                <td className="px-4 py-2"><Link href={`/app/${slug}/dossiers/${d.id}`} className="font-medium text-indigo-700 hover:underline">{d.reference}</Link></td>
                <td className="px-4 py-2">{d.debtor.name} <span className="text-xs text-slate-400">{d.debtor.type === "CONSUMER" ? "B2C" : "B2B"}</span></td>
                <td className="px-4 py-2">{d.mandant.name}</td>
                <td className="px-4 py-2"><StatusBadge status={d.status} /></td>
                <td className="px-4 py-2 text-right tabular-nums">{formatEUR(d.balance)}</td>
              </tr>
            ))}
            {dossiers.length === 0 && (
              <tr><td colSpan={5} className="px-4 py-8 text-center text-slate-500">Aucun dossier{status ? " avec ce statut" : ""}.{ctx.can("dossier.write") && !status && " Créez le premier avec « Nouveau dossier »."}</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
