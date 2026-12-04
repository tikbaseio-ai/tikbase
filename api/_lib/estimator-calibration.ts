// Per-bucket calibration of the sales estimate against reference data, with honest
// labels. PURE: no I/O except loadUnitCalibration at the bottom.
//
// What it does. The estimator's "averaged" and "modeled" unit figures are scaled by
// a ratio fitted from how those same figures compared with a reference (Kalodata's
// daily top lists) for the same products. The ratio is looked up by the most
// specific bucket that has enough observations:
//   window (7 / 30) x basis band x category x price band
//   window x basis band x category
//   window x basis band x price band
//   window x basis band
// and shrunk toward 1 so a thin bucket cannot swing a figure.
//
// What it does not do.
//   - It never touches a measured snapshot delta, and never raises a zero.
//   - It is not applied below the smallest raw figure the fit saw (`minRaw`): the
//     reference lists only the head, so the ratio says nothing about the tail.
//   - It expires: a table older than MAX_AGE_DAYS is ignored (identity).
//   - The fitted table lives in the database (estimator_calibration), not in the
//     repo. The repo holds only the method.
//
// Honesty. A calibrated figure is still an estimate. The API returns the ratio
// (`calibrationRatio`) and the UI says so in the tooltip.

export type BasisBand = 'avg_short' | 'avg_long' | 'modeled';
export type CalLevel = 'cell' | 'category' | 'price' | 'basis';

export interface CalRow {
  windowDays: number;
  basisBand: BasisBand;
  category: string | null;
  priceBand: string | null;
  ratio: number;
  n: number;
  minRaw: number;
  fitDate: string; // YYYY-MM-DD
}

export interface UnitCalibration {
  rows: CalRow[];
}

export const EMPTY_CALIBRATION: UnitCalibration = { rows: [] };

export const CALIBRATED_WINDOWS = [7, 30];
export const MAX_AGE_DAYS = 10;
/** Averaged figures from a pair this many days apart or fewer are "short". */
export const SHORT_SPAN_DAYS = 45;
export const RATIO_MIN = 0.5;
export const RATIO_MAX = 4;
/** Shrinkage: logRatio x n / (n + K). */
export const SHRINK_K = 3;
export const MIN_N: Record<CalLevel, number> = { cell: 10, category: 8, price: 8, basis: 6 };

const DAY_MS = 86400000;

export function priceBandOf(price: number | null | undefined): string | null {
  if (price == null || !Number.isFinite(price) || price <= 0) return null;
  if (price < 15) return 'lt15';
  if (price < 40) return '15-40';
  if (price < 100) return '40-100';
  return 'gt100';
}

/** Which basis band a figure belongs to; null for measured and anything else. */
export function basisBandOf(
  basis: string | null | undefined,
  overDays: number | null | undefined,
): BasisBand | null {
  if (basis === 'averaged') return Number(overDays) > SHORT_SPAN_DAYS ? 'avg_long' : 'avg_short';
  if (basis === 'heuristic') return 'modeled';
  return null;
}

export interface Obs {
  windowDays: number;
  basisBand: BasisBand;
  category: string | null;
  price: number | null;
  rawUnits: number;
  refUnits: number;
}

function median(a: number[]): number {
  const s = [...a].sort((x, y) => x - y);
  const n = s.length;
  return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
}

function fitGroup(group: Obs[]): { ratio: number; n: number; minRaw: number } | null {
  const lr = group.filter((o) => o.rawUnits > 0 && o.refUnits > 0).map((o) => Math.log(o.refUnits / o.rawUnits));
  if (lr.length === 0) return null;
  const n = lr.length;
  const shrunk = median(lr) * (n / (n + SHRINK_K));
  const ratio = Math.min(RATIO_MAX, Math.max(RATIO_MIN, Math.exp(shrunk)));
  const minRaw = Math.min(...group.filter((o) => o.rawUnits > 0 && o.refUnits > 0).map((o) => o.rawUnits)) * 0.5;
  return { ratio, n, minRaw };
}

/**
 * Fit every bucket that has enough observations. One observation per product and
 * window: the caller keeps the newest reference row for each.
 */
export function fitCalibration(obs: Obs[], fitDate: string): CalRow[] {
  const rows: CalRow[] = [];
  const emit = (level: CalLevel, keyOf: (o: Obs) => string, build: (o: Obs) => Partial<CalRow>) => {
    const groups = new Map<string, Obs[]>();
    for (const o of obs) {
      const k = keyOf(o);
      if (k.includes('\u0000null')) continue;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k)!.push(o);
    }
    for (const g of groups.values()) {
      if (g.length < MIN_N[level]) continue;
      const f = fitGroup(g);
      if (!f || f.n < MIN_N[level]) continue;
      rows.push({
        windowDays: g[0].windowDays, basisBand: g[0].basisBand, category: null, priceBand: null,
        ...build(g[0]), ratio: f.ratio, n: f.n, minRaw: f.minRaw, fitDate,
      } as CalRow);
    }
  };
  const nul = (v: string | null) => (v == null ? '\u0000null' : v);
  emit('cell', (o) => `${o.windowDays}|${o.basisBand}|${nul(o.category)}|${nul(priceBandOf(o.price))}`,
    (o) => ({ category: o.category, priceBand: priceBandOf(o.price) }));
  emit('category', (o) => `${o.windowDays}|${o.basisBand}|${nul(o.category)}`, (o) => ({ category: o.category }));
  emit('price', (o) => `${o.windowDays}|${o.basisBand}|${nul(priceBandOf(o.price))}`, (o) => ({ priceBand: priceBandOf(o.price) }));
  emit('basis', (o) => `${o.windowDays}|${o.basisBand}`, () => ({}));
  return rows;
}

export interface LookupInput {
  windowDays: number;
  basis: string | null | undefined;
  overDays?: number | null;
  category?: string | null;
  price?: number | null;
  rawUnits: number;
  now: Date;
}

export interface Lookup {
  ratio: number;
  level: CalLevel;
  n: number;
}

/** The most specific usable ratio, or null (identity). */
export function lookupRatio(cal: UnitCalibration | null | undefined, q: LookupInput): Lookup | null {
  if (!cal?.rows?.length || !CALIBRATED_WINDOWS.includes(q.windowDays)) return null;
  if (!(q.rawUnits > 0)) return null;
  const band = basisBandOf(q.basis, q.overDays);
  if (!band) return null;
  const pb = priceBandOf(q.price);
  const cat = q.category ?? null;
  const fresh = (r: CalRow) => {
    const t = Date.parse(r.fitDate);
    return Number.isFinite(t) && (q.now.getTime() - t) / DAY_MS <= MAX_AGE_DAYS;
  };
  const usable = cal.rows.filter(
    (r) => r.windowDays === q.windowDays && r.basisBand === band && fresh(r)
      && Number.isFinite(r.ratio) && r.ratio > 0 && q.rawUnits >= r.minRaw,
  );
  const pick = (level: CalLevel, c: string | null, p: string | null): Lookup | null => {
    const r = usable.find((x) => x.category === c && x.priceBand === p);
    return r ? { ratio: r.ratio, level, n: r.n } : null;
  };
  return (
    (cat && pb ? pick('cell', cat, pb) : null) ||
    (cat ? pick('category', cat, null) : null) ||
    (pb ? pick('price', null, pb) : null) ||
    pick('basis', null, null)
  );
}

/** Scale units by the looked-up ratio. Zero stays zero. */
export function applyUnitCalibration(
  cal: UnitCalibration | null | undefined,
  q: LookupInput,
): { units: number; ratio: number; level: CalLevel } | null {
  const hit = lookupRatio(cal, q);
  if (!hit || hit.ratio === 1) return null;
  return { units: Math.round(q.rawUnits * hit.ratio), ratio: hit.ratio, level: hit.level };
}

// ---- Loading -----------------------------------------------------------------

let cached: { at: number; cal: UnitCalibration } | null = null;
const TTL_MS = 10 * 60 * 1000;

/**
 * Read estimator_calibration (service role). Any failure, a missing table or an
 * empty one gives the identity calibration, so the site never depends on it.
 */
export async function loadUnitCalibration(supabase: any): Promise<UnitCalibration> {
  if (cached && Date.now() - cached.at < TTL_MS) return cached.cal;
  let cal: UnitCalibration = EMPTY_CALIBRATION;
  try {
    const { data, error } = await supabase.from('estimator_calibration').select('*');
    if (!error && Array.isArray(data)) {
      cal = {
        rows: data.map((r: any) => ({
          windowDays: Number(r.window_days),
          basisBand: r.basis_band,
          category: r.category ?? null,
          priceBand: r.price_band ?? null,
          ratio: Number(r.ratio),
          n: Number(r.n),
          minRaw: Number(r.min_raw),
          fitDate: String(r.fit_date).slice(0, 10),
        })),
      };
    }
  } catch { /* identity */ }
  cached = { at: Date.now(), cal };
  return cal;
}

/** Test hook. */
export function resetCalibrationCache() { cached = null; }
