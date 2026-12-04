import { averagedLabel } from '@/lib/source-label';

/**
 * Confidence marker for a revenue figure.
 *
 * The payload has carried hasRealDelta/hasRealPrice since the first ranking
 * shipped and the table never rendered either, so every number looked equally
 * solid — a modelled guess and a measured day-over-day delta were the same
 * pixels. This makes the difference visible at a glance:
 *
 *   green  — measured: units come from a real snapshot delta
 *   amber  — modelled: units estimated from views until sales history accrues
 *   amber  — averaged: a measured sales rate over N days (tooltip says N), scaled to the window
 *
 * The price flag is reported in the tooltip rather than as a third colour: a
 * measured unit count with an estimated price is still a fundamentally better
 * number than a modelled one, and two dimensions of colour would read as four
 * states nobody can remember.
 */
export function ConfidenceDot({
  hasRealDelta,
  hasRealPrice,
  errorBandPct,
  averagedOverDays,
  trendFactor,
  realizedPriceFactor,
}: {
  hasRealDelta: boolean;
  hasRealPrice: boolean;
  /** Holdout error of the fitted rate behind this figure. Absent unless a real fit
   *  produced the number; never defaulted, so an unfitted model says only "modeled". */
  errorBandPct?: number | null;
  /** Units are a measured sales rate from snapshots this many days apart, scaled to the window. */
  averagedOverDays?: number | null;
  /** The averaged rate was scaled by this sales-pace factor, measured from our own snapshots. */
  trendFactor?: number | null;
  /** Revenue = units x price x this (coupons and deals cut what buyers pay). */
  realizedPriceFactor?: number | null;
}) {
  const averaged = !hasRealDelta && averagedOverDays != null && averagedOverDays > 0;
  const band = !hasRealDelta && errorBandPct != null ? `, about +/-${errorBandPct}%` : '';
  const priceBase = hasRealPrice ? ' Price is the listed price' : ' Price estimated from the category median';
  const priceNote = realizedPriceFactor != null && realizedPriceFactor > 0 && realizedPriceFactor < 1
    ? `${priceBase}; revenue uses an estimated average selling price (${Math.round(realizedPriceFactor * 100)}% of it), since coupons and deals cut what buyers pay.`
    : `${priceBase}.`;
  const trendNote = trendFactor != null && trendFactor > 0
    ? ` Adjusted x${trendFactor.toFixed(2)} for recent sales pace, measured from our own tracked products.`
    : '';
  const title = averaged
    ? `${averagedLabel(averagedOverDays!)}: units sold are the measured sales rate between two snapshots ${Math.round(averagedOverDays!)} days apart, scaled to this window. Not a measurement of the window itself.${trendNote}${priceNote}`
    : hasRealDelta
    ? `Measured: units sold came from a real day-over-day sales snapshot.${
        hasRealPrice ? ' Price is the listed price.' : ' Price estimated from the category median.'
      }`
    : `Modeled${band}: units sold estimated from video views, no usable sales snapshot for this window yet.${
        hasRealPrice ? ' Price is the listed price.' : ' Price also estimated from the category median.'
      }`;

  return (
    <span
      title={title}
      className="inline-block h-1.5 w-1.5 rounded-full flex-shrink-0 cursor-help"
      style={{ backgroundColor: hasRealDelta ? 'hsl(var(--primary))' : 'hsl(var(--warning))' }}
      data-testid={`confidence-${hasRealDelta ? 'measured' : averaged ? 'averaged' : 'modeled'}`}
    />
  );
}
