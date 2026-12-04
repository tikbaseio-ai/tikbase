// The product page's Est. GMV figure and how it was made, shaped from the
// product_revenue_30d row that product_detail() returns. Pure, so it is tested
// without a database.
//
// estimateBasis is one of measured | averaged | calibrated | heuristic, or null for a
// row written before the columns existed (it fills in on the next precompute).
// averagedOverDays is only ever set with basis "averaged".

export type EstimateBasis = 'measured' | 'averaged' | 'calibrated' | 'heuristic';

export interface GmvView {
  estRevenue: number;
  hasRealDelta: boolean;
  days: 30;
  estimateBasis: EstimateBasis | null;
  averagedOverDays: number | null;
}

const BASES = new Set<string>(['measured', 'averaged', 'calibrated', 'heuristic']);

export function shapeGmv(rev: any): GmvView {
  const hasRealDelta = rev?.hasRealDelta === true;
  let basis: EstimateBasis | null = BASES.has(rev?.estimateBasis) ? rev.estimateBasis : null;
  // A real delta is measured whatever an older or odd row says.
  if (hasRealDelta) basis = 'measured';
  const n = Number(rev?.averagedOverDays);
  const averagedOverDays = basis === 'averaged' && Number.isFinite(n) && n > 0 ? Math.round(n) : null;
  if (basis === 'averaged' && averagedOverDays == null) basis = 'heuristic';
  return {
    estRevenue: Number(rev?.estRevenue) || 0,
    hasRealDelta,
    days: 30,
    estimateBasis: basis,
    averagedOverDays,
  };
}
