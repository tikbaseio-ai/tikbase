// Cache-through image proxy for video covers and product photos.
//
// Stored image URLs are signed TikTok CDN links that 403 within about a day, and
// TikTok's public oEmbed no longer returns a thumbnail, so neither the stored URL
// nor oEmbed can be trusted. What still works, for free, is the public video page
// (api/_lib/tiktok-page.ts): it embeds a fresh cover for the video and the stable,
// unsigned photo of the shop product on it. This endpoint resolves through that
// page once and caches the bytes in Supabase Storage, so TikTok is asked at most
// once per object, ever:
//   1. Storage hit  -> redirect to the permanent public URL (immutable cache).
//   2. Storage miss -> resolve, fetch the bytes, upload, redirect to the stored URL.
//   3. Any failure  -> a neutral placeholder (never 500s the <img> tag).
//
// Usage: <img src="/api/thumb?vid=<tiktok video id>">
//        <img src="/api/thumb?product_id=<tiktok shop product id>">

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient } from '@supabase/supabase-js';
import { acceptableImage, browserSafeType, plausibleVideoId } from './_lib/image-guard.js';
import {
  fetchImageBytes,
  fetchVideoPage,
  isExpiredSigned,
  videoIdFromUrl,
} from './_lib/tiktok-page.js';

const BUCKET = 'thumbnails';

function admin() {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Missing Supabase env vars');
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

// Neutral dark placeholder with a small play glyph. Short cache so a later
// request can retry resolving the real thumbnail.
function sendPlaceholder(res: VercelResponse) {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="356" viewBox="0 0 200 356">' +
    '<rect width="200" height="356" fill="#18181b"/>' +
    '<circle cx="100" cy="178" r="26" fill="#27272a"/>' +
    '<path d="M92 166l20 12-20 12z" fill="#52525b"/></svg>';
  res.setHeader('Content-Type', 'image/svg+xml');
  // s-maxage so a miss is not re-resolved against TikTok on every page view.
  res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=600');
  res.setHeader('X-Thumb-Source', 'placeholder');
  res.status(200).send(svg);
}

export type Admin = ReturnType<typeof admin>;

function redirectTo(res: VercelResponse, target: string, source: string, longCache: boolean) {
  res.setHeader('X-Thumb-Source', source);
  res.setHeader(
    'Cache-Control',
    longCache ? 'public, max-age=86400, s-maxage=31536000, immutable' : 'public, max-age=300, s-maxage=3600',
  );
  res.setHeader('Location', target);
  res.status(302).end();
}

async function inStorage(supabase: Admin, folder: string, name: string): Promise<boolean> {
  try {
    const { data } = await supabase.storage.from(BUCKET).list(folder, { limit: 1, search: name });
    return !!data && data.some((f) => f.name === name);
  } catch {
    return false;
  }
}

/** Fetch a remote image, verify the bytes, store them. The stored public URL, or null. */
async function fetchAndStore(supabase: Admin, src: string, path: string): Promise<string | null> {
  const buf = await fetchImageBytes(src);
  if (!buf) return null;
  // Stored under the type the BYTES are, not the type the origin claimed.
  const verdict = acceptableImage(buf);
  if (!verdict.ok || !browserSafeType(verdict.contentType)) return null;
  const { error } = await supabase.storage
    .from(BUCKET)
    .upload(path, buf, { contentType: verdict.contentType, upsert: true, cacheControl: '31536000' });
  if (error) return null;
  return supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
}

export async function serveVideoThumb(supabase: Admin, vid: string, res: VercelResponse) {
  const path = `thumbs/${vid}.jpg`;
  if (await inStorage(supabase, 'thumbs', `${vid}.jpg`)) {
    return redirectTo(res, supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl, 'storage', true);
  }
  try {
    const page = await fetchVideoPage(vid);
    if (!page?.cover) return sendPlaceholder(res);
    const stored = await fetchAndStore(supabase, page.cover, path);
    if (stored) return redirectTo(res, stored, 'page', true);
    // Could not store it, but the fresh signed URL works right now.
    return redirectTo(res, page.cover, 'page-nostore', false);
  } catch {
    return sendPlaceholder(res);
  }
}

/**
 * A PRODUCT photo. products.image_url is the first choice when it is still good.
 * About one product in six has only a signed video cover there (always expired),
 * and for those the real photo is read off a video that features the product.
 * Last resort for those: the cover of that video, which is what the row held.
 */
export async function serveProductThumb(supabase: Admin, productId: string, res: VercelResponse) {
  const path = `products/${productId}.jpg`;
  const publicUrl = supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
  if (await inStorage(supabase, 'products', `${productId}.jpg`)) {
    return redirectTo(res, publicUrl, 'storage', true);
  }

  try {
    const { data: row } = await supabase
      .from('products')
      .select('image_url')
      .eq('product_id', productId)
      .maybeSingle();
    const src = (row as any)?.image_url as string | undefined;

    // 1. The stored image, unless it is a signature that has already lapsed.
    if (src && !isExpiredSigned(src)) {
      const stored = await fetchAndStore(supabase, src, path);
      if (stored) return redirectTo(res, stored, 'origin', true);
    }

    // 2. The product photo from a video page that features this product.
    const { data: vids } = await supabase
      .from('product_videos')
      .select('video_id, video_url')
      .eq('product_id', productId)
      .order('view_count', { ascending: false, nullsFirst: false })
      .limit(6);
    const ids = ((vids as any[]) || [])
      .map((v) => (typeof v.video_id === 'string' && /^\d{15,20}$/.test(v.video_id) ? v.video_id : videoIdFromUrl(v.video_url)))
      .filter((v): v is string => !!v);
    if (ids.length === 0) return sendPlaceholder(res);

    // Three pages at a time. A video can carry a different product, or be gone, so
    // a second batch is tried before giving up.
    const pages: Awaited<ReturnType<typeof fetchVideoPage>>[] = [];
    for (let i = 0; i < ids.length; i += 3) {
      const batch = await Promise.all(ids.slice(i, i + 3).map((id) => fetchVideoPage(id, 5000)));
      pages.push(...batch);
      for (const page of batch) {
        const photo = page?.products[productId];
        if (!photo) continue;
        const stored = await fetchAndStore(supabase, photo, path);
        if (stored) return redirectTo(res, stored, 'video-page', true);
      }
    }

    // 3. No photo anywhere: the video cover beats an empty tile. Short cache, so
    //    the real photo is retried later.
    for (let i = 0; i < pages.length; i++) {
      const cover = pages[i]?.cover;
      if (!cover) continue;
      const stored = await fetchAndStore(supabase, cover, `thumbs/${ids[i]}.jpg`);
      if (stored) return redirectTo(res, stored, 'video-cover', false);
    }
    return sendPlaceholder(res);
  } catch {
    return sendPlaceholder(res);
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const productId = String(req.query.product_id || '');
  const vid = String(req.query.vid || '');

  let supabase: Admin;
  try {
    supabase = admin();
  } catch {
    return sendPlaceholder(res);
  }

  // product_id and vid are separate sources; product_id wins when both appear.
  if (productId) {
    if (!/^[A-Za-z0-9_-]{5,64}$/.test(productId)) return sendPlaceholder(res);
    return serveProductThumb(supabase, productId, res);
  }
  if (!plausibleVideoId(vid)) return sendPlaceholder(res);
  return serveVideoThumb(supabase, vid, res);
}
