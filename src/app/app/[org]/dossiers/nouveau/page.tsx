import Link from "next/link";
import { cookies } from "next/headers";
import { formatDateOnly } from "@/lib/domain/normalize";
import { listMandants } from "@/lib/server/queries";
import { requireOrg } from "@/lib/server/tenant";
import { ENTRY_MODE_COOKIE, parseEntryMode, type MandantOption } from "./entry-draft";
import { EntryShell } from "./entry-shell";

export default async function NouveauDossierPage({ params }: PageProps<"/app/[org]/dossiers/nouveau">) {
  const { org: slug } = await params;
  const ctx = await requireOrg(slug);
  const back = <Link href={`/app/${slug}/dossiers`} className="text-sm text-indigo-600 hover:underline">← Dossiers</Link>;

  if (!ctx.can("dossier.write")) {
    return (
      <div className="space-y-2">
        {back}
        <p className="text-sm text-slate-600">Votre rôle ne permet pas de créer un dossier.</p>
      </div>
    );
  }

  const mode = parseEntryMode((await cookies()).get(ENTRY_MODE_COOKIE)?.value);
  const mandants: MandantOption[] = (await listMandants(ctx.org.id)).map((m) => ({
    id: m.id,
    name: m.name,
    conventions: m.conventions.map((c) => ({
      id: c.id,
      reference: c.reference,
      validFrom: formatDateOnly(c.validFrom),
      validTo: c.validTo === null ? null : formatDateOnly(c.validTo),
      debtorScope: c.debtorScope,
      oneDossierPerClaim: c.oneDossierPerClaim,
    })),
  }));
  // « Aujourd'hui » au jour UTC, comme le contrôle serveur des dates futures.
  const today = new Date().toISOString().slice(0, 10);

  return (
    <div className="space-y-4">
      <div>
        {back}
        <h1 className="mt-2 text-2xl font-semibold">Nouveau dossier</h1>
      </div>
      {mandants.length === 0 ? (
        <p className="text-sm text-slate-600">
          Aucun mandant dans cette agence. <Link href={`/app/${slug}/mandants`} className="text-indigo-600 hover:underline">Créer un mandant</Link>
        </p>
      ) : (
        <EntryShell orgSlug={slug} today={today} mandants={mandants} initialMode={mode} />
      )}
    </div>
  );
}
