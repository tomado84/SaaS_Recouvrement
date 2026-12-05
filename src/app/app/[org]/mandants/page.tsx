import Link from "next/link";
import { formatBps } from "@/lib/domain/money";
import { isPostalAddressComplete } from "@/lib/domain/normalize";
import { listMandants } from "@/lib/server/queries";
import { requireOrg } from "@/lib/server/tenant";
import { MandantForm } from "./mandant-form";

export default async function MandantsPage({ params }: PageProps<"/app/[org]/mandants">) {
  const { org: slug } = await params;
  const ctx = await requireOrg(slug);
  const mandants = await listMandants(ctx.org.id);
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Mandants</h1>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="card overflow-x-auto p-0 lg:col-span-2">
          <table className="w-full text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs text-slate-500">
              <tr><th className="px-4 py-2">Mandant</th><th className="px-4 py-2">Convention</th><th className="px-4 py-2">Périmètre</th><th className="px-4 py-2 text-right">Honoraires</th><th className="px-4 py-2 text-right">Dossiers</th></tr>
            </thead>
            <tbody>
              {mandants.map((m) => {
                const c = m.conventions[0];
                return (
                  <tr key={m.id} className="border-b border-slate-100">
                    <td className="px-4 py-2 font-medium">
                      {m.name}
                      <div className="text-xs font-normal text-slate-400">{m.siren && `SIREN ${m.siren}`}</div>
                      {!isPostalAddressComplete(m) && <div className="text-xs font-normal text-amber-700">Adresse postale incomplète</div>}
                      {ctx.can("mandant.write") && (
                        <Link href={`/app/${slug}/mandants/${m.id}`} className="text-xs font-normal text-indigo-600 hover:underline">Modifier les coordonnées</Link>
                      )}
                    </td>
                    <td className="px-4 py-2">{c?.reference ?? <span className="text-red-600">Aucune</span>}</td>
                    <td className="px-4 py-2">{c?.debtorScope}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{c ? formatBps(c.feeRateBps) : "—"}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{m._count.dossiers}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {ctx.can("mandant.write") && (
          <div className="card">
            <h2 className="mb-3 font-medium">Nouveau mandant</h2>
            <MandantForm orgSlug={slug} />
          </div>
        )}
      </div>
    </div>
  );
}
