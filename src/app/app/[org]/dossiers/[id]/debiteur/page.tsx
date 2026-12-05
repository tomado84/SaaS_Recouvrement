import Link from "next/link";
import { notFound } from "next/navigation";
import { StatusBadge } from "@/components/status-badge";
import { editPolicy, isEngaged } from "@/lib/domain/completeness";
import { getDossierDebtor } from "@/lib/server/queries";
import { requireOrg } from "@/lib/server/tenant";
import { debtorToDraft } from "../../nouveau/entry-draft";
import { DebtorForm } from "./debtor-form";

export default async function DebiteurPage({ params }: PageProps<"/app/[org]/dossiers/[id]/debiteur">) {
  const { org: slug, id } = await params;
  const ctx = await requireOrg(slug);
  const d = await getDossierDebtor(ctx.org.id, id);
  if (!d) notFound();
  const backHref = `/app/${slug}/dossiers/${d.id}`;
  const back = <Link href={backHref} className="text-sm text-indigo-600 hover:underline">← {d.reference}</Link>;

  const blocked = !ctx.can("dossier.write")
    ? "Votre rôle ne permet pas de modifier un débiteur."
    : editPolicy(d.status, isEngaged(d)) === "READ_ONLY" ? "Ce dossier est clôturé : il est en lecture seule." : null;
  // Type et SIREN changeraient le régime juridique d'une relance en cours (spec §9).
  const engaged = d.dossiers.find((x) => editPolicy(x.status, isEngaged(x)) === "LIMITED");
  const identityLock = engaged
    ? `Type et SIREN verrouillés : le dossier ${engaged.reference} est en relance.`
    : undefined;

  return (
    <div className="max-w-3xl space-y-4">
      <div>
        {back}
        <h1 className="mt-2 text-2xl font-semibold">Modifier le débiteur</h1>
        <p className="text-sm text-slate-500">{d.debtor.name} · mandant {d.mandant.name}</p>
      </div>
      {blocked ? (
        <p className="text-sm text-slate-600">{blocked}</p>
      ) : (
        <>
          <div className="rounded-md border border-indigo-200 bg-indigo-50 p-3 text-sm text-indigo-900">
            <p>Ces coordonnées s’appliquent à tous les dossiers de ce débiteur chez ce mandant :</p>
            <ul className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
              {d.dossiers.map((x) => (
                <li key={x.id} className="flex items-center gap-1">
                  <Link href={`/app/${slug}/dossiers/${x.id}`} className="underline">{x.reference}</Link>
                  <StatusBadge status={x.status} />
                </li>
              ))}
            </ul>
          </div>
          <section className="card">
            <DebtorForm orgSlug={slug} debtorId={d.debtor.id} initial={debtorToDraft(d.debtor)} identityLock={identityLock} backHref={backHref} />
          </section>
        </>
      )}
    </div>
  );
}
