// One row per creator. The API groups by creator_key already; this is the guard
// for the day a second source (or a key that differs only by case) feeds the
// same list, which reads as the same person twice with split counts.

export interface CreatorRowLike {
  creator_key: string;
  videos: number;
  views?: number;
  commissioned_videos?: number;
  last_posted_at?: string | null;
  author_name?: string | null;
}

export function dedupeCreators<T extends CreatorRowLike>(rows: T[]): T[] {
  const byKey = new Map<string, T>();
  for (const r of rows) {
    const k = r.creator_key.trim().toLowerCase();
    const prev = byKey.get(k);
    if (!prev) { byKey.set(k, { ...r }); continue; }
    const merged: T = { ...prev, videos: prev.videos + r.videos };
    if (prev.views != null || r.views != null) merged.views = (prev.views ?? 0) + (r.views ?? 0);
    if (prev.commissioned_videos != null || r.commissioned_videos != null) {
      merged.commissioned_videos = (prev.commissioned_videos ?? 0) + (r.commissioned_videos ?? 0);
    }
    if ((r.last_posted_at ?? '') > (prev.last_posted_at ?? '')) merged.last_posted_at = r.last_posted_at;
    if (!merged.author_name && r.author_name) merged.author_name = r.author_name;
    byKey.set(k, merged);
  }
  return [...byKey.values()];
}
