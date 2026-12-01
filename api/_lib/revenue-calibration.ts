// Calibration of the modeled (Tier 3) revenue estimate. Pure: no I/O, no clock,
// no randomness, so every number it produces can be reproduced from the rows.
//
// What is fitted: a conversion rate in UNITS PER VIEW, from products where we
// have a measured sales delta (see calculateSnapshotDelta in top-products.ts)
// and the views their videos earned inside that same window. The rate is fitted
// per cell of niche x price tier, with a fallback chain for sparse cells.
//
// Error definition (the number the UI may show):
//   For each holdout observation with actual units > 0,
//     APE = |predicted - actual| / actual,  predicted = periodViews * rate
//   MAPE  = mean(APE)     MdAPE = median(APE)
//   The UI band uses MdAPE: "half of holdout estimates were within X%". MAPE is
//   stored too, but a ratio model's mean is dominated by a few over-predicted
//   low-volume products, and quoting it as "about +/-X%" would overstate the
//   typical miss. Observations with actual = 0 have no percentage error; they
//   are counted in holdoutZeroActual and left out of both statistics.
//
// Split: deterministic by product, not by row, so a product observed in two
// windows never lands on both sides of the split. A product is holdout when
// fnv1a(product_id) % HOLDOUT_MOD === 0 (about 20%). Rates are fitted on the
// rest only; the holdout never influences them.

export const PRICE_TIERS = [
  { id: 'under-15', max: 15 },
  { id: '15-30', max: 30 },
  { id: '30-60', max: 60 },
  { id: '60-plus', max: Infinity },
] as const;

export type PriceTierId = (typeof PRICE_TIERS)[number]['id'];

export const HOLDOUT_MOD = 5;
/** Training observations a group needs before its rate is trusted. */
export const MIN_GROUP_TRAIN = 20;
/** Below this many window views a ratio is noise; such rows are not fitted or served. */
export const MIN_PERIOD_VIEWS = 1000;

export type RateLevel = 'cell' | 'niche' | 'tier' | 'global';

export interface Observation {
  productId: string;
  niche: string | null;
  /** Real listed price. Not a category-median stand-in. null/0 means unknown. */
  price: number | null;
  /** Views from videos posted inside the window. */
  periodViews: number;
  /** MEASURED units sold in the same window (snapshot delta). */
  units: number;
}

export interface GroupRate {
  rate: number;
  n: number;
}

export interface CalibrationArtifact {
  version: 1;
  fittedAt: string;
  minGroupTrain: number;
  trainN: number;
  holdoutN: number;
  /** Holdout rows with actual units > 0, i.e. the rows the error is computed on. */
  holdoutScored: number;
  holdoutZeroActual: number;
  mape: number | null;
  mdape: number | null;
  /** Rounded MdAPE as a whole percent, the figure the UI shows. null when not computable. */
  errorPct: number | null;
  holdoutByLevel: Record<RateLevel, number>;
  rates: {
    cell: Record<string, GroupRate>;
    niche: Record<string, GroupRate>;
    tier: Record<string, GroupRate>;
    global: GroupRate | null;
  };
}

export function priceTier(price: number | null | undefined): PriceTierId | null {
  if (price == null || !Number.isFinite(price) || price <= 0) return null;
  for (const t of PRICE_TIERS) if (price < t.max) return t.id;
  return '60-plus';
}

export function cellKey(niche: string, tier: string): string {
  return `${niche}|${tier}`;
}

function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export function isHoldout(productId: string): boolean {
  return fnv1a(String(productId)) % HOLDOUT_MOD === 0;
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Median of per-product units/views. Robust to the few products that went viral. */
function groupRate(rows: Observation[], minN: number): GroupRate | null {
  if (rows.length < minN) return null;
  return { rate: median(rows.map((r) => r.units / r.periodViews)), n: rows.length };
}

export function usable(o: Observation): boolean {
  return (
    Number.isFinite(o.periodViews) && o.periodViews >= MIN_PERIOD_VIEWS &&
    Number.isFinite(o.units) && o.units >= 0
  );
}

export interface RateLookup {
  rate: number;
  level: RateLevel;
  n: number;
}

/** Most specific trusted rate: cell, then niche, then price tier, then global. */
export function lookupRate(
  table: CalibrationArtifact | null | undefined,
  niche: string | null | undefined,
  price: number | null | undefined,
): RateLookup | null {
  if (!table) return null;
  const tier = priceTier(price);
  const { cell, niche: byNiche, tier: byTier, global } = table.rates;
  if (niche && tier) {
    const hit = cell[cellKey(niche, tier)];
    if (hit) return { ...hit, level: 'cell' };
  }
  if (niche && byNiche[niche]) return { ...byNiche[niche], level: 'niche' };
  if (tier && byTier[tier]) return { ...byTier[tier], level: 'tier' };
  if (global) return { ...global, level: 'global' };
  return null;
}

export function fitCalibration(
  observations: Observation[],
  opts: { fittedAt: string; minGroupTrain?: number },
): CalibrationArtifact {
  const minN = opts.minGroupTrain ?? MIN_GROUP_TRAIN;
  const rows = observations.filter(usable);
  const train = rows.filter((o) => !isHoldout(o.productId));
  const holdout = rows.filter((o) => isHoldout(o.productId));

  const cells = new Map<string, Observation[]>();
  const niches = new Map<string, Observation[]>();
  const tiers = new Map<string, Observation[]>();
  const push = (m: Map<string, Observation[]>, k: string, o: Observation) => {
    const a = m.get(k);
    if (a) a.push(o);
    else m.set(k, [o]);
  };
  for (const o of train) {
    const t = priceTier(o.price);
    if (o.niche) push(niches, o.niche, o);
    if (t) push(tiers, t, o);
    if (o.niche && t) push(cells, cellKey(o.niche, t), o);
  }
  const collect = (m: Map<string, Observation[]>) => {
    const out: Record<string, GroupRate> = {};
    for (const [k, v] of [...m.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      const g = groupRate(v, minN);
      if (g) out[k] = g;
    }
    return out;
  };

  const artifact: CalibrationArtifact = {
    version: 1,
    fittedAt: opts.fittedAt,
    minGroupTrain: minN,
    trainN: train.length,
    holdoutN: holdout.length,
    holdoutScored: 0,
    holdoutZeroActual: 0,
    mape: null,
    mdape: null,
    errorPct: null,
    holdoutByLevel: { cell: 0, niche: 0, tier: 0, global: 0 },
    rates: {
      cell: collect(cells),
      niche: collect(niches),
      tier: collect(tiers),
      global: groupRate(train, minN),
    },
  };

  const apes: number[] = [];
  for (const o of holdout) {
    const hit = lookupRate(artifact, o.niche, o.price);
    if (!hit) continue; // nothing fitted covers it, so the model would not serve it either
    if (o.units === 0) {
      artifact.holdoutZeroActual++;
      continue;
    }
    artifact.holdoutByLevel[hit.level]++;
    apes.push(Math.abs(o.periodViews * hit.rate - o.units) / o.units);
  }
  artifact.holdoutScored = apes.length;
  if (apes.length) {
    artifact.mape = apes.reduce((a, b) => a + b, 0) / apes.length;
    artifact.mdape = median(apes);
    artifact.errorPct = Math.round(artifact.mdape * 100);
  }
  return artifact;
}

/**
 * The Tier 3 estimate from a fitted rate: units = periodViews * rate. Null when
 * no usable rate exists, so the caller keeps the heuristic model.
 */
export function calibratedUnits(
  table: CalibrationArtifact | null | undefined,
  input: { niche: string | null; price: number | null; periodViews: number },
): { units: number; lookup: RateLookup } | null {
  if (input.periodViews < MIN_PERIOD_VIEWS) return null;
  const lookup = lookupRate(table, input.niche, input.price);
  if (!lookup) return null;
  return { units: Math.round(input.periodViews * lookup.rate), lookup };
}

/** Source of api/_lib/calibration-table.ts for a given fit (or the unfitted state). */
export function renderTableModule(artifact: CalibrationArtifact | null): string {
  return (
    `// GENERATED by pipeline/fit-revenue-calibration.ts. Do not edit by hand.\n` +
    `// null means no fit has been run: the estimator keeps its heuristic rates and\n` +
    `// the UI labels modeled figures without an error band.\n` +
    `import type { CalibrationArtifact } from './revenue-calibration.js';\n\n` +
    `export const FITTED_CALIBRATION: CalibrationArtifact | null = ` +
    `${artifact ? JSON.stringify(artifact, null, 2) : 'null'};\n`
  );
}
