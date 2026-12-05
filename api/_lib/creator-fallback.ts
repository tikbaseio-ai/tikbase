// Identity for a creator who has videos but no `creators` row.
//
// The creators table is only as fresh as the last nightly upsert (max last_seen
// 2026-07-29 when this was written) and 77,279 of 187,795 distinct
// product_videos.creator_key values had no row at all, so the leaderboard and
// product pages link to profiles the creator_profile RPC cannot identify. The
// RPC still computes windows, top videos and lifetime views from product_videos,
// so the only thing missing is who the creator is. That is read here, from the
// videos themselves.

export interface FallbackVideoRow {
  author_name: string | null;
  author_avatar_url?: string | null;
}

export interface SynthesizedCreator {
  creator_key: string;
  display_name: string;
  handle: string | null;
  author_id: null;
  first_seen: null;
  last_seen: null;
  videos_count: number;
  products_count: number;
}

/**
 * The handle is only known when the key IS one. 'id:<digits>' keys are numeric
 * author ids with no public handle, and are never turned into an @handle.
 */
export function handleFromKey(key: string): string | null {
  return key.startsWith('id:') ? null : key;
}

/**
 * Null when the key has no videos either, which is a real 404.
 * `rows` are the key's videos, newest first; the first non-empty author_name wins.
 */
export function synthesizeCreator(
  key: string,
  rows: FallbackVideoRow[],
  videosCount: number,
  productsCount: number,
): SynthesizedCreator | null {
  if (!videosCount || videosCount < 1) return null;
  const name = rows.map((r) => (r.author_name ?? '').trim()).find((n) => n.length > 0);
  return {
    creator_key: key,
    display_name: name || handleFromKey(key) || key,
    handle: handleFromKey(key),
    author_id: null,
    // Not known without the creators row. Null, not a guess from video dates.
    first_seen: null,
    last_seen: null,
    videos_count: videosCount,
    products_count: productsCount,
  };
}
