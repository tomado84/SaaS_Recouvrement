import { updateCompliance } from "@/app/actions/conformite";
import { getOrgComplianceIssues } from "@/lib/server/compliance";
import { db } from "@/lib/server/db";
import { requireOrg } from "@/lib/server/tenant";

const toInput = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : "");

export default async function ConformitePage({ params }: PageProps<"/app/[org]/conformite">) {
  const { org: slug } = await params;
  const ctx = await requireOrg(slug);
  const issues = await getOrgComplianceIssues(ctx.org.id);
  const accounts = await db.bankAccount.findMany({ where: { organizationId: ctx.org.id } });
  const o = ctx.org;
  const editable = ctx.can("org.settings");

  return (
    <div className="max-w-3xl space-y-6">
      <h1 className="text-2xl font-semibold">Conformité de l’agence</h1>
      <div className="card">
        <h2 className="mb-2 font-medium">Conditions d’exercice (art. R124-2 CPCE)</h2>
        {issues.length === 0 ? (
          <p className="text-sm text-green-700">Toutes les conditions sont renseignées : les envois aux débiteurs sont autorisés.</p>
        ) : (
          <ul className="list-disc space-y-1 pl-5 text-sm text-red-700">{issues.map((i) => <li key={i.code}>{i.message}</li>)}</ul>
        )}
      </div>
      <form action={updateCompliance} className="card space-y-4">
        <input type="hidden" name="orgSlug" value={slug} />
        <fieldset disabled={!editable} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div><label className="label">Assureur RC pro</label><input name="insurerName" defaultValue={o.insurerName ?? ""} className="input" /></div>
            <div><label className="label">N° de police</label><input name="insurancePolicyNumber" defaultValue={o.insurancePolicyNumber ?? ""} className="input" /></div>
            <div><label className="label">Échéance</label><input name="insuranceExpiresAt" type="date" defaultValue={toInput(o.insuranceExpiresAt)} className="input" /></div>
          </div>
          <div className="sm:w-1/3"><label className="label">Déclaration au procureur le</label><input name="prosecutorDeclaredAt" type="date" defaultValue={toInput(o.prosecutorDeclaredAt)} className="input" /></div>
          {editable && <button className="btn">Enregistrer</button>}
        </fieldset>
      </form>
      <div className="card">
        <h2 className="mb-2 font-medium">Comptes bancaires</h2>
        <ul className="text-sm">
          {accounts.map((a) => (
            <li key={a.id} className="flex justify-between border-t border-slate-100 py-2">
              <span>{a.label} · {a.iban.replace(/.(?=.{4})/g, "•")}</span>
              {a.isDedicated && <span className="rounded bg-green-100 px-2 text-xs text-green-800">Compte dédié fonds de tiers</span>}
            </li>
          ))}
          {accounts.length === 0 && <li className="text-slate-500">Aucun compte. Gestion des comptes : phase 2 (voir ROADMAP.md).</li>}
        </ul>
      </div>
      <p className="text-xs text-slate-400">Repères de conception, à faire valider par un professionnel du droit.</p>
    </div>
  );
}
