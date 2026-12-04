// "Last measured": the date of the newest snapshot we hold for a product. It is a
// date the pipeline really fetched, never today's date by default, so a product the
// nightly run has not reached shows an older date (or none) instead of a made-up one.

/** Newest snapshot_date (YYYY-MM-DD) in a list of snapshot rows, or null. */
export function latestSnapshotDate(snapshots: { snapshot_date?: string | null }[] | null | undefined): string | null {
  let best: string | null = null;
  for (const s of snapshots ?? []) {
    const d = s?.snapshot_date;
    if (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}/.test(d)) {
      const day = d.slice(0, 10);
      if (best === null || day > best) best = day;
    }
  }
  return best;
}
