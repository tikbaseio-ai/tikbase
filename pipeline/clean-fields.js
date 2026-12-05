/**
 * Field hygiene for products, shared by the nightly pipeline and mirrored by
 * migrations/manual/2026-12-04-product-data-repair.sql (keep the two in step).
 *
 * - cleanTitle: decode the HTML entities TikTok leaves in titles, collapse runs
 *   of whitespace, trim. Never returns an empty string for a non-empty input
 *   that had real text.
 * - cleanPrice: a price at or under 0, not a number, or above MAX_PRICE is
 *   treated as missing (null). The estimator already treats >2000 as missing.
 * - lowerOnDisagreement: when two price readings differ by more than 3x, use the
 *   lower one (same rule as the estimator's price hygiene).
 */
export const MAX_PRICE = 2000;
export const PRICE_DISAGREEMENT_RATIO = 3;

export function cleanTitle(title) {
  if (typeof title !== "string") return title;
  return title
    .replace(/&trade;/gi, "\u2122")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

export function cleanPrice(v) {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n) || n <= 0 || n > MAX_PRICE) return null;
  return n;
}

export function lowerOnDisagreement(a, b) {
  const x = cleanPrice(a);
  const y = cleanPrice(b);
  if (x == null) return y;
  if (y == null) return x;
  const hi = Math.max(x, y);
  const lo = Math.min(x, y);
  return hi / lo > PRICE_DISAGREEMENT_RATIO ? lo : x;
}

/**
 * Nightly price sync: snapshots that carry a usable price (1 to MAX_PRICE) and the
 * stored price they may overwrite. The snapshot price is TikTok's listed minimum SKU
 * price; 7 live product pages fetched on 2026-12-04 matched it, while 669 stored
 * prices sat more than 3x below it (old reads, old shop-search parse). The caller
 * writes a row only where the stored price is still below price / PRICE_DISAGREEMENT_RATIO
 * (`.lt("sale_price", r.threshold)`), so a stored price is never lowered here and a
 * snapshot under $1 (a known glitchy reading) never overwrites anything.
 */
export function priceRaises(snapshots) {
  const out = new Map();
  for (const s of snapshots) {
    const n = Number(s.sale_price);
    if (!Number.isFinite(n) || n < 1 || n > MAX_PRICE) continue;
    out.set(String(s.product_id), {
      product_id: String(s.product_id),
      sale_price: n,
      threshold: n / PRICE_DISAGREEMENT_RATIO,
    });
  }
  return [...out.values()];
}
