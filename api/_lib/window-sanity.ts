// Consistency rules for the per-window sales figures a product row carries.
//
// WHY THIS FILE EXISTS
// Every ranking window (7, 14, 30, ...) is computed on its own, in its own
// precompute pass, from its own view counts. When a product has no snapshot
// pair for a window, each pass falls back to a view-based model, and nothing
// ties the passes together. So a product could show 7 day units above its 30
// day units (a 30 day window contains the 7 day one, so that is impossible), or
// more units in a window than the product has ever sold.
//
// The rules, applied wherever `windows` is attached to a row:
//   1. A figure that is not a finite, non-negative number is "no figure" (null).
//   2. No window may exceed the product's lifetime sold count (when it is known).
//   3. A longer window may not be smaller than a shorter one it contains.
//
// When two windows disagree the measured one wins over a modelled one: a
// modelled longer window is raised to the shorter figure, a modelled shorter
// window is lowered to the longer figure. If both are measured (a span
// normalisation can overshoot) the shorter one is lowered. Any figure that is
// changed stops claiming to be measured and drops its error band, because the
// number is no longer what the model or the snapshots produced.
//
// Pure: no network, no database. Tested in tests/window-sanity.test.ts.

export interface WindowFigure {
  revenue: number;
  unitsSold: number;
  hasRealDelta: boolean;
  hasRealPrice: boolean;
  errorBandPct?: number | null;
  /** Set when the units are a measured rate over this many days (basis "averaged"). */
  averagedOverDays?: number | null;
  trendFactor?: number | null;
  /** Set (YYYY-MM-DD) for a 'not tracked since' figure. */
  staleSince?: string | null;
  /** Set when this figure was changed to make the windows consistent. */
  adjusted?: boolean;
}

function validUnits(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n) && n >= 0;
}

function pricePerUnit(w: WindowFigure): number | null {
  return w.unitsSold > 0 && Number.isFinite(w.revenue) && w.revenue >= 0
    ? w.revenue / w.unitsSold
    : null;
}

function withUnits<T extends WindowFigure>(w: T, units: number, unitPrice: number | null): T {
  const price = pricePerUnit(w) ?? unitPrice;
  return {
    ...w,
    unitsSold: units,
    revenue: price != null ? units * price : units === 0 ? 0 : w.revenue,
    hasRealDelta: false,
    errorBandPct: null,
    // No longer the rate the snapshots produced, so it stops saying "averaged".
    averagedOverDays: null,
    trendFactor: null,
    adjusted: true,
  };
}

/**
 * Make one product's window figures consistent. Input keys are window lengths in
 * days ("7", "30", ...). A null entry stays null (not ranked in that window is
 * not a figure). Returns a new object; the input is not modified.
 */
export function reconcileWindows<T extends WindowFigure>(
  windows: Record<string, T | null>,
  lifetimeUnits: number | null | undefined,
): Record<string, T | null> {
  const out: Record<string, T | null> = {};
  const keys = Object.keys(windows).sort((a, b) => Number(a) - Number(b));

  // Rules 1 and 2.
  const lifetime = validUnits(lifetimeUnits) && lifetimeUnits > 0 ? lifetimeUnits : null;
  for (const k of keys) {
    const w = windows[k];
    if (w == null) { out[k] = null; continue; }
    if (!validUnits(w.unitsSold)) { out[k] = null; continue; }
    out[k] = lifetime != null && w.unitsSold > lifetime
      ? withUnits(w, lifetime, pricePerUnit(w))
      : w;
  }

  // Rule 3: walk from the shortest window up, each against the next one that has a figure.
  const present = keys.filter((k) => out[k] != null);
  for (let i = 0; i < present.length - 1; i++) {
    const shortK = present[i];
    const longK = present[i + 1];
    const s = out[shortK] as T;
    const l = out[longK] as T;
    if (s.unitsSold <= l.unitsSold) continue;
    if (!l.hasRealDelta) {
      out[longK] = withUnits(l, s.unitsSold, pricePerUnit(s));
    } else {
      out[shortK] = withUnits(s, l.unitsSold, pricePerUnit(l));
      // Lowering the shorter window can only help the pair before it, but check
      // anyway so the result is consistent whatever the input order was.
      for (let j = i - 1; j >= 0; j--) {
        const pk = present[j];
        const p = out[pk] as T;
        const cur = out[present[j + 1]] as T;
        if (p.unitsSold > cur.unitsSold) out[pk] = withUnits(p, cur.unitsSold, pricePerUnit(cur));
        else break;
      }
    }
  }
  return out;
}
