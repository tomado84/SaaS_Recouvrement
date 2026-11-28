import Link from "next/link";
import type { EditPolicy } from "@/lib/domain/completeness";
import type { ComplianceIssue } from "@/lib/domain/compliance";

/** Où corriger chaque motif : coordonnées du mandant, débiteur, ou bloc des créances de la fiche. */
export type FixLinks = { mandant: string | null; debtor: string | null; claims: string | null; addClaim: string | null };

function fixHref(code: string, links: FixLinks): string | null {
  switch (code) {
    case "MANDANT_ADDRESS_MISSING":
      return links.mandant;
    case "DEBTOR_NAME_MISSING":
    case "DEBTOR_CONTACT_MISSING":
    case "CONVENTION_SCOPE_MISMATCH": // le type de débiteur ne correspond pas à la convention
      return links.debtor;
    case "NO_CLAIM":
      return links.addClaim;
    default:
      return code.startsWith("CLAIM_") || code === "CONVENTION_NOT_APPLICABLE" ? links.claims : null;
  }
}

function IssueList({ items, links, tone }: { items: ComplianceIssue[]; links: FixLinks; tone: "red" | "amber" }) {
  return (
    <ul className="space-y-1 text-sm">
      {items.map((issue, i) => {
        const href = fixHref(issue.code, links);
        return (
          <li key={`${issue.code}-${i}`} className="flex flex-wrap items-baseline gap-x-2">
            <span className={tone === "red" ? "text-red-700" : "text-amber-700"}>{issue.message}</span>
            {href && <Link href={href} className="text-xs text-indigo-600 hover:underline">Corriger</Link>}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Bloc Complétude (spec §7.5 et §8) : Prêt / Incomplet et motifs avant relance ; une fois le
 * dossier engagé, les motifs restent affichés comme points bloquant les envois.
 */
export function CompletenessCard({ issues, warnings, policy, links }: {
  issues: ComplianceIssue[]; warnings: ComplianceIssue[]; policy: EditPolicy; links: FixLinks;
}) {
  if (policy === "READ_ONLY") return null;
  const ready = issues.length === 0;
  return (
    <div className="card space-y-3">
      <div className="flex items-center gap-2">
        <h2 className="font-medium">Complétude</h2>
        {policy === "FULL" && (
          <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${ready ? "bg-green-100 text-green-800" : "bg-red-100 text-red-800"}`}>
            {ready ? "Prêt" : "Incomplet"}
          </span>
        )}
      </div>
      {ready && policy === "FULL" && <p className="text-sm text-slate-600">Toutes les informations nécessaires à la relance sont réunies.</p>}
      {ready && policy === "LIMITED" && <p className="text-sm text-slate-600">Aucun point à corriger.</p>}
      {!ready && (
        <>
          {policy === "LIMITED" && (
            <p className="text-sm text-slate-600">Le dossier est déjà en relance : ces points bloqueront les prochains envois.</p>
          )}
          <IssueList items={issues} links={links} tone={policy === "FULL" ? "red" : "amber"} />
        </>
      )}
      {warnings.length > 0 && (
        <div className="space-y-1">
          <h3 className="text-xs font-medium text-slate-500">Avertissements</h3>
          <IssueList items={warnings} links={links} tone="amber" />
        </div>
      )}
    </div>
  );
}
