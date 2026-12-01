/**
 * Same-origin image URLs for catalogue art. Stored TikTok CDN urls are signed and
 * expired, so pictures always go through the cache-through proxies in api/.
 */
export const avatarSrc = (creatorKey: string | null | undefined): string | null =>
  creatorKey ? `/api/avatar?key=${encodeURIComponent(creatorKey)}` : null;
