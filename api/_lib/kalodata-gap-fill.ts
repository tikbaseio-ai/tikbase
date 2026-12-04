// Gap-fill rules for Kalodata figures. Pure: no I/O, so the precedence is
// testable without a database.
//
// The rule is narrow on purpose. A Kalodata figure may appear ONLY where TikBase
// has no figure of its own for that field. It is never averaged with ours, never
// replaces one of ours, and never feeds a ranking or an estimate. Where we have a
// number (measured or modelled), the function returns nothing for that field and
// the caller keeps its own.
//
// "No figure of our own" is stricter than null for two fields:
//   commission_rate  0 counts as absent. TikTok does not populate it: of 47,837
//                    products zero carry a rate above 0, so a stored 0 is a
//                    default, not a claim that the commission is zero.
//   attributedGmv    0 counts as absent. precompute-creators writes 0 for a
//                    creator whose products are not ranked, by design, and the
//                    page already shows that as N/A.

/** A kalodata_cache row, as the read layer needs it. */
export interface KalodataRow {
  entity_type: 'product' | 'creator';
  source_date: string;
  window_key: string;
  window_text: string | null;
  rank: number;
  kalodata_url: string;
  product_id: string | null;
  handle: string | null;
  revenue: number | null;
  revenue_text: string | null;
  /** Units sold in the window. Optional: only the primary-mode read layer uses it. */
  units_sold?: number | null;
  units_text?: string | null;
  growth: number | null;
  growth_capped: boolean;
  growth_text: string | null;
  commission_rate: number | null;
  commission_text: string | null;
  followers: number | null;
  followers_text: string | null;
  /** Display jitter was applied to this row (api/_lib/kalodata-jitter.ts). Never stored. */
  jittered?: boolean;
}

/** One Kalodata figure, with everything the label needs to attribute it. */
export interface KalodataFigure {
  value: number;
  /** Kalodata's own rounded text, e.g. ">999.9%". Shown verbatim next to the number. */
  text: string | null;
  /** True when the figure is a floor (">999.9%"), not a measurement. */
  capped?: boolean;
  source: 'kalodata';
  url: string;
  /** The date of the CSV the figure came from. */
  asOf: string;
  /** Normalised window, e.g. last_30d. */
  window: string;
  /** Display jitter applied: the UI labels it "Estimate" and shows no Kalodata link. */
  jittered?: boolean;
}

export interface ProductMeasured {
  /** Fraction, 0.2 is 20%. */
  commission_rate?: number | null;
  /** Our own growth, as a fraction. null unless a real snapshot pair backs it. */
  growth?: number | null;
}
export interface ProductFill {
  commission_rate?: KalodataFigure;
  growth?: KalodataFigure;
}

export interface CreatorMeasured {
  followers?: number | null;
  /** metrics.attributedGmv from the nightly creator payload (modelled). */
  gmv?: number | null;
}
export interface CreatorFill {
  followers?: KalodataFigure;
  gmv?: KalodataFigure;
}

const present = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

export function figure(
  row: KalodataRow,
  value: number | null,
  text: string | null,
  capped = false,
): KalodataFigure | undefined {
  if (!present(value)) return undefined;
  return {
    value,
    text,
    ...(capped ? { capped: true } : {}),
    source: 'kalodata',
    url: row.kalodata_url,
    asOf: row.source_date,
    window: row.window_key,
    ...(row.jittered ? { jittered: true } : {}),
  };
}

/** Kalodata figures for the product fields we lack. Empty object when we lack nothing, or they do. */
export function fillProduct(measured: ProductMeasured, kalo: KalodataRow | undefined | null): ProductFill {
  if (!kalo || kalo.entity_type !== 'product') return {};
  const out: ProductFill = {};
  if (!(present(measured.commission_rate) && measured.commission_rate > 0)) {
    const f = figure(kalo, kalo.commission_rate, kalo.commission_text);
    if (f) out.commission_rate = f;
  }
  // A measured growth of 0 is a real claim (flat), so only null is a gap.
  if (!present(measured.growth)) {
    const f = figure(kalo, kalo.growth, kalo.growth_text, kalo.growth_capped);
    if (f) out.growth = f;
  }
  return out;
}

/** Kalodata figures for the creator fields we lack. */
export function fillCreator(measured: CreatorMeasured, kalo: KalodataRow | undefined | null): CreatorFill {
  if (!kalo || kalo.entity_type !== 'creator') return {};
  const out: CreatorFill = {};
  if (!(present(measured.followers) && measured.followers > 0)) {
    const f = figure(kalo, kalo.followers, kalo.followers_text);
    if (f) out.followers = f;
  }
  if (!(present(measured.gmv) && measured.gmv > 0)) {
    const f = figure(kalo, kalo.revenue, kalo.revenue_text);
    if (f) out.gmv = f;
  }
  return out;
}

/** Handle as Kalodata and TikBase both spell it for matching: no @, lower case. */
export function handleKey(h: string | null | undefined): string | null {
  const s = String(h ?? '').trim().replace(/^@/, '').toLowerCase();
  return s || null;
}

/**
 * Attach Kalodata figures to creator leaderboard rows. Returns the SAME array
 * when there is nothing to attach (empty cache, no matching handle, no gaps), so
 * with an empty kalodata_cache the response is byte-identical. Rows are copied,
 * never mutated: the input is a process-wide cache shared between requests.
 */
export function annotateCreators<T extends { creator_key?: string; handle?: string | null; metrics?: { attributedGmv?: number | null } }>(
  rows: T[],
  byHandle: Map<string, KalodataRow>,
): Array<T & { kalodata?: CreatorFill }> {
  if (byHandle.size === 0) return rows;
  let changed = false;
  const out = rows.map((r) => {
    const key = handleKey(r.handle) ?? handleKey(r.creator_key);
    const kalo = key ? byHandle.get(key) : undefined;
    const fill = fillCreator({ followers: (r as any).followers ?? null, gmv: r.metrics?.attributedGmv ?? null }, kalo);
    if (!fill.followers && !fill.gmv) return r;
    changed = true;
    return { ...r, kalodata: fill };
  });
  return changed ? out : rows;
}
