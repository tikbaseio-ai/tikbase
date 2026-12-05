/** "$12.4K". Callers decide what an absent figure looks like (see NA); this only formats numbers. */
export function formatMoney(n: number): string {
  if (n >= 1_000_000) return '$' + (n / 1_000_000).toFixed(1).replace(/\.0$/, '') + 'M';
  if (n >= 1_000) return '$' + (n / 1_000).toFixed(1).replace(/\.0$/, '') + 'K';
  return '$' + n.toFixed(2);
}

const PRICE = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** A unit price, in full with a thousands separator: "$9,878.70". Not for totals (see formatMoney). */
export function formatPrice(n: number): string {
  return PRICE.format(n);
}
