/**
 * Keeping stored video counts current, from data the nightly job already gets.
 *
 * WHY THIS FILE EXISTS
 * product_videos.view_count was written once, when a video was first found, and
 * never again by the keyword and discover paths: a video seen again tomorrow with
 * twice the views was dropped as a duplicate. Only the free related_videos path
 * in Phase 3 raised counts, and only for the (up to) 15 videos TikTok lists per
 * product. So "most viral" was ranked on the count at discovery time.
 *
 * Every keyword search result already carries play_count and digg_count. This
 * file turns a batch of freshly seen videos into inserts (new video) and
 * monotonic updates (count went up), keyed on (product_id, video_id), the same
 * key the unique index uses. No API call is made here, so no credits are spent.
 *
 * Pure planning functions are tested in video-freshness.test.js. The two
 * database helpers take the supabase client as an argument.
 */

/** Numeric TikTok video id from a video URL, or null. */
export function extractVideoId(url) {
  const m = String(url || "").match(/video\/(\d+)/);
  return m ? m[1] : null;
}

/** A count as a positive integer, or null. Zero and junk are "no reading". */
export function toCount(v) {
  const n = typeof v === "number" ? v : Number(String(v ?? "").replace(/[^0-9]/g, ""));
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : null;
}

export function videoKey(productId, videoId) {
  return `${productId}:${videoId}`;
}

/**
 * Collapse candidates seen more than once in one run to one per
 * (product_id, video_id), keeping the higher count of each field. A candidate
 * with no usable video id is dropped: it cannot be matched to a stored row.
 */
export function dedupeCandidates(candidates) {
  const byKey = new Map();
  for (const c of candidates) {
    const videoId = c.video_id || extractVideoId(c.video_url);
    if (!videoId || c.product_id == null) continue;
    const key = videoKey(String(c.product_id), videoId);
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, { ...c, product_id: String(c.product_id), video_id: videoId });
      continue;
    }
    const merged = { ...prev };
    const view = Math.max(toCount(prev.view_count) ?? 0, toCount(c.view_count) ?? 0);
    const like = Math.max(toCount(prev.like_count) ?? 0, toCount(c.like_count) ?? 0);
    merged.view_count = view || null;
    merged.like_count = like || null;
    byKey.set(key, merged);
  }
  return [...byKey.values()];
}

/**
 * Split fresh candidates into new rows and count updates.
 *
 * @param candidates rows shaped like product_videos inserts (product_id,
 *   video_id or video_url, view_count, like_count, ...)
 * @param existingRows stored rows: { id, product_id, video_id, video_url,
 *   view_count, like_count }. A stored row with no video_id is matched through
 *   its URL, so legacy keyword rows are updated instead of duplicated.
 * @returns {{ inserts: object[], updates: {id:any, fields:object}[], unchanged: number }}
 *
 * Counts only ever go up: a lower or missing reading never overwrites a stored
 * one (a video's views do not fall, so a lower number is a stale or partial read).
 */
export function planVideoWrites(candidates, existingRows) {
  const stored = new Map();
  for (const row of existingRows || []) {
    const vid = row.video_id || extractVideoId(row.video_url);
    if (!vid) continue;
    stored.set(videoKey(String(row.product_id), vid), row);
  }

  const inserts = [];
  const updates = [];
  let unchanged = 0;
  for (const c of dedupeCandidates(candidates)) {
    const prior = stored.get(videoKey(c.product_id, c.video_id));
    if (!prior) { inserts.push(c); continue; }
    const fields = {};
    const view = toCount(c.view_count);
    const like = toCount(c.like_count);
    if (view != null && view > (toCount(prior.view_count) ?? 0)) fields.view_count = view;
    if (like != null && like > (toCount(prior.like_count) ?? 0)) fields.like_count = like;
    if (Object.keys(fields).length) updates.push({ id: prior.id, fields });
    else unchanged++;
  }
  return { inserts, updates, unchanged };
}

/**
 * Stored rows for these products, paged (PostgREST caps a response at 1000
 * rows regardless of limit, so an unpaged read silently misses videos and would
 * turn updates into duplicate inserts). Throws on a failed page: a partial read
 * must not be mistaken for "no existing videos".
 */
export async function loadExistingVideos(supabase, productIds) {
  const rows = [];
  const PAGE = 1000;
  for (let i = 0; i < productIds.length; i += 100) {
    const chunk = productIds.slice(i, i + 100);
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await supabase
        .from("product_videos")
        .select("id, product_id, video_id, video_url, view_count, like_count")
        .in("product_id", chunk)
        .order("id", { ascending: true })
        .range(from, from + PAGE - 1);
      if (error) throw new Error("fetch existing videos: " + error.message);
      if (!data?.length) break;
      rows.push(...data);
      if (data.length < PAGE) break;
    }
  }
  return rows;
}

/** Apply { id, fields } updates by primary key with bounded concurrency. */
export async function applyVideoUpdates(supabase, updates, concurrency = 10) {
  let applied = 0, failed = 0;
  let next = 0;
  async function runner() {
    while (true) {
      const i = next++;
      if (i >= updates.length) return;
      const u = updates[i];
      const { error } = await supabase.from("product_videos").update(u.fields).eq("id", u.id);
      if (error) { failed++; if (failed <= 3) console.error("  [WARN] video count update failed:", error.message); }
      else applied++;
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, updates.length) || 1 }, runner));
  return { applied, failed };
}
