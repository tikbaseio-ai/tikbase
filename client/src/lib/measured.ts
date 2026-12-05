// Zero that means "we did not measure it". A creator board where every card
// reads "Affiliate 0%" and "0% measured" looks like a broken pipeline, and 0%
// asserts a fact (no creator videos were paid) the data cannot support: only
// about half of video rows carry any ad label, and a missing label is not proof
// of an unpaid video. Absent is N/A with a reason (see NA), never 0%.

export const AFFILIATE_NA_REASON =
  'No video in this window carries TikTok’s “Creator earns commission” label. ' +
  'Only about half of videos carry any label at all, so this is not proof of zero affiliate activity.';

export const CONFIDENCE_NA_REASON =
  'None of this figure is backed by measured sales snapshots yet; it is modeled from views.';

/** "42%" for a positive share, null (render N/A) for absent or zero. */
export function affiliateText(intensity: number | null | undefined): string | null {
  if (intensity == null || !Number.isFinite(intensity) || intensity <= 0) return null;
  return `${Math.round(intensity * 100)}%`;
}

/** "63% measured" for a positive share, null (render N/A) when nothing is measured. */
export function measuredText(confidence: number | null | undefined): string | null {
  if (confidence == null || !Number.isFinite(confidence) || confidence <= 0) return null;
  return `${Math.round(confidence * 100)}% measured`;
}
