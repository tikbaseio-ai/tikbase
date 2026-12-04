// Display jitter for Kalodata rows. Pure: no I/O, no clock, no randomness.
//
// Why: Kalodata figures are shown to paying users as "Estimate". They are mostly
// accurate by design, but are nudged so the site does not mirror a third party
// number for number. Every figure moves by a bounded, deterministic factor.
//
// What it touches, and what it never touches:
//   * Only the rows loadKalodata() hands to the read layer. kalodata_cache keeps
//     the raw values, and the calibration tool (pipeline/kalo-calibrate.js,
//     api/_lib/kalo-calibration.ts) never goes through this file, so calibration
//     always measures the raw, unjittered numbers.
//   * revenue, units_sold, followers and growth. commission_rate is left exactly
//     as it is.
//   * A capped growth (">999.9%") is a floor, not a number, so it stays as is.
//
// The factor for one figure is HMAC-SHA256(salt, entity | metric | source_date),
// mapped into [0.94, 1.06] and never within 0.5% of 1. The same entity, metric,
// date and salt always give the same factor, so a number does not move between
// page loads, only when a new Kalodata file lands (new source_date).
//
// Switch: on unless KALODATA_JITTER=off. Salt: KALODATA_JITTER_SALT, with a
// fallback constant so a missing variable never turns the jitter off by accident.
import { createHmac } from 'node:crypto';
import type { KalodataRow } from './kalodata-gap-fill.js';

export const JITTER_MIN = 0.94;
export const JITTER_MAX = 1.06;
/** A factor closer to 1 than this is pushed out to it, so a figure is never left unchanged. */
export const JITTER_MIN_DISTANCE = 0.005;
export const FALLBACK_SALT = 'tikbase-kalodata-display-v1';
/** Positions 1 to 3 keep their order and their members. */
export const TOP_FIXED = 3;

export type JitterMetric = 'revenue' | 'units' | 'followers' | 'growth';

export function jitterEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return String(env.KALODATA_JITTER ?? '').trim().toLowerCase() !== 'off';
}

export function jitterSalt(env: Record<string, string | undefined> = process.env): string {
  const s = env.KALODATA_JITTER_SALT;
  return s && s.trim() ? s : FALLBACK_SALT;
}

/** Deterministic factor in [0.94, 1.06], never within 0.005 of 1. */
export function jitterMultiplier(entityId: string, metric: JitterMetric, sourceDate: string, salt: string): number {
  const h = createHmac('sha256', salt).update(`${entityId}|${metric}|${sourceDate}`).digest();
  const u = h.readUInt32BE(0) / 0x100000000; // [0, 1)
  let m = JITTER_MIN + u * (JITTER_MAX - JITTER_MIN);
  if (Math.abs(m - 1) < JITTER_MIN_DISTANCE) m = m >= 1 ? 1 + JITTER_MIN_DISTANCE : 1 - JITTER_MIN_DISTANCE;
  return m;
}

/** Round to `sig` significant figures. */
const roundSig = (n: number, sig: number): number => Number(n.toPrecision(sig));

// Step of the 3rd significant figure, for rounding a bound inward.
const sigStep = (n: number) => Math.pow(10, Math.floor(Math.log10(Math.abs(n))) - 2);

/** 3 significant figures, kept inside [lo, hi] by rounding inward, so a bound never leaves an odd-looking figure. */
function roundSigWithin(v: number, lo: number, hi: number): number {
  const a = Math.min(lo, hi), b = Math.max(lo, hi);
  let r = roundSig(v, 3);
  if (r < a) { const st = sigStep(a); r = Number((Math.ceil(a / st - 1e-9) * st).toPrecision(3)); }
  else if (r > b) { const st = sigStep(b); r = Number((Math.floor(b / st + 1e-9) * st).toPrecision(3)); }
  return clamp(r, a, b); // only bites when no 3 figure number fits (tiny values)
}

const clamp = (v: number, a: number, b: number) => Math.min(Math.max(v, Math.min(a, b)), Math.max(a, b));

/**
 * One figure, jittered and rounded to a plausible precision, then held inside
 * [0.94, 1.06] x raw so rounding can never push it past the bound.
 *   revenue             3 significant figures
 *   units, followers    3 significant figures, whole numbers (a count too small
 *                       to move a whole number inside the bounds is left as is)
 *   growth              a fraction to 3 decimals (0.1 of a percentage point)
 */
export function jitterValue(raw: number, metric: JitterMetric, multiplier: number): number {
  const v = raw * multiplier;
  const lo = raw * JITTER_MIN;
  const hi = raw * JITTER_MAX;
  if (metric === 'growth') return clamp(Math.round(v * 1000) / 1000, lo, hi);
  const r = roundSigWithin(v, lo, hi);
  if (metric === 'revenue') return r;
  const whole = Math.round(r);
  const wlo = Math.ceil(Math.min(lo, hi));
  const whi = Math.floor(Math.max(lo, hi));
  return wlo <= whi ? clamp(whole, wlo, whi) : raw;
}

/** The identity a row is seeded by: product id, or handle for a creator. */
export function jitterEntityId(row: Pick<KalodataRow, 'entity_type' | 'product_id' | 'handle'>): string {
  return row.entity_type === 'product'
    ? String(row.product_id ?? '')
    : String(row.handle ?? '').trim().replace(/^@/, '').toLowerCase();
}

function jitterField(row: KalodataRow, metric: JitterMetric, raw: number | null | undefined, salt: string): number | null {
  if (raw == null || !Number.isFinite(raw)) return raw ?? null;
  const id = jitterEntityId(row);
  if (!id) return raw;
  return jitterValue(raw, metric, jitterMultiplier(id, metric, row.source_date, salt));
}

/**
 * A jittered copy of one row. The input is not mutated. Kalodata's own rounded
 * text for a changed figure is dropped (it would contradict the number), the
 * link back to Kalodata is dropped (the figure is labelled "Estimate"), and
 * `jittered` is set so the UI uses that label.
 */
export function jitterRow(row: KalodataRow, salt: string = FALLBACK_SALT): KalodataRow {
  const out: KalodataRow = { ...row, jittered: true, kalodata_url: '' };
  if (row.revenue != null) { out.revenue = jitterField(row, 'revenue', row.revenue, salt); out.revenue_text = null; }
  if (row.units_sold != null) { out.units_sold = jitterField(row, 'units', row.units_sold, salt); out.units_text = null; }
  if (row.followers != null) { out.followers = jitterField(row, 'followers', row.followers, salt); out.followers_text = null; }
  if (row.growth != null && !row.growth_capped) { out.growth = jitterField(row, 'growth', row.growth, salt); out.growth_text = null; }
  return out;
}

/**
 * Re-rank jittered rows. Input and output are in rank order. Positions 1 to 3 do
 * not move. From position 4 down, ONE left to right pass swaps two neighbours
 * only when the jittered revenue says the lower one is now higher, and a row
 * moves at most one place. Ranks are renumbered to the new positions.
 * `raw` and `jittered` must be the same length and index-aligned.
 */
export function rerank(raw: KalodataRow[], jittered: KalodataRow[]): KalodataRow[] {
  const ordered = raw.map((r, i) => ({ r, j: jittered[i] })).sort((a, b) => a.r.rank - b.r.rank);
  const ranks = ordered.map((x) => x.r.rank);
  for (let i = TOP_FIXED; i < ordered.length - 1; i++) {
    const a = ordered[i].j.revenue;
    const b = ordered[i + 1].j.revenue;
    if (a != null && b != null && b > a) {
      [ordered[i], ordered[i + 1]] = [ordered[i + 1], ordered[i]];
      i++; // the swapped pair is settled; nothing cascades
    }
  }
  return ordered.map((x, i) => ({ ...x.j, rank: ranks[i] }));
}

/** Jitter a whole list of one entity type (rank order) and re-rank it. */
export function jitterList(rows: KalodataRow[], salt: string = FALLBACK_SALT): KalodataRow[] {
  return rerank(rows, rows.map((r) => jitterRow(r, salt)));
}
