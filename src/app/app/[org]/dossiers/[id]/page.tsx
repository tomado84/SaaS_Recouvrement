import Link from "next/link";
import { notFound } from "next/navigation";
import { addNote, transitionDossier } from "@/app/actions/dossiers";
import { StatusBadge } from "@/components/status-badge";
import { editPolicy, requiresCompleteness } from "@/lib/domain/completeness";
import { APPROVAL_REQUIRED, STATUS_LABELS, allowedTransitions, type DossierStatus } from "@/lib/domain/dossier-status";
import { formatEUR } from "@/lib/domain/money";
import { formatDateOnly } from "@/lib/domain/normalize";
import { loadCompleteness } from "@/lib/server/dossiers/sync";
import { entryOutcome, eventActorNames, getDossier } from "@/lib/server/queries";
import { requireOrg } from "@/lib/server/tenant";
import { actorLabel, alertLabel, eventLabel } from "../labels";
import { COMPONENT_LABELS } from "../nouveau/entry-draft";
import { AddClaim, ClaimItem } from "./claim-editor";
import { CompletenessCard } from "./completeness-card";

const toIsoDay = (d: Date) => d.toISOString().slice(0, 10);

export default async function DossierPage({ params, searchParams }: PageProps<"/app/[org]/dossiers/[id]">) {
  const { org: slug, id } = await params;
  const sp = await searchParams;
  const ctx = await requireOrg(slug);
  const d = await getDossier(ctx.org.id, id);
  if (!d) notFound();

  const status = d.status as DossierStatus;
  const canWrite = ctx.can("dossier.write");
  const policy = editPolicy(status);
  const editable = canWrite && policy !== "READ_ONLY";
  const completeness = await loadCompleteness(ctx.org.id, d.id);
  // « Prêt » et « Amiable » (depuis Prêt ou Suspendu) ne sont proposés que pour un dossier complet
  // (le service le refuse aussi).
  const blockedByIssues = (t: DossierStatus) => requiresCompleteness(status, t) && completeness.issues.length > 0;
  const transitions = canWrite
    ? allowedTransitions(status).filter((t) => (!APPROVAL_REQUIRED.includes(t) || ctx.can("dossier.approve")) && !blockedByIssues(t))
    : [];
  const heldBack = canWrite ? allowedTransitions(status).filter(blockedByIssues) : [];
  const actorNames = await eventActorNames(d.events);

  // Bandeau après une saisie : seuls les dossiers de cette agence sont listés.
  const saisie = typeof sp.saisie === "string" ? sp.saisie.split(",").map((s) => s.trim()).filter((s) => s !== "") : [];
  const outcome = await entryOutcome(ctx.org.id, saisie);

  const base = `/app/${slug}/dossiers/${d.id}`;
  const links = {
    mandant: ctx.can("mandant.write") ? `/app/${slug}/mandants/${d.mandantId}?dossier=${d.id}` : null,
    debtor: editable ? `${base}/debiteur` : null,
    claims: editable ? `${base}#creances` : null,
    addClaim: editable ? `${base}?ajout=1#creances` : null,
  };
  const newDossierHref = `/app/${slug}/dossiers/nouveau?mandant=${d.mandantId}&debiteur=${d.debtorId}`;
  const today = toIsoDay(new Date()); // jour UTC, comme le contrôle serveur des dates futures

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

      {outcome.length > 0 && (
        <div className="rounded-md border border-green-200 bg-green-50 p-3 text-sm text-green-900" role="status">
          {outcome.length === 1 ? (
            <p>{outcome[0].attached ? "Facture ajoutée au dossier " : "Dossier "}<Link href={`/app/${slug}/dossiers/${outcome[0].id}`} className="font-medium underline">{outcome[0].reference}</Link>{outcome[0].attached ? "." : " créé."}</p>
          ) : (
            <>
              <p className="font-medium">Saisie enregistrée : {outcome.length} dossiers concernés.</p>
              <ul className="mt-1 space-y-0.5">
                {outcome.map((o) => (
                  <li key={o.id}>
                    <Link href={`/app/${slug}/dossiers/${o.id}`} className="underline">{o.reference}</Link> — {o.attached ? "facture ajoutée" : "dossier créé"}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}

      {d.alerts.length > 0 && (
        <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900" role="alert">
          <ul className="space-y-0.5">{d.alerts.map((code) => <li key={code}>{alertLabel(code)}</li>)}</ul>
        </div>
      )}

      <CompletenessCard issues={completeness.issues} warnings={completeness.warnings} policy={policy} links={links} />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="card">
          <div className="mb-2 flex items-start justify-between gap-2">
            <h2 className="font-medium">Débiteur</h2>
            {editable && <Link href={`${base}/debiteur`} className="text-xs text-indigo-600 hover:underline">Modifier le débiteur</Link>}
          </div>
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
          {heldBack.length > 0 && (
            <p className="mb-2 text-xs text-slate-500">
              {heldBack.map((t) => `« ${STATUS_LABELS[t]} »`).join(" et ")} {heldBack.length > 1 ? "seront possibles" : "sera possible"} une fois les motifs de complétude corrigés.
            </p>
          )}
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

      <div id="creances" className="card space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-medium">Créances</h2>
          {policy === "READ_ONLY" && <p className="text-xs text-slate-500">Dossier clôturé : lecture seule.</p>}
        </div>
        {d.claims.length === 0 && <p className="text-sm text-slate-500">Aucune créance.</p>}
        {d.claims.map((c) => (
          <ClaimItem
            key={c.id}
            orgSlug={slug}
            claimId={c.id}
            claim={{
              invoiceRef: c.invoiceRef, label: c.label, originDate: toIsoDay(c.originDate), entrustedAt: toIsoDay(c.entrustedAt),
              hasEnforceableTitle: c.hasEnforceableTitle, lines: c.lines.map((l) => ({ component: l.component, amount: l.amount })),
            }}
            debtorType={d.debtor.type}
            policy={canWrite ? policy : "READ_ONLY"}
            today={today}
            newDossierHref={newDossierHref}
          >
            <p className="text-sm">
              <span className="font-medium">Facture {c.invoiceRef}</span>{c.label && ` · ${c.label}`}
            </p>
            <p className="text-xs text-slate-500">
              Exigible le {formatDateOnly(c.originDate)} · prise en charge le {formatDateOnly(c.entrustedAt)}{c.hasEnforceableTitle && " · titre exécutoire"} · prescription{" "}
              <span className={c.prescription === "OK" ? "" : "font-medium text-red-600"}>
                {formatDateOnly(c.prescriptionDate)}{c.prescription === "SOON" && " · proche"}{c.prescription === "PRESCRIBED" && " · prescrite"}
              </span>
            </p>
            <table className="mt-1 w-full text-sm">
              <thead className="text-left text-xs text-slate-500">
                <tr><th className="py-1">Composante</th><th className="text-right">Réclamé</th><th className="text-right">Payé</th></tr>
              </thead>
              <tbody>
                {c.lines.map((l) => (
                  <tr key={l.id} className="border-t border-slate-100">
                    <td className="py-1">{COMPONENT_LABELS[l.component]}</td>
                    <td className="text-right tabular-nums">{formatEUR(l.amount)}</td>
                    <td className="text-right tabular-nums">{formatEUR(l.paid)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ClaimItem>
        ))}
        {editable && (
          <div className="border-t border-slate-100 pt-3">
            <AddClaim
              orgSlug={slug}
              dossierId={d.id}
              debtorType={d.debtor.type}
              today={today}
              newDossierHref={newDossierHref}
              startOpen={sp.ajout === "1"}
            />
          </div>
        )}
      </div>

      <div className="card">
        <h2 className="mb-3 font-medium">Historique</h2>
        {canWrite && (
          <form action={addNote} className="mb-4 flex gap-2">
            <input type="hidden" name="orgSlug" value={slug} />
            <input type="hidden" name="dossierId" value={d.id} />
            <input name="note" className="input" placeholder="Ajouter une note (compte rendu d'appel…)" required maxLength={2000} />
            <button className="btn">Ajouter</button>
          </form>
        )}
        <ol className="space-y-3">
          {d.events.map((e) => (
            <li key={e.id} className="border-l-2 border-indigo-200 pl-3 text-sm">
              <div className="text-xs text-slate-400">{e.createdAt.toLocaleString("fr-FR", { timeZone: "Europe/Paris" })} · {actorLabel(e.actorType, e.actorId === null ? undefined : actorNames.get(e.actorId))}</div>
              <div className={e.type === "ALERT" ? "text-amber-700" : undefined}>{eventLabel(e.type, e.payload)}</div>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
