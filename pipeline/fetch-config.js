/**
 * Option A of the ScrapeCreators fetch strategy (credit-neutral, about 6,600
 * credits a day). Every number here comes from the spec at
 * /workspace/cc-run-fetch-a/tikbase-fetch-strategy.md, section 5.
 *
 * The scheduling logic lives in fetch-scheduler.js (pure, tested); the
 * database reads and writes in fetch-io.js. This file is constants only, so
 * moving to Option B or C is an edit here and nowhere else.
 */

// 'tiered-v1' is the new selection. 'legacy' is the old hot + rotation
// selection, kept so the change can be rolled back with an env var rather than
// a revert.
export const DEFAULT_FETCH_STRATEGY = "tiered-v1";

export function resolveFetchStrategy(raw) {
  const v = String(raw ?? "").trim().toLowerCase();
  if (v === "legacy") return "legacy";
  return DEFAULT_FETCH_STRATEGY;
}

export const TIERS = {
  T1: { size: 1000, cadenceDays: 1 },
  T2: { size: 2000, cadenceDays: 3 },
  T3: { size: 12000, cadenceDays: 7, includeAllServed: true },
  // Rest of the eligible products. 21 days gives a 30-day span of 21 to 42
  // days; anything above MAX_CADENCE_30D can produce a span the 1.5x rule
  // rejects (api/top-products.ts MAX_SPAN_RATIO).
  T4: { size: null, cadenceDays: 21 },
};
export const TIER_ORDER = ["T1", "T2", "T3", "T4"];

// Cadences that always give a valid 7-day pair on a fixed phase, and the
// longest one that still gives a valid 30-day pair (spec section 3.4).
export const VALID_CADENCE_7D = [1, 2, 3, 5, 7];
export const MAX_CADENCE_30D = 22;
// How far the budget-shrink order may stretch T4 once it is past 22 days
// (the 30-day figure for the tail becomes modelled, not measured).
export const T4_MAX_CADENCE = 60;

export const SCORE_WEIGHTS = {
  kalodata: 1.0,
  servedTop50: 0.7,
  served: 0.3,
  volatility: 0.5,
  isNew: 0.8,
  uncertainty: 0.5,
};
export const SERVED_TOP_N = 50;
export const STALE_PAIR_DAYS = 30;
export const STALE_DECAY_DAYS = 30;
export const NEW_PRODUCT_DAYS = 21;
export const NEW_MIN_SOLD = 200;
export const NEW_GROWTH = 0.5;
export const UNCERTAINTY_WINDOW_DAYS = 35;
export const UNCERTAINTY_MIN_READINGS = 2;
export const KALODATA_LISTED_DAYS = 14;
export const PRICE_OUTLIER_X_NICHE_MEDIAN = 10;
export const PRICE_ABS_CAP = 2000;

export const DEMOTE_FACTOR = 0.8;
export const DEMOTE_CONSECUTIVE_RUNS = 2;
export const MIN_DAYS_BETWEEN_DEMOTIONS = 7;

// Readings older than this are not loaded for scoring: 60 days is where the
// stale-pair weight has fallen to 0.37 and the read costs ~540 keyset pages.
// A product whose only pair is older scores from its prior instead.
export const SNAPSHOT_WINDOW_DAYS = 60;

export const RETRY_RESERVE = 200;
export const RETRY_CONCURRENCY = 4;
export const RETRY_DELAY_MS = 30000;
export const SNAPSHOT_CONCURRENCY = 10; // B: 12, C: 16

// Ceiling on tier detail calls in one run when DAILY_CALL_BUDGET is unset.
// Steady state is about 5,420 (fetch-credit-math.js); the rest is room for a
// catch-up night and for the pull-forward fill.
export const TIER_CALL_CAP = 5500;

// Catch-up after a long gap (spec 3.9). A served product whose newest reading
// is older than this has no valid 7-day pair (the 7-day span ceiling is 10.5
// days), so while any exist, T3/T4 capacity goes to them first, served-top-50
// first. Driven by the data, not a calendar: the sweep ends when no served
// product is stale. BOOTSTRAP_DAYS is the planning figure (14,960 stale
// served at about 3,600 spare calls a day is 4.2 days) and the day count the
// log compares the observed backlog against.
export const BOOTSTRAP_DAYS = 5;
export const CATCHUP_STALE_DAYS = 10.5;

export const PHASE1_QUERY_LIMIT = 150; // 0 or unset env keeps all 215
export const PHASE1_QUERIES_TOTAL = 215; // keep in step with KEYWORD_QUERIES
export const PHASE2_TERMS_TOTAL = 126; // keep in step with SHOP_SEARCH_TERMS
export const PHASE2_SNAPSHOT_ALL_HITS = true;
export const NULL_SOLD_LIMIT = 150;
export const NULL_SOLD_VIEW_WINDOW_DAYS = 14;
export const PHASE4_MAX_LOOKUPS = 100;
export const VIDEO_RECENCY_PRODUCTS = 150; // x up to 3 queries
export const VIDEO_RECENCY_QUERIES_PER_PRODUCT = 3;
export const VIDEO_RECENT_DAYS = 7;

// Approved for Option A only as score terms or not at all. Left at 0 / false
// on purpose; do not turn these on without a decision.
export const PHASE2_EXTRA_PAGES = 0; // spec: 74 (page=2). Not approved.
export const NEW_RELEASE_SHOPS = 0; // spec: 60. Not approved.
export const CREATOR_PROFILE_CALLS = 0; // B and C only.
export const KALODATA_LEADS_MAX = 0; // spec: 30. Fetching ids not in the catalog: not approved.
export const KALODATA_FORCE_T1 = false; // not approved; Kalodata is a score term only.

// Video view history keeps only videos posted within this many days (0 keeps
// all). Window views only ever need recent videos, and one night's related-video
// payloads carry about 47,000 sightings, mostly old videos.
export const VIDEO_VIEW_SNAPSHOT_MAX_AGE_DAYS = 90;
