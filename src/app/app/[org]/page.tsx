import Link from "next/link";
import { STATUS_LABELS, type DossierStatus } from "@/lib/domain/dossier-status";
import { formatEUR, formatPercent } from "@/lib/domain/money";
import { dashboardStats } from "@/lib/server/queries";
import { requireOrg } from "@/lib/server/tenant";

export default async function Dashboard({ params }: PageProps<"/app/[org]">) {
  const { org: slug } = await params;
  const ctx = await requireOrg(slug);
  const s = await dashboardStats(ctx.org.id);
  const tiles = [
    { label: "Encours à recouvrer", value: formatEUR(s.outstanding) },
    { label: "Recouvré (cumul)", value: formatEUR(s.collected) },
    { label: "Taux de recouvrement", value: formatPercent(s.recoveryRate, 1) },
    { label: "Dossiers actifs", value: String(s.active) },
  ];
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Tableau de bord</h1>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {tiles.map((t) => (
          <div key={t.label} className="card">
            <div className="text-xs text-slate-500">{t.label}</div>
            <div className="mt-1 text-2xl font-semibold tabular-nums">{t.value}</div>
          </div>
        ))}
      </div>
      {s.prescriptionSoon > 0 && (
        <div className="rounded-md border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
          {s.prescriptionSoon} dossier(s) actif(s) avec une créance prescrite ou proche de la prescription (moins de 90 jours).
        </div>
      )}
      <div className="card">
        <h2 className="mb-3 font-medium">Dossiers par statut</h2>
        <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {Object.entries(s.byStatus).map(([status, n]) => (
            <li key={status}>
              <Link href={`/app/${slug}/dossiers?status=${status}`} className="flex justify-between rounded px-2 py-1 text-sm hover:bg-slate-50">
                <span>{STATUS_LABELS[status as DossierStatus]}</span>
                <span className="tabular-nums text-slate-500">{n}</span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
