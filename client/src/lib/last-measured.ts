// Text for the "last measured" chip. Pure, so it is tested without rendering.
//   today      -> "Measured today"
//   yesterday  -> "Measured yesterday"
//   2 to 13d   -> "Measured 5d ago"
//   older      -> "Measured Nov 20"
// A missing, unreadable or future date returns null, and the chip is not drawn.

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function dayNumber(iso: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return null;
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isFinite(t) ? Math.floor(t / 86400000) : null;
}

export function lastMeasuredText(date: string | null | undefined, now: Date = new Date()): string | null {
  if (!date) return null;
  const d = dayNumber(date);
  if (d == null) return null;
  const today = Math.floor(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) / 86400000);
  const age = today - d;
  if (age < 0) return null;
  if (age === 0) return 'Measured today';
  if (age === 1) return 'Measured yesterday';
  if (age < 14) return `Measured ${age}d ago`;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(date)!;
  return `Measured ${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}`;
}

/** Stale after a week: the chip turns amber so a old figure does not read as fresh. */
export function lastMeasuredIsStale(date: string | null | undefined, now: Date = new Date()): boolean {
  if (!date) return false;
  const d = dayNumber(date);
  if (d == null) return false;
  const today = Math.floor(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) / 86400000);
  return today - d > 7;
}

/**
 * Text for a product whose newest reading is old and has nothing else to go on:
 * "Not tracked since Aug 10". Never a 0, which would claim it sold nothing.
 * Null for a missing or unreadable date.
 */
export function notTrackedText(since: string | null | undefined): string | null {
  if (!since) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(since);
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) return null;
  return `Not tracked since ${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}`;
}
