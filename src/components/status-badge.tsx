import { STATUS_LABELS, isClosed, isSuspended, type DossierStatus } from "@/lib/domain/dossier-status";

export function StatusBadge({ status }: { status: string }) {
  const s = status as DossierStatus;
  const tone = isClosed(s)
    ? "bg-slate-100 text-slate-600"
    : isSuspended(s)
      ? "bg-amber-100 text-amber-800"
      : s === "FORMAL_NOTICE" || s === "TO_JUDICIAL"
        ? "bg-red-100 text-red-700"
        : "bg-indigo-100 text-indigo-700";
  return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${tone}`}>{STATUS_LABELS[s] ?? status}</span>;
}
