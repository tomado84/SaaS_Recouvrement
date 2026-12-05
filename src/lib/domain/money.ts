/** Montants en centimes (entiers). Jamais de flottants pour l'argent. */
export function formatEUR(cents: number): string {
  return new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" }).format(cents / 100);
}

/** Pourcentage au format français (« 7,2 % ») ; `ratio` : 0.072 pour 7,2 %. */
export function formatPercent(ratio: number, fractionDigits: number): string {
  return new Intl.NumberFormat("fr-FR", {
    style: "percent", minimumFractionDigits: fractionDigits, maximumFractionDigits: fractionDigits,
  }).format(ratio);
}

/** Taux en points de base au format français (1200 → « 12,00 % »). */
export const formatBps = (bps: number): string => formatPercent(bps / 10_000, 2);

/** Applique un taux en points de base (1500 = 15 %) avec arrondi au centime. */
export function applyBps(cents: number, bps: number): number {
  return Math.round((cents * bps) / 10_000);
}

/** Convertit « 1 234,56 » ou « 1234.56 » en centimes. */
export function parseEuroToCents(input: string): number {
  const normalized = input.replace(/\s| /g, "").replace(",", ".");
  const value = Number(normalized);
  if (!Number.isFinite(value)) throw new Error(`Montant invalide : ${input}`);
  return Math.round(value * 100);
}
