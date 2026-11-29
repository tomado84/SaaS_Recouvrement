import Link from "next/link";
import { cookies } from "next/headers";
import { debtorBaseOf } from "@/lib/domain/dossier-entry-schema";
import { formatDateOnly } from "@/lib/domain/normalize";
import { db } from "@/lib/server/db";
import { listMandants } from "@/lib/server/queries";
import { requireOrg } from "@/lib/server/tenant";
import { debtorToDraft, emptyDraft, ENTRY_MODE_COOKIE, parseEntryMode, type EntryDraft, type MandantOption } from "./entry-draft";
import { EntryShell } from "./entry-shell";

export default async function NouveauDossierPage({ params, searchParams }: PageProps<"/app/[org]/dossiers/nouveau">) {
  const { org: slug } = await params;
  const sp = await searchParams;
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

  // Préremplissage (« Créer un nouveau dossier » depuis une fiche) : mandant et débiteur de l'agence uniquement.
  let initialDraft: EntryDraft | undefined;
  const mandantId = typeof sp.mandant === "string" ? sp.mandant : "";
  if (mandants.some((m) => m.id === mandantId)) {
    initialDraft = { ...emptyDraft(today), mandantId };
    const debtorId = typeof sp.debiteur === "string" ? sp.debiteur : "";
    const debtor = debtorId === "" ? null : await db.debtor.findFirst({ where: { id: debtorId, organizationId: ctx.org.id, mandantId } });
    if (debtor) initialDraft.debtor = { ...debtorToDraft(debtor), existingDebtorId: debtor.id, base: debtorBaseOf(debtor) };
  }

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
        <EntryShell orgSlug={slug} today={today} mandants={mandants} initialMode={mode} initialDraft={initialDraft} />
      )}
    </div>
  );
}
