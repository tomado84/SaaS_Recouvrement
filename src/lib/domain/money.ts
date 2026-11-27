/** Montants en centimes (entiers). Jamais de flottants pour l'argent. */
export function formatEUR(cents: number): string {
  return new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" }).format(cents / 100);
}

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
