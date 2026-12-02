/**
 * Varying the nightly keyword searches without buying more of them.
 *
 * WHY THIS FILE EXISTS
 * Phase 1 ran the same 215 queries with the same default sort every night, so it
 * kept returning the same top-relevance videos and found new viral ones only by
 * luck. The search endpoint takes `sort_by` (relevance, most-liked, date-posted)
 * and `date_posted` (yesterday, this-week, this-month, ...). Each query still
 * costs one call, so rotating which variant a query uses changes WHAT is found
 * and not HOW MANY calls are made: the call plan stays at 215.
 *
 * Off by default (PHASE1_QUERY_VARIATION unset or "off"): the nightly URLs are
 * byte for byte what they were. "rotate" turns it on. The variant for a query
 * depends on the date and on the query's position, so over VARIANTS.length
 * nights every query is run under every variant, and on any one night the
 * variants are spread evenly across the query list.
 *
 * Pure: no network. Tested in query-variation.test.js.
 */

// Values documented at docs.scrapecreators.com/v1/tiktok/search/keyword.
// The first entry is the current behaviour (no extra parameters).
export const VARIANTS = [
  { name: "relevance", params: {} },
  { name: "newest-this-week", params: { sort_by: "date-posted", date_posted: "this-week" } },
  { name: "most-liked-this-week", params: { sort_by: "most-liked", date_posted: "this-week" } },
  { name: "most-liked-this-month", params: { sort_by: "most-liked", date_posted: "this-month" } },
];

export function variationMode(raw) {
  const v = String(raw ?? "").trim().toLowerCase();
  return v === "rotate" ? "rotate" : "off";
}

/** Whole days since the epoch for a YYYY-MM-DD (UTC) date string. */
function dayNumber(dateStr) {
  const t = Date.parse(`${dateStr}T00:00:00Z`);
  return Number.isFinite(t) ? Math.floor(t / 86400000) : 0;
}

/**
 * The variant for the query at `queryIndex` (its position in the flattened
 * query list) on `dateStr`. Mode "off" always returns the baseline.
 */
export function pickVariant(mode, dateStr, queryIndex) {
  if (variationMode(mode) !== "rotate") return VARIANTS[0];
  const n = VARIANTS.length;
  return VARIANTS[(((dayNumber(dateStr) + queryIndex) % n) + n) % n];
}

/** Query-string suffix ("&sort_by=...") for a variant; "" for the baseline. */
export function variantQuery(variant) {
  return Object.entries(variant.params)
    .map(([k, v]) => `&${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join("");
}

/**
 * Circuit breaker. If the first `after` variant calls ALL fail with a client
 * error (the vendor rejecting a parameter), stop using variants for the rest of
 * the run instead of failing the remaining queries. Failures are not counted
 * once any variant call has succeeded.
 */
export function createVariantBreaker({ after = 5 } = {}) {
  let attempts = 0, successes = 0, clientErrors = 0, open = false;
  return {
    get open() { return open; },
    record(ok, status) {
      if (open) return;
      attempts++;
      if (ok) successes++;
      else if (status >= 400 && status < 500 && status !== 402 && status !== 429) clientErrors++;
      if (successes === 0 && clientErrors >= after && clientErrors === attempts) open = true;
    },
  };
}
