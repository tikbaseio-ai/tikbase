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

// ---- Realized price ---------------------------------------------------------

/** How far back a snapshot price still describes what buyers recently paid. */
export const REALIZED_PRICE_LOOKBACK_DAYS = 150;
/** How many of the newest snapshot prices are considered. */
export const REALIZED_PRICE_POINTS = 3;
/** The realized price must be at least this far below the listed one to be flagged. */
export const REALIZED_PRICE_FLAG_GAP = 0.03;

export type RealizedPriceFlag = PriceFlag | 'realized_low';

export interface RealizedPrice {
  price: number | null;
  flag: RealizedPriceFlag;
}

/**
 * The price a revenue figure is multiplied by: a proxy for what buyers actually paid.
 *
 * Revenue is units x price, and the price that matters is the one in force while the
 * units sold. The stored `sale_price` is frozen at discovery, and the newest
 * snapshot's price is today's minimum SKU price, which jumps with promotions and
 * with which variant is cheapest. Against Kalodata's realized price (its revenue
 * divided by its units) on 21 matched top products, the lower of the recent
 * snapshot prices was off by a median of 9%, against 36% for `resolvePrice` alone
 * and 37% for the newest snapshot. See the PR body for the table.
 *
 * Rule: start from resolvePrice(stored, newest snapshot price), then take the lowest
 * of that and the newest REALIZED_PRICE_POINTS valid snapshot prices dated within
 * REALIZED_PRICE_LOOKBACK_DAYS. Absurd prices (> ABSURD_PRICE_USD) never count.
 * It only changes the number revenue is multiplied by. The listed price shown on
 * cards and product pages is read from the products table and is untouched.
 */
export function resolveRealizedPrice(
  stored: unknown,
  snapshots: SnapshotPoint[] | null | undefined,
  now: Date,
): RealizedPrice {
  const sorted = [...(snapshots ?? [])].sort((a, b) => a.snapshot_date.localeCompare(b.snapshot_date));
  const newestPrice = (() => {
    const p = Number(sorted[sorted.length - 1]?.sale_price);
    return Number.isFinite(p) && p > 0 ? p : null;
  })();
  const base = resolvePrice(stored, newestPrice);
  const cutoff = now.getTime() - REALIZED_PRICE_LOOKBACK_DAYS * DAY_MS;
  const recent: number[] = [];
  for (let i = sorted.length - 1; i >= 0 && recent.length < REALIZED_PRICE_POINTS; i--) {
    const s = sorted[i];
    const p = Number(s.sale_price);
    if (!Number.isFinite(p) || p <= 0 || isAbsurd(p)) continue;
    if (Date.parse(s.snapshot_date) < cutoff) break;
    recent.push(p);
  }
  if (recent.length === 0) return { price: base.price, flag: base.flag };
  const lowest = Math.min(...recent);
  if (base.price == null) return { price: lowest, flag: base.flag };
  if (lowest < base.price * (1 - REALIZED_PRICE_FLAG_GAP)) return { price: lowest, flag: 'realized_low' };
  return { price: base.price, flag: base.flag };
}
