// Resolve FRESH image URLs from a public TikTok video page, with no API key and
// no ScrapeCreators credit.
//
// Why this exists. Every picture URL the scraper stores for a video cover, a
// creator avatar, or a product whose only image came off a video is a signed
// CDN URL (`x-expires`, `x-signature`). It 403s once the signature lapses, which
// is about a day, so almost nothing we stored renders. TikTok's public oEmbed
// used to hand back a `thumbnail_url`; it no longer does (measured 2026-12-01).
// The video page itself still embeds, for any public video:
//   - video.cover            a fresh signed cover for that video
//   - author.avatarLarger    a fresh signed avatar for its creator
//   - anchors[].extra        the shop product shown on the video, whose
//                            cover_url is an UNSIGNED, stable product photo
//
// Pure parsing lives here so it is tested without a network.

const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

export type VideoPageImages = {
  /** Fresh signed cover of the video itself. */
  cover: string | null;
  /** Fresh signed avatar of the video's creator. */
  avatar: string | null;
  /** product_id (as a string) to the stable product photo URL. */
  products: Record<string, string>;
};

const DATA_RE = /<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/;

function httpsUrl(v: unknown): string | null {
  return typeof v === 'string' && /^https:\/\//.test(v) ? v : null;
}

/**
 * Pull the image URLs out of a video page's HTML. Null when the page carries no
 * video (deleted, private, under review, or a bot wall).
 */
export function parseVideoPage(html: string): VideoPageImages | null {
  const m = DATA_RE.exec(html);
  if (!m) return null;
  let item: any;
  try {
    const data = JSON.parse(m[1]);
    item = data?.['__DEFAULT_SCOPE__']?.['webapp.video-detail']?.itemInfo?.itemStruct;
  } catch {
    return null;
  }
  if (!item || typeof item !== 'object') return null;

  const video = item.video || {};
  const author = item.author && typeof item.author === 'object' ? item.author : {};
  const products: Record<string, string> = {};

  for (const anchor of Array.isArray(item.anchors) ? item.anchors : []) {
    let list: any;
    try {
      list = JSON.parse(anchor?.extra ?? '[]');
    } catch {
      continue;
    }
    for (const entry of Array.isArray(list) ? list : []) {
      // `id` is a string here. Inside the nested `extra` the same id is a bare
      // number past 2^53, which JSON.parse would round, so never read it there.
      const id = typeof entry?.id === 'string' ? entry.id : null;
      if (!id || !/^\d{5,25}$/.test(id)) continue;
      let inner: any;
      try {
        inner = JSON.parse(entry.extra ?? '{}');
      } catch {
        continue;
      }
      const photo = httpsUrl(inner?.cover_url) || httpsUrl(inner?.img_url?.[0]);
      if (photo && !products[id]) products[id] = photo;
    }
  }

  const cover = httpsUrl(video.cover) || httpsUrl(video.originCover) || httpsUrl(video.dynamicCover);
  const avatar =
    httpsUrl(author.avatarLarger) || httpsUrl(author.avatarMedium) || httpsUrl(author.avatarThumb);
  if (!cover && !avatar && Object.keys(products).length === 0) return null;
  return { cover, avatar, products };
}

async function timedFetch(url: string, ms: number, headers: Record<string, string>) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { signal: ctrl.signal, headers, redirect: 'follow' });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetch and parse the public page for one video. The handle in the path is
 * ignored by TikTok, so `@t` works for every id. Null on any failure.
 */
export async function fetchVideoPage(videoId: string, timeoutMs = 6000): Promise<VideoPageImages | null> {
  try {
    const res = await timedFetch(`https://www.tiktok.com/@t/video/${videoId}`, timeoutMs, {
      'user-agent': UA,
      accept: 'text/html,application/xhtml+xml',
      'accept-language': 'en-US,en;q=0.9',
    });
    if (!res.ok) return null;
    return parseVideoPage(await res.text());
  } catch {
    return null;
  }
}

/** Bytes of an image URL, or null. Sends a browser UA; no referrer is needed. */
export async function fetchImageBytes(url: string, timeoutMs = 5000): Promise<Buffer | null> {
  try {
    const res = await timedFetch(url, timeoutMs, { 'user-agent': UA, accept: 'image/*,*/*;q=0.8' });
    if (!res.ok) return null;
    return Buffer.from(await res.arrayBuffer());
  } catch {
    return null;
  }
}

/** The video id out of a stored video_url, or null. */
export function videoIdFromUrl(url: string | null | undefined): string | null {
  const m = /\/video\/(\d{15,20})/.exec(url || '');
  return m ? m[1] : null;
}

/** True when a signed URL's x-expires is in the past (a guaranteed 403). */
export function isExpiredSigned(url: string | null | undefined, now: number = Date.now()): boolean {
  const m = /[?&]x-expires=(\d+)/.exec(url || '');
  return !!m && Number(m[1]) * 1000 <= now;
}
