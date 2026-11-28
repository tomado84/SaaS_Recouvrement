import Link from "next/link";
import { notFound } from "next/navigation";
import { addNote, transitionDossier } from "@/app/actions/dossiers";
import { StatusBadge } from "@/components/status-badge";
import { APPROVAL_REQUIRED, STATUS_LABELS, allowedTransitions, type DossierStatus } from "@/lib/domain/dossier-status";
import { formatEUR } from "@/lib/domain/money";
import { getDossier } from "@/lib/server/queries";
import { requireOrg } from "@/lib/server/tenant";

const COMPONENT_LABELS: Record<string, string> = {
  PRINCIPAL: "Principal", INTEREST: "Intérêts", PENALTY: "Pénalités de retard",
  FIXED_INDEMNITY: "Indemnité forfaitaire", RECOVERY_FEE: "Frais (titre exécutoire)", OTHER: "Autre",
};
const fmtDate = (d: Date) => d.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" });

export default async function DossierPage({ params }: PageProps<"/app/[org]/dossiers/[id]">) {
  const { org: slug, id } = await params;
  const ctx = await requireOrg(slug);
  const d = await getDossier(ctx.org.id, id);
  if (!d) notFound();
  const transitions = ctx.can("dossier.write")
    ? allowedTransitions(d.status as DossierStatus).filter((t) => !APPROVAL_REQUIRED.includes(t) || ctx.can("dossier.approve"))
    : [];

  return (
    <div className="space-y-6">
      <div>
        <Link href={`/app/${slug}/dossiers`} className="text-sm text-indigo-600 hover:underline">← Dossiers</Link>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold">{d.reference}</h1>
          <StatusBadge status={d.status} />
        </div>
        <p className="text-sm text-slate-500">Mandant : {d.mandant.name} · convention {d.convention.reference}{d.debtor.clientRef && ` · code client ${d.debtor.clientRef}`}</p>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="card">
          <h2 className="mb-2 font-medium">Débiteur</h2>
          <p className="font-medium">{d.debtor.name}</p>
          <p className="text-xs text-slate-500">{d.debtor.type === "CONSUMER" ? "Consommateur (règles B2C)" : `Professionnel${d.debtor.siren ? ` · SIREN ${d.debtor.siren}` : ""}`}</p>
          <ul className="mt-2 space-y-1 text-sm">
            {d.debtor.emails.map((e) => <li key={e}>{e}</li>)}
            {d.debtor.phones.map((p) => <li key={p}>{p}</li>)}
            {d.debtor.addressLine1 && (
              <li className="text-slate-600">
                {[d.debtor.addressLine1, d.debtor.addressLine2, [d.debtor.postalCode, d.debtor.city].filter(Boolean).join(" ")].filter(Boolean).join(", ")}
              </li>
            )}
          </ul>
        </div>
        <div className="card">
          <h2 className="mb-2 font-medium">Solde</h2>
          <p className="text-3xl font-semibold tabular-nums">{formatEUR(d.balance)}</p>
          <p className="mt-1 text-xs text-slate-500">Honoraires {(d.convention.feeRateBps / 100).toFixed(2)} % · reversement sous {d.convention.remittanceDays} j</p>
        </div>
        <div className="card">
          <h2 className="mb-2 font-medium">Actions</h2>
          {transitions.length === 0 && <p className="text-sm text-slate-500">Aucune action disponible.</p>}
          <div className="flex flex-wrap gap-2">
            {transitions.map((t) => (
              <form key={t} action={transitionDossier}>
                <input type="hidden" name="orgSlug" value={slug} />
                <input type="hidden" name="dossierId" value={d.id} />
                <input type="hidden" name="to" value={t} />
                <button className={APPROVAL_REQUIRED.includes(t) ? "btn" : "btn-secondary"}>{STATUS_LABELS[t]}</button>
              </form>
            ))}
          </div>
          <p className="mt-3 text-xs text-slate-400">Mise en demeure, judiciaire et irrécouvrable : réservé aux responsables.</p>
        </div>
      </div>

      <div className="card overflow-x-auto">
        <h2 className="mb-3 font-medium">Créances</h2>
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-slate-500">
            <tr><th className="py-1">Libellé</th><th>Composante</th><th className="text-right">Réclamé</th><th className="text-right">Payé</th><th className="pl-4">Prescription</th></tr>
          </thead>
          <tbody>
            {d.claims.flatMap((c) =>
              c.lines.map((l, i) => (
                <tr key={l.id} className="border-t border-slate-100">
                  <td className="py-1">{i === 0 ? c.label : ""}</td>
                  <td>{COMPONENT_LABELS[l.component]}</td>
                  <td className="text-right tabular-nums">{formatEUR(l.amount)}</td>
                  <td className="text-right tabular-nums">{formatEUR(l.paid)}</td>
                  <td className="pl-4">
                    {i === 0 && (
                      <span className={c.prescription === "OK" ? "text-slate-600" : "font-medium text-red-600"}>
                        {fmtDate(c.prescriptionDate)}{c.prescription === "SOON" && " · proche"}{c.prescription === "PRESCRIBED" && " · prescrite"}
                      </span>
                    )}
                  </td>
                </tr>
              )),
            )}
          </tbody>
        </table>
      </div>

      <div className="card">
        <h2 className="mb-3 font-medium">Historique</h2>
        {ctx.can("dossier.write") && (
          <form action={addNote} className="mb-4 flex gap-2">
            <input type="hidden" name="orgSlug" value={slug} />
            <input type="hidden" name="dossierId" value={d.id} />
            <input name="note" className="input" placeholder="Ajouter une note (compte rendu d'appel…)" required maxLength={2000} />
            <button className="btn">Ajouter</button>
          </form>
        )}
        <ol className="space-y-3">
          {d.events.map((e) => {
            const p = (e.payload ?? {}) as Record<string, string>;
            return (
              <li key={e.id} className="border-l-2 border-indigo-200 pl-3 text-sm">
                <div className="text-xs text-slate-400">{e.createdAt.toLocaleString("fr-FR", { timeZone: "Europe/Paris" })} · {e.actorType}</div>
                {e.type === "STATUS_CHANGED" && <div>Statut : {STATUS_LABELS[p.from as DossierStatus]} → {STATUS_LABELS[p.to as DossierStatus]}</div>}
                {e.type === "NOTE" && <div>{p.note}</div>}
                {e.type !== "STATUS_CHANGED" && e.type !== "NOTE" && <div>{e.type}{p.message && ` — ${p.message}`}</div>}
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
