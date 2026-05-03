const eur = new Intl.NumberFormat('de-DE', {
  style: 'currency',
  currency: 'EUR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

/** Format amounts as Euro for UI (locale de-DE: e.g. 1.234,56 €). */
export function formatEur(amount: number): string {
  return eur.format(amount)
}
