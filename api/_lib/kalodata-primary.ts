// Kalodata-first ("primary") precedence, as a pure layer over the gap-fill one.
//
// Two modes, one question: when TikBase and Kalodata both have a figure for the
// same field, which one is the headline?
//
//   gap      (default)  Ours is the headline. Kalodata appears only where we have
//                       nothing. This is api/_lib/kalodata-gap-fill.ts, unchanged.
//   primary             For a product or creator Kalodata covers, Kalodata's figure
//                       is the headline for the fields below, labelled "Kalodata
//                       estimate" with its source link. Our own figure, if we have
//                       one, rides along as `ours` for a secondary line, with its
//                       own Measured or Modeled label.
//
// What does not change in either mode:
//   * Nothing is averaged, blended or scaled. A field shows one headline value
//     from one source and, in primary mode, our value beside it. They never meet.
//   * Nothing stored is overwritten. This runs at read time on the way out.
//   * Rankings, estimates, snapshots and precompute never read Kalodata.
//   * A field Kalodata has no value for is not primary: ours stays the headline.
//   * Only like-for-like windows are primary. Kalodata's revenue, units and growth
//     are for its last 30 days, so a row for any other window is not used for them.
//
// Which fields are primary, and why (details in the calibration section of
// /workspace/tikbase-kalo-plan.md):
//   revenue_30d, units_30d   our modeled figure is built from video views that stop
//                            refreshing, and a measured one needs a snapshot pair
//                            inside the window; Kalodata is complete for covered ids
//   growth                   ours exists only with a snapshot pair 30 days apart
//   commission_rate          ours is 0 or null for nearly every product
//   creator followers, gmv   we store no follower counts and our creator GMV is 0
//                            for creators whose products we do not rank
// Not primary: price. Our stored price is a listed price from the product page,
// Kalodata's is a listed price or a variant range; neither is "more complete".

import {
  figure,
  fillCreator,
  fillProduct,
  handleKey,
  type CreatorFill,
  type KalodataFigure,
  type KalodataRow,
  type ProductFill,
} from './kalodata-gap-fill.js';

export type BlendMode = 'gap' | 'primary';
export type OursKind = 'measured' | 'modeled';

/** Our own figure for the same field, carried only so the UI can show it as the secondary line. */
export interface OursFigure {
  value: number;
  kind: OursKind;
}

/** A Kalodata figure that is the headline, with ours (when we have one) beside it. */
export interface PrimaryFigure extends KalodataFigure {
  primary: true;
  ours?: OursFigure;
}

export interface ProductMeasuredBlend {
  /** Fraction. 0 counts as absent (TikTok does not populate it). */
  commission_rate?: number | null;
  /** Our growth as a fraction; null unless a real snapshot pair backs it. */
  growth?: number | null;
  /** Our 30 day revenue (measured or modeled). */
  revenue?: number | null;
  /** Our 30 day units, if we carry them. */
  units?: number | null;
  /** How each of ours was produced, for its label. Unlisted fields are 'modeled'. */
  kinds?: { commission_rate?: OursKind; growth?: OursKind; revenue?: OursKind; units?: OursKind };
}

export interface ProductBlend {
  commission_rate?: KalodataFigure | PrimaryFigure;
  growth?: KalodataFigure | PrimaryFigure;
  revenue?: PrimaryFigure;
  units?: PrimaryFigure;
}

export interface CreatorMeasuredBlend {
  followers?: number | null;
  gmv?: number | null;
  kinds?: { followers?: OursKind; gmv?: OursKind };
}

export interface CreatorBlend {
  followers?: KalodataFigure | PrimaryFigure;
  gmv?: KalodataFigure | PrimaryFigure;
}

const present = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);


function primaryFigure(
  row: KalodataRow,
  value: number | null | undefined,
  text: string | null | undefined,
  ours: number | null | undefined,
  oursKind: OursKind,
  opts: { capped?: boolean; oursCountsAtZero?: boolean } = {},
): PrimaryFigure | undefined {
  const f = figure(row, value ?? null, text ?? null, opts.capped === true);
  if (!f) return undefined;
  const haveOurs = present(ours) && (opts.oursCountsAtZero ? true : ours > 0);
  return { ...f, primary: true, ...(haveOurs ? { ours: { value: ours as number, kind: oursKind } } : {}) };
}

/** True for a row whose window is the one our 30 day figures describe. */
const isLast30 = (row: KalodataRow) => row.window_key === 'last_30d';

/**
 * Product figures to show. In 'gap' mode this IS fillProduct (same keys, same
 * values). In 'primary' mode Kalodata leads wherever it has a figure.
 */
export function blendProduct(
  measured: ProductMeasuredBlend,
  kalo: KalodataRow | undefined | null,
  mode: BlendMode,
): ProductBlend {
  if (mode !== 'primary') return fillProduct(measured, kalo) as ProductFill;
  if (!kalo || kalo.entity_type !== 'product') return {};
  const kinds = measured.kinds ?? {};
  const out: ProductBlend = {};
  const commission = primaryFigure(kalo, kalo.commission_rate, kalo.commission_text, measured.commission_rate, kinds.commission_rate ?? 'measured');
  if (commission) out.commission_rate = commission;
  if (isLast30(kalo)) {
    // A measured growth of exactly 0 is a real claim, so 0 counts as "ours" here.
    const growth = primaryFigure(kalo, kalo.growth, kalo.growth_text, measured.growth, kinds.growth ?? 'measured', {
      capped: kalo.growth_capped, oursCountsAtZero: true,
    });
    if (growth) out.growth = growth;
    const revenue = primaryFigure(kalo, kalo.revenue, kalo.revenue_text, measured.revenue, kinds.revenue ?? 'modeled');
    if (revenue) out.revenue = revenue;
    const units = primaryFigure(kalo, kalo.units_sold ?? null, kalo.units_text ?? null, measured.units, kinds.units ?? 'modeled');
    if (units) out.units = units;
  }
  return out;
}

/** Creator figures to show: gap-fill in 'gap' mode, Kalodata-first in 'primary' mode. */
export function blendCreator(
  measured: CreatorMeasuredBlend,
  kalo: KalodataRow | undefined | null,
  mode: BlendMode,
  opts: { days?: number } = {},
): CreatorBlend {
  if (mode !== 'primary') return fillCreator(measured, kalo) as CreatorFill;
  if (!kalo || kalo.entity_type !== 'creator') return {};
  const kinds = measured.kinds ?? {};
  const out: CreatorBlend = {};
  // Followers are a count as of the pull, not a window figure.
  const followers = primaryFigure(kalo, kalo.followers, kalo.followers_text, measured.followers, kinds.followers ?? 'measured');
  if (followers) out.followers = followers;
  // Kalodata GMV is for its last 30 days; a 7 day leaderboard must not lead with it.
  if (isLast30(kalo) && (opts.days == null || opts.days === 30)) {
    const gmv = primaryFigure(kalo, kalo.revenue, kalo.revenue_text, measured.gmv, kinds.gmv ?? 'modeled');
    if (gmv) out.gmv = gmv;
  }
  return out;
}

/**
 * Attach creator blend figures to leaderboard rows. Same contract as
 * annotateCreators: the SAME array comes back when nothing attaches, and rows are
 * copied, never mutated (the input is a process-wide cache).
 */
export function annotateCreatorsBlend<
  T extends { creator_key?: string; handle?: string | null; metrics?: { attributedGmv?: number | null; gmvConfidence?: number | null } },
>(
  rows: T[],
  byHandle: Map<string, KalodataRow>,
  mode: BlendMode,
  opts: { days?: number } = {},
): Array<T & { kalodata?: CreatorBlend }> {
  if (byHandle.size === 0) return rows;
  let changed = false;
  const out = rows.map((r) => {
    const key = handleKey(r.handle) ?? handleKey(r.creator_key);
    const kalo = key ? byHandle.get(key) : undefined;
    const fill = blendCreator(
      {
        followers: (r as any).followers ?? null,
        gmv: r.metrics?.attributedGmv ?? null,
        kinds: { gmv: (r.metrics?.gmvConfidence ?? 0) >= 1 ? 'measured' : 'modeled' },
      },
      kalo,
      mode,
      opts,
    );
    if (!fill.followers && !fill.gmv) return r;
    changed = true;
    return { ...r, kalodata: fill };
  });
  return changed ? out : rows;
}

