// Pure rules the sales estimator (estimateProductMetrics in api/top-products.ts)
// leans on. Kept apart so they can be tested without a database and shared by
// the offline tools that must price a product the same way the site does.
//
//   1. latestPairRate      a measured run rate from the newest snapshot pair,
//                          scaled to the window, labelled "averaged over N days".
//   2. resolvePrice        price hygiene: lower-of-two when stored and snapshot
//                          prices disagree by more than 3x, absurd prices dropped.
//
// Why these exist: see /workspace/tikbase-algo-baseline.md. Measured deltas were
// rejected for every pair we actually hold (30d needs a 20 to 45 day span, 7d
// needs 4.7 to 10.5 days), so 17 of 22 of Kalodata's top 30-day sellers were
// served 0 units. A real, if coarse, sales rate beats a model with no input.

const DAY_MS = 86400000;

/** The newest snapshot must be this fresh for a rate to describe "now". */
export const RATE_MAX_STALE_DAYS = 3;
/** Shortest pair a rate is read from. One day apart is rounding noise in sold_count. */
export const RATE_MIN_SPAN_DAYS = 2;
/** Longest pair a rate is read from. Older than this averages away the season. */
export const RATE_MAX_SPAN_DAYS = 120;

export interface SnapshotPoint {
  snapshot_date: string;
  sold_count?: number | null;
  sale_price?: number | null;
}

export interface AveragedRate {
  /** Units over the requested window, rate x window, rounded. */
  units: number;
  /** Whole days between the two readings the rate came from (the "N" in "averaged over N days"). */
  overDays: number;
  /** Snapshot dates the rate came from. */
  from: string;
  to: string;
}

function dayNumber(date: string): number {
  return Date.parse(date) / DAY_MS;
}

/** True when the newest snapshot is recent enough to describe the present. */
export function snapshotIsFresh(
  snapshots: SnapshotPoint[] | null | undefined,
  now: Date,
  maxStaleDays = RATE_MAX_STALE_DAYS,
): boolean {
  if (!snapshots?.length) return false;
  const newest = snapshots.reduce((a, b) => (a.snapshot_date >= b.snapshot_date ? a : b));
  const t = Date.parse(newest.snapshot_date);
  if (Number.isNaN(t)) return false;
  // Snapshot dates are whole days, so compare whole days: a snapshot dated
  // 3 days ago is 3 days old all day, not 3.4 by the afternoon.
  return Math.floor(now.getTime() / DAY_MS) - t / DAY_MS <= maxStaleDays;
}

/**
 * Measured run rate from the latest snapshot pair, scaled to `windowDays`.
 *
 * Latest = the newest snapshot, which must be fresh and carry a real sold_count.
 * Baseline = the newest EARLIER snapshot that has a real (> 0) sold_count and sits
 * RATE_MIN_SPAN_DAYS to RATE_MAX_SPAN_DAYS before it. A baseline of 0 is a missing
 * reading, not "sold nothing", exactly as in calculateSnapshotDelta.
 *
 * Returns null (no figure) when there is no such pair, when sold_count went
 * backwards or did not move, or when the delta exceeds the lifetime count.
 * The caller labels the result "averaged over N days": it is a measured rate,
 * not a measurement of this window.
 */
export function latestPairRate(
  snapshots: SnapshotPoint[] | null | undefined,
  windowDays: number,
  now: Date,
): AveragedRate | null {
  if (!snapshots || snapshots.length < 2 || !(windowDays > 0)) return null;
  const sorted = [...snapshots].sort((a, b) => a.snapshot_date.localeCompare(b.snapshot_date));
  const latest = sorted[sorted.length - 1];
  const lifetime = Number(latest.sold_count);
  if (!(lifetime > 0)) return null;
  if (!snapshotIsFresh(sorted, now)) return null;

  const latestDay = dayNumber(latest.snapshot_date);
  let baseline: SnapshotPoint | null = null;
  for (let i = sorted.length - 2; i >= 0; i--) {
    const s = sorted[i];
    const span = latestDay - dayNumber(s.snapshot_date);
    if (!(Number(s.sold_count) > 0)) continue;
    if (span < RATE_MIN_SPAN_DAYS) continue; // too close: keep looking further back
    if (span > RATE_MAX_SPAN_DAYS) break; // everything older is older still
    baseline = s;
    break;
  }
  if (!baseline) return null;

  const span = latestDay - dayNumber(baseline.snapshot_date);
  const delta = lifetime - Number(baseline.sold_count);
  if (!(delta > 0) || delta > lifetime) return null;
  return {
    units: Math.round((delta / span) * windowDays),
    overDays: Math.round(span),
    from: baseline.snapshot_date,
    to: latest.snapshot_date,
  };
}

// ---- Price hygiene ----------------------------------------------------------

/**
 * Above this a listed price is treated as a data error, not a price. An absolute
 * cap, not a multiple of the niche median: 1731873208066543876 lists $583.70 in a
 * niche whose median is about $30, and Kalodata's realized price for it is $437,
 * so a median multiple would have thrown away a true price. The baseline audit
 * used the same $2,000 line.
 */
export const ABSURD_PRICE_USD = 2000;
/** Stored and snapshot prices further apart than this: believe the lower one. */
export const PRICE_DISAGREE_RATIO = 3;

export type PriceFlag = 'lower_of_two' | 'absurd_dropped' | null;

export interface ResolvedPrice {
  /** The price to use, or null when none is trustworthy (caller falls back to the category median). */
  price: number | null;
  flag: PriceFlag;
}

function isAbsurd(p: number): boolean {
  return p > ABSURD_PRICE_USD;
}

/**
 * Pick the price a revenue figure is computed from.
 *
 *   - A price that is not a finite positive number is missing.
 *   - A price over ABSURD_PRICE_USD is treated as missing: 1732293553906094315 carries $9,878.70 in both tables
 *     against a Kalodata average selling price of $17.42.
 *   - Both present and more than 3x apart: the lower one.
 *   - Otherwise the stored price, then the snapshot price (the existing order).
 */
export function resolvePrice(
  stored: unknown,
  snapshot: unknown,
): ResolvedPrice {
  const clean = (v: unknown): number | null => {
    const n = typeof v === 'number' ? v : Number(v);
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  const s = clean(stored);
  const n = clean(snapshot);
  const sOk = s != null && !isAbsurd(s) ? s : null;
  const nOk = n != null && !isAbsurd(n) ? n : null;
  const droppedAbsurd = (s != null && sOk == null) || (n != null && nOk == null);

  if (sOk != null && nOk != null) {
    const hi = Math.max(sOk, nOk);
    const lo = Math.min(sOk, nOk);
    if (hi / lo > PRICE_DISAGREE_RATIO) return { price: lo, flag: 'lower_of_two' };
    return { price: sOk, flag: null };
  }
  const only = sOk ?? nOk;
  if (only != null) return { price: only, flag: droppedAbsurd ? 'absurd_dropped' : null };
  return { price: null, flag: droppedAbsurd ? 'absurd_dropped' : null };
}

// ---- Sales-pace (trend) factor ----------------------------------------------
//
// An averaged rate over a long pair (Aug 23 to Dec 3 is 102 days) is the average of
// a slow autumn and a fast November, so it understates what sells now. The factor
// measures that from OUR OWN snapshots, nothing from any reference list: on every
// product with a fresh reading, a recent reading 7 to 21 days back and a long one 45
// to 180 days back, take (recent pace) / (long-run pace), then the median. The
// median multiplies long-span averaged rates only. See /workspace/tikbase-algo-overnight.md
// (S1): on 45 products the median was 1.64, and the Kalodata gap it closes was 1.88.
// It is refit from the data every run, so it falls back toward 1 when the season turns.

/** Apply only when the averaged pair spans more than 21 days. */
export const TREND_MIN_LONG_SPAN_DAYS = 22;
/** The recent pair: newest reading back this many days (min, max), measured from the latest reading. */
export const TREND_RECENT_SPAN: [number, number] = [7, 21];
/** The long pair: newest reading back at least this far, at most TREND_LONG_SPAN_MAX. */
export const TREND_LONG_SPAN_MIN = 45;
export const TREND_LONG_SPAN_MAX = 180;
/** Fewer panel products than this means the factor is 1. */
export const TREND_MIN_PANEL = 30;
/** Each niche is shrunk toward the global factor with this many pseudo-products. */
export const TREND_NICHE_SHRINK_K = 5;
export const TREND_CLAMP: [number, number] = [0.5, 2.5];
export const TREND_ENABLED = process.env.TREND_FACTOR_ENABLED !== 'false';

export interface TrendFactors {
  global: number;
  byNiche: Record<string, number>;
  /** Panel products behind the global factor. */
  n: number;
}

export const NO_TREND: TrendFactors = { global: 1, byNiche: {}, n: 0 };

const clampTrend = (x: number) => Math.min(TREND_CLAMP[1], Math.max(TREND_CLAMP[0], x));
const medianOf = (a: number[]) => {
  const s = [...a].sort((x, y) => x - y);
  const n = s.length;
  return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
};

/** One product's recent pace over its long-run pace, or null when it has no usable panel row. */
export function productTrendRatio(
  snapshots: SnapshotPoint[] | null | undefined,
  now: Date,
): number | null {
  const s = [...(snapshots ?? [])]
    .filter((x) => Number(x.sold_count) > 0)
    .sort((a, b) => a.snapshot_date.localeCompare(b.snapshot_date));
  if (s.length < 3 || !snapshotIsFresh(s, now)) return null;
  const latest = s[s.length - 1];
  const latestDay = dayNumber(latest.snapshot_date);
  const spanOf = (p: SnapshotPoint) => latestDay - dayNumber(p.snapshot_date);
  // Newest reading whose span from the latest falls inside [lo, hi].
  const newestIn = (lo: number, hi: number) => {
    for (let i = s.length - 2; i >= 0; i--) {
      const sp = spanOf(s[i]);
      if (sp > hi) return null;
      if (sp >= lo) return s[i];
    }
    return null;
  };
  const recent = newestIn(TREND_RECENT_SPAN[0], TREND_RECENT_SPAN[1]);
  const long = newestIn(TREND_LONG_SPAN_MIN, TREND_LONG_SPAN_MAX);
  if (!recent || !long) return null;
  const lifeNow = Number(latest.sold_count);
  const rRecent = (lifeNow - Number(recent.sold_count)) / spanOf(recent);
  const rLong = (lifeNow - Number(long.sold_count)) / spanOf(long);
  if (!(rRecent >= 0) || !(rLong > 0) || Number(recent.sold_count) < Number(long.sold_count)) return null;
  return rRecent / rLong;
}

/**
 * The factors for one run, from every product's snapshots (the same bounds rows the
 * estimator reads). Fewer than TREND_MIN_PANEL panel products gives 1 everywhere.
 * Pure; the caller logs `n`, `global` and the niches.
 */
export function computeTrendFactors(
  products: { product_id: string; niche_slug?: string | null }[],
  snapMap: Record<string, SnapshotPoint[]>,
  now: Date,
): TrendFactors {
  if (!TREND_ENABLED) return NO_TREND;
  const per: { niche: string; lr: number }[] = [];
  for (const p of products) {
    const r = productTrendRatio(snapMap[p.product_id], now);
    if (r != null && r > 0) per.push({ niche: p.niche_slug ?? 'unknown', lr: Math.log(r) });
  }
  if (per.length < TREND_MIN_PANEL) return { ...NO_TREND, n: per.length };
  const lg = medianOf(per.map((x) => x.lr));
  const by = new Map<string, number[]>();
  for (const x of per) {
    if (!by.has(x.niche)) by.set(x.niche, []);
    by.get(x.niche)!.push(x.lr);
  }
  const byNiche: Record<string, number> = {};
  for (const [niche, v] of by) {
    byNiche[niche] = clampTrend(Math.exp((v.length * medianOf(v) + TREND_NICHE_SHRINK_K * lg) / (v.length + TREND_NICHE_SHRINK_K)));
  }
  return { global: clampTrend(Math.exp(lg)), byNiche, n: per.length };
}

/** The factor for one product, or null when none applies. */
export function trendFactorFor(
  trend: TrendFactors | null | undefined,
  niche: string | null | undefined,
): number | null {
  if (!trend || trend.n < TREND_MIN_PANEL) return null;
  const f = (niche != null ? trend.byNiche[niche] : undefined) ?? trend.global;
  return Number.isFinite(f) && f > 0 && f !== 1 ? f : null;
}

// ---- Realized price (S2) ----------------------------------------------------

/**
 * Revenue is units x listed price x this. Coupons, deals and bundle-size picks mean
 * buyers pay less than the listed (minimum SKU) price: against Kalodata's realized
 * price (its revenue / its units) our price ran about 1.44x on matched products, and
 * Kalodata's own displayed-to-realized ratio is 0.77. In-sample fit 0.72. It ships
 * WITH the trend factor, never alone: the unit under-count had been hiding the price
 * over-count. Only revenue and GMV figures change; the listed price is not touched.
 */
export const REALIZED_PRICE_FACTOR_DEFAULT = 0.75;
export function realizedPriceFactor(): number {
  const e = Number(process.env.REALIZED_PRICE_FACTOR);
  return Number.isFinite(e) && e > 0 && e <= 1.5 ? e : REALIZED_PRICE_FACTOR_DEFAULT;
}

// ---- Not tracked recently (S4) -----------------------------------------------

/** A newest reading older than this, with nothing else to go on, is "not tracked", not 0. */
export const STALE_READING_DAYS = 21;

/**
 * The date of the newest reading and its age in whole days, when that reading is older
 * than STALE_READING_DAYS. null when there is no snapshot at all (nothing to name) or
 * the reading is recent. Pure.
 */
export function staleReading(
  snapshots: SnapshotPoint[] | null | undefined,
  now: Date,
): { since: string; days: number } | null {
  if (!snapshots?.length) return null;
  const newest = snapshots.reduce((a, b) => (a.snapshot_date >= b.snapshot_date ? a : b));
  const t = Date.parse(newest.snapshot_date);
  if (Number.isNaN(t)) return null;
  const days = Math.floor(now.getTime() / DAY_MS) - Math.floor(t / DAY_MS);
  return days > STALE_READING_DAYS ? { since: newest.snapshot_date.slice(0, 10), days } : null;
}
