import Link from "next/link";
import { notFound } from "next/navigation";
import { isPostalAddressComplete } from "@/lib/domain/normalize";
import { getMandant } from "@/lib/server/queries";
import { requireOrg } from "@/lib/server/tenant";
import { MandantContactForm } from "./mandant-contact-form";

export default async function MandantPage({ params, searchParams }: PageProps<"/app/[org]/mandants/[id]">) {
  const { org: slug, id } = await params;
  const sp = await searchParams;
  const ctx = await requireOrg(slug);
  const m = await getMandant(ctx.org.id, id);
  if (!m) notFound();
  // Retour vers la fiche d'où vient « Corriger » (simple lien : la fiche revérifie l'agence).
  const dossierId = typeof sp.dossier === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(sp.dossier) ? sp.dossier : null;

  return (
    <div className="max-w-2xl space-y-4">
      <div className="flex flex-wrap gap-x-4">
        <Link href={`/app/${slug}/mandants`} className="text-sm text-indigo-600 hover:underline">← Mandants</Link>
        {dossierId && <Link href={`/app/${slug}/dossiers/${dossierId}`} className="text-sm text-indigo-600 hover:underline">← Retour au dossier</Link>}
      </div>
      <div>
        <h1 className="text-2xl font-semibold">Modifier les coordonnées</h1>
        <p className="text-sm text-slate-500">{m.name}</p>
      </div>
      {!ctx.can("mandant.write") ? (
        <p className="text-sm text-slate-600">Votre rôle ne permet pas de modifier un mandant.</p>
      ) : (
        <section className="card space-y-3">
          {!isPostalAddressComplete(m) && (
            <p className="text-sm text-amber-700">Adresse postale incomplète : les dossiers de ce mandant restent Incomplets tant qu’elle n’est pas renseignée.</p>
          )}
          <MandantContactForm
            orgSlug={slug}
            mandantId={m.id}
            values={{
              name: m.name, siren: m.siren ?? "", email: m.email ?? "",
              addressLine1: m.addressLine1 ?? "", addressLine2: m.addressLine2 ?? "",
              postalCode: m.postalCode ?? "", city: m.city ?? "", country: m.country,
            }}
          />
          <p className="text-xs text-slate-500">Les conventions ne se modifient pas ici.</p>
        </section>
      )}
    </div>
  );
}
