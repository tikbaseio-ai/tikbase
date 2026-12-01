// Cache-through creator-avatar proxy.
//
// Same problem and same shape as api/thumb.ts: TikTok CDN avatar URLs are
// signed (`x-expires`, `x-signature`) and 403 once stale, so the avatar_url
// stored on `creators` goes dead within about a day and the leaderboard renders
// blank circles. This endpoint caches the bytes in Supabase Storage keyed by
// creator, so each avatar is fetched from TikTok at most once:
//   1. Storage hit  -> redirect to the permanent public URL (immutable cache).
//   2. Storage miss -> read creators.avatar_url, fetch the bytes, upload to
//      Storage, redirect to the stored URL.
//   3. Any failure  -> a neutral placeholder (never 500s the <img> tag).
//
// Keyed on creator_key rather than the URL because the key is stable while the
// signed URL rotates — caching by URL would store a new copy on every refresh.
//
// The storage layout and the write itself live in api/_lib/avatar-cache.ts,
// shared with pipeline/warm-avatars.ts: the warmer caches these same objects
// nightly while the signed URLs are still fresh, which is the only moment the
// fetch can succeed. If the two derived different paths, warming would cache
// bytes this endpoint could never find.
//
// Usage: <img src="/api/avatar?key=<creator_key>">

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient } from '@supabase/supabase-js';
import {
  AVATAR_BUCKET,
  AVATAR_PREFIX,
  avatarPublicUrl,
  avatarStoragePath,
  avatarStorageName,
  cacheAvatar,
  isSignedUrlLive,
} from './_lib/avatar-cache.js';
import { acceptableImage, browserSafeType } from './_lib/image-guard.js';
import { fetchImageBytes, fetchVideoPage, videoIdFromUrl } from './_lib/tiktok-page.js';

function admin() {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Missing Supabase env vars');
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

// Neutral dark circle-ish placeholder. Short cache so a later request retries.
function sendPlaceholder(res: VercelResponse) {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96">' +
    '<rect width="96" height="96" fill="#18181b"/>' +
    '<circle cx="48" cy="38" r="16" fill="#27272a"/>' +
    '<path d="M20 88c0-15 12.5-26 28-26s28 11 28 26z" fill="#27272a"/></svg>';
  res.setHeader('Content-Type', 'image/svg+xml');
  // s-maxage so a miss is not re-resolved against TikTok on every page view.
  res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=600');
  res.setHeader('X-Avatar-Source', 'placeholder');
  res.status(200).send(svg);
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const key = String(req.query.key || '');
  if (!key || key.length > 128) return sendPlaceholder(res);

  let supabase;
  try {
    supabase = admin();
  } catch {
    return sendPlaceholder(res);
  }
  return serveAvatar(supabase, key, res);
}

export async function serveAvatar(supabase: ReturnType<typeof admin>, key: string, res: VercelResponse) {
  const name = avatarStorageName(key);
  const publicUrl = avatarPublicUrl(supabase, key);

  const redirectTo = (target: string, source: string, longCache: boolean) => {
    res.setHeader('X-Avatar-Source', source);
    res.setHeader(
      'Cache-Control',
      longCache
        ? 'public, max-age=86400, s-maxage=31536000, immutable'
        : 'public, max-age=300, s-maxage=3600',
    );
    res.setHeader('Location', target);
    res.status(302).end();
  };

  // 1. Storage hit? Single-key lookup — the cheap shape for one request.
  try {
    const { data: list } = await supabase.storage
      .from(AVATAR_BUCKET)
      .list(AVATAR_PREFIX, { limit: 1, search: name });
    // A stored HEIC (the warmer cached some) cannot be drawn outside Safari, so it
    // counts as a miss and is replaced below.
    const hit = list?.find((f) => f.name === name);
    if (hit && browserSafeType((hit as any).metadata?.mimetype ?? 'image/jpeg')) {
      return redirectTo(publicUrl, 'storage', true);
    }
  } catch {
    /* fall through to miss path */
  }

  // 2. Miss. The avatar_url on `creators` is a signed URL and is almost always
  //    expired by now, so try it only while its signature is live, then fall back
  //    to the creator's avatar as embedded in the public page of one of their
  //    videos (fresh signature, no API key, no credit).
  try {
    const { data: row } = await supabase
      .from('creators')
      .select('avatar_url')
      .eq('creator_key', key)
      .maybeSingle();
    const src = (row as any)?.avatar_url as string | undefined;

    if (src && isSignedUrlLive(src)) {
      const result = await cacheAvatar(supabase, key, src);
      if (result.outcome === 'stored' && browserSafeType(result.contentType)) {
        return redirectTo(result.publicUrl, 'origin', true);
      }
    }

    const { data: vids } = await supabase
      .from('product_videos')
      .select('video_id, video_url')
      .eq('creator_key', key)
      .order('view_count', { ascending: false, nullsFirst: false })
      .limit(2);
    const ids = ((vids as any[]) || [])
      .map((v) => (typeof v.video_id === 'string' && /^\d{15,20}$/.test(v.video_id) ? v.video_id : videoIdFromUrl(v.video_url)))
      .filter((v): v is string => !!v);
    const pages = await Promise.all(ids.map((id) => fetchVideoPage(id, 5000)));
    for (const page of pages) {
      if (!page?.avatar) continue;
      const buf = await fetchImageBytes(page.avatar);
      if (!buf) continue;
      const verdict = acceptableImage(buf);
      if (!verdict.ok || !browserSafeType(verdict.contentType)) continue;
      const { error } = await supabase.storage
        .from(AVATAR_BUCKET)
        .upload(avatarStoragePath(key), buf, {
          contentType: verdict.contentType,
          upsert: true,
          cacheControl: '31536000',
        });
      if (error) return redirectTo(page.avatar, 'page-nostore', false);
      return redirectTo(publicUrl, 'page', true);
    }
    return sendPlaceholder(res);
  } catch {
    return sendPlaceholder(res);
  }
}
