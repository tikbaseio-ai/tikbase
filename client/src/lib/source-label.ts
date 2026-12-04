// Where a number came from, in the three words the UI uses for it.
//
//   Measured          a real snapshot delta or a stored value
//   Modeled           our own estimate from views and the revenue model
//   Kalodata estimate a third party's modelled figure, shown ONLY where we have
//                     none of our own (api/_lib/kalodata-gap-fill.ts decides that)
//   Estimate          the same third party figure after display jitter
//                     (api/_lib/kalodata-jitter.ts): labelled plainly, no source link
//
// Pure, so the choice is testable without rendering anything.

export type SourceKind = 'measured' | 'modeled' | 'kalodata' | 'estimate';

export const SOURCE_LABEL: Record<SourceKind, string> = {
  measured: 'Measured',
  modeled: 'Modeled',
  kalodata: 'Kalodata estimate',
  estimate: 'Estimate',
};

/** A Kalodata figure as /api/product-trends, /api/product-detail and /api/top-creators send it. */
export interface KalodataFigure {
  value: number;
  /** Kalodata's own rounded text, e.g. ">999.9%". */
  text: string | null;
  /** The figure is a floor (">999.9%"), not a measurement. */
  capped?: boolean;
  source: 'kalodata';
  url: string;
  /** Date of the CSV it came from, YYYY-MM-DD. */
  asOf: string;
  /** Normalised window, e.g. last_30d. */
  window: string;
  /** Display jitter was applied: label it "Estimate", no Kalodata link or name. */
  jittered?: boolean;
  /** Kalodata-first mode: this figure is the headline, not a gap fill. */
  primary?: boolean;
  /** Kalodata-first mode only: our own figure for the same field, shown as the secondary line. */
  ours?: { value: number; kind: 'measured' | 'modeled' };
}

/**
 * Which label a figure gets. A figure that came from Kalodata is always
 * "kalodata", whatever else is true. Otherwise it is "measured" only when the
 * caller says a real delta backs it, and "modeled" in every other case,
 * including when that is unknown: an unlabelled guess must not read as measured.
 */
export function sourceKind(i: { fromKalodata?: boolean; hasRealDelta?: boolean | null }): SourceKind {
  if (i.fromKalodata) return 'kalodata';
  return i.hasRealDelta === true ? 'measured' : 'modeled';
}

/** The label kind for a figure from the Kalodata read layer: "estimate" once jittered. */
export function kalodataKind(f: { jittered?: boolean } | null | undefined): SourceKind {
  return f?.jittered ? 'estimate' : 'kalodata';
}

/** Only link out to Kalodata itself, over https. Anything else is not rendered as a link. */
export function safeKalodataUrl(url: string | null | undefined): string | null {
  try {
    const u = new URL(String(url));
    return u.protocol === 'https:' && (u.hostname === 'www.kalodata.com' || u.hostname === 'kalodata.com')
      ? u.toString()
      : null;
  } catch {
    return null;
  }
}

/**
 * "Averaged over 102 days": the units are a MEASURED sales rate from snapshots that
 * many days apart, scaled to the window. Not "Measured" (it is not this window's
 * sales) and not "Modeled" (it is not a guess from views).
 */
export function averagedLabel(days: number): string {
  const n = Math.max(1, Math.round(days));
  return `Averaged over ${n} ${n === 1 ? 'day' : 'days'}`;
}

/**
 * The tag for the product page's own GMV figure. A real delta is Measured; a rate
 * averaged over N days says so ("Averaged over N days"); anything else, including
 * an old row with no basis recorded, is Modeled.
 */
export function gmvTag(g: {
  hasRealDelta?: boolean | null;
  estimateBasis?: string | null;
  averagedOverDays?: number | null;
}): { kind: SourceKind; label?: string; note?: string } {
  if (g.hasRealDelta === true) return { kind: 'measured' };
  const n = Number(g.averagedOverDays);
  if (g.estimateBasis === 'averaged' && Number.isFinite(n) && n > 0) {
    return {
      kind: 'modeled',
      label: averagedLabel(n),
      note:
        `Units are the measured sales rate between two snapshots ${Math.round(n)} days apart, ` +
        'scaled to 30 days. Not a measurement of the last 30 days itself.',
    };
  }
  return { kind: 'modeled' };
}

/** "last_30d" -> "last 30 days". */
export function windowLabel(window: string): string {
  const m = /^last_(\d+)d$/.exec(window);
  return m ? `last ${m[1]} days` : window.replace(/_/g, ' ');
}

/** Hover text for a Kalodata figure: whose estimate, what window, which file. */
export function kalodataNote(f: KalodataFigure): string {
  if (f.jittered) {
    return (
      `Estimate for the ${windowLabel(f.window)}, from the list of ${f.asOf}. ` +
      'It is a modelled figure, not measured by TikBase.' +
      (f.primary && f.ours ? ' Our own figure is shown below it, separately.' : '') +
      (f.capped ? ' This value is capped, so the real figure is at least this high.' : '')
    );
  }
  return (
    `Kalodata estimate for the ${windowLabel(f.window)}, from their list of ${f.asOf}. ` +
    'It is Kalodata\u2019s own modelled figure, not measured by TikBase, and ' +
    (f.primary
      ? 'is shown first because Kalodata\u2019s coverage of this field is more complete than ours.' +
        (f.ours ? ' Our own figure is shown below it, separately.' : ' We have no figure of our own for it.')
      : 'is shown only because we have no figure of our own for this.') +
    (f.capped ? ' Kalodata caps this value, so the real figure is at least this high.' : '')
  );
}

/** Whether to draw our own number as a secondary line under a Kalodata-first headline. */
export function showsOurs(f: KalodataFigure | undefined | null): f is KalodataFigure & { ours: NonNullable<KalodataFigure['ours']> } {
  return !!f && f.primary === true && !!f.ours && Number.isFinite(f.ours.value);
}

/** "20%" from a fraction, or Kalodata's own text when it has one. */
export function formatKalodataPercent(f: KalodataFigure): string {
  if (f.text) return f.text;
  const p = Math.round(f.value * 1000) / 10;
  return `${p > 0 && f.capped ? '>' : ''}${p}%`;
}
