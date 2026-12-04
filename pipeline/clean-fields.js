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
