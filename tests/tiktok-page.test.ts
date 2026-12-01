/**
 * Image resolution without a ScrapeCreators credit: parse the public TikTok video
 * page, and prove the proxies use it. The network is stubbed; nothing here
 * touches TikTok or Supabase.
 */
import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseVideoPage,
  isExpiredSigned,
  videoIdFromUrl,
} from '../api/_lib/tiktok-page';
import { serveProductThumb, serveVideoThumb } from '../api/thumb';
import { serveAvatar } from '../api/avatar';
import { browserSafeType } from '../api/_lib/image-guard';
import { fakeSupabase, fakeRes } from './fake-supabase';

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...new Array(600).fill(7)]);
const PRODUCT = '1731464369907471265'; // above 2^53, as real ids are
const VID = '7708071377823141133';

function pageHtml(opts: { cover?: string; avatar?: string; product?: string; photo?: string } = {}) {
  const cover = opts.cover ?? 'https://cdn.test/cover.jpeg?x-expires=9999999999&x-signature=a';
  const avatar = opts.avatar ?? 'https://cdn.test/avatar.jpeg?x-expires=9999999999&x-signature=b';
  const photo = opts.photo ?? 'https://cdn.test/product-photo.jpeg';
  const inner = JSON.stringify({ title: 'X', cover_url: photo, img_url: [photo] });
  // The nested product_id is a bare number: JSON.parse would round it.
  const innerRaw = inner.replace('{', `{"product_id":${PRODUCT},`);
  const list = JSON.stringify([{ keyword: 'X', id: opts.product ?? PRODUCT, type: 33, extra: innerRaw }]);
  const data = {
    __DEFAULT_SCOPE__: {
      'webapp.video-detail': {
        itemInfo: {
          itemStruct: {
            video: { cover },
            author: { avatarLarger: avatar },
            anchors: [{ type: 35, extra: '[]' }, { type: 33, extra: list }],
          },
        },
      },
    },
  };
  return `<html><script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${JSON.stringify(data)}</script></html>`;
}

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

/** Route stubs: TikTok page, and any cdn.test image. Records every URL asked for. */
function stubNetwork(page: string | null) {
  const seen: string[] = [];
  globalThis.fetch = (async (input: any) => {
    const url = String(input);
    seen.push(url);
    if (url.startsWith('https://www.tiktok.com/')) {
      return page === null ? new Response('', { status: 404 }) : new Response(page, { status: 200 });
    }
    if (url.startsWith('https://cdn.test/expired')) return new Response('', { status: 403 });
    return new Response(JPEG, { status: 200, headers: { 'content-type': 'image/jpeg' } });
  }) as typeof fetch;
  return seen;
}

test('parse: cover, avatar and the product photo keyed by the exact product id', () => {
  const p = parseVideoPage(pageHtml())!;
  assert.match(p.cover!, /cover\.jpeg/);
  assert.match(p.avatar!, /avatar\.jpeg/);
  assert.equal(p.products[PRODUCT], 'https://cdn.test/product-photo.jpeg');
});

test('parse: a page with no video data, or garbage, is null', () => {
  assert.equal(parseVideoPage('<html>captcha</html>'), null);
  assert.equal(parseVideoPage('<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__">{not json</script>'), null);
  const gone = '<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__">{"__DEFAULT_SCOPE__":{"webapp.video-detail":{"statusMsg":"reviewing"}}}</script>';
  assert.equal(parseVideoPage(gone), null);
});

test('parse: non-https image urls are ignored', () => {
  const p = parseVideoPage(pageHtml({ cover: 'http://evil.test/x.jpg', avatar: 'javascript:alert(1)' }))!;
  assert.equal(p.cover, null);
  assert.equal(p.avatar, null);
});

test('helpers: expiry and video id', () => {
  assert.equal(isExpiredSigned('https://c/x?x-expires=1&x-signature=a', 5000), true);
  assert.equal(isExpiredSigned('https://c/x?x-expires=9999999999', 5000), false);
  assert.equal(isExpiredSigned('https://c/unsigned.webp'), false);
  assert.equal(videoIdFromUrl(`https://www.tiktok.com/@a/video/${VID}`), VID);
  assert.equal(videoIdFromUrl('https://www.tiktok.com/@a'), null);
});

test('video thumb: resolved through the page, stored, redirected to Storage', async () => {
  const seen = stubNetwork(pageHtml());
  const sb = fakeSupabase();
  const res = fakeRes();
  await serveVideoThumb(sb, VID, res);
  assert.equal(res.statusCode, 302);
  assert.match(res.headers.Location, /thumbnails\/thumbs\/7708071377823141133\.jpg$/);
  assert.match(res.headers['Cache-Control'], /immutable/);
  assert.ok(sb.objects.has(`thumbnails/thumbs/${VID}.jpg`));
  assert.ok(seen.some((u) => u.includes(`/video/${VID}`)));
});

test('video thumb: a Storage hit never touches TikTok', async () => {
  const seen = stubNetwork(pageHtml());
  const sb = fakeSupabase();
  sb.objects.set(`thumbnails/thumbs/${VID}.jpg`, { buf: JPEG, contentType: 'image/jpeg' });
  const res = fakeRes();
  await serveVideoThumb(sb, VID, res);
  assert.equal(res.statusCode, 302);
  assert.equal(seen.length, 0);
});

test('video thumb: a dead page gives the placeholder, not an error', async () => {
  stubNetwork(null);
  const res = fakeRes();
  await serveVideoThumb(fakeSupabase(), VID, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['Content-Type'], 'image/svg+xml');
  assert.equal(res.headers['X-Thumb-Source'], 'placeholder');
  assert.match(res.headers['Cache-Control'], /s-maxage/);
});

test('product thumb: an expired signed image_url is not fetched; the video page photo is used', async () => {
  const seen = stubNetwork(pageHtml());
  const sb = fakeSupabase({
    products: [{ product_id: PRODUCT, image_url: 'https://cdn.test/expired.jpeg?x-expires=1&x-signature=z' }],
    product_videos: [{ product_id: PRODUCT, video_id: VID, video_url: `https://www.tiktok.com/@a/video/${VID}` }],
  });
  const res = fakeRes();
  await serveProductThumb(sb, PRODUCT, res);
  assert.equal(res.statusCode, 302);
  assert.equal(res.headers['X-Thumb-Source'], 'video-page');
  assert.ok(sb.objects.has(`thumbnails/products/${PRODUCT}.jpg`));
  assert.ok(!seen.some((u) => u.includes('expired.jpeg')), 'no request for a guaranteed 403');
  assert.ok(seen.includes('https://cdn.test/product-photo.jpeg'));
});

test('product thumb: a live stable image_url is used and TikTok pages are not fetched', async () => {
  const seen = stubNetwork(pageHtml());
  const sb = fakeSupabase({ products: [{ product_id: PRODUCT, image_url: 'https://cdn.test/stable.webp' }] });
  const res = fakeRes();
  await serveProductThumb(sb, PRODUCT, res);
  assert.equal(res.headers['X-Thumb-Source'], 'origin');
  assert.ok(!seen.some((u) => u.startsWith('https://www.tiktok.com/')));
});

test('product thumb: no photo on the page falls back to the video cover with a short cache', async () => {
  stubNetwork(pageHtml({ product: '1700000000000000001' }));
  const sb = fakeSupabase({
    products: [{ product_id: PRODUCT, image_url: null }],
    product_videos: [{ product_id: PRODUCT, video_id: VID }],
  });
  const res = fakeRes();
  await serveProductThumb(sb, PRODUCT, res);
  assert.equal(res.statusCode, 302);
  assert.equal(res.headers['X-Thumb-Source'], 'video-cover');
  assert.doesNotMatch(res.headers['Cache-Control'], /immutable/);
  assert.ok(!sb.objects.has(`thumbnails/products/${PRODUCT}.jpg`), 'a cover is never stored as the product photo');
});

test('product thumb: no videos and no usable image is the placeholder', async () => {
  stubNetwork(pageHtml());
  const sb = fakeSupabase({ products: [{ product_id: PRODUCT, image_url: null }] });
  const res = fakeRes();
  await serveProductThumb(sb, PRODUCT, res);
  assert.equal(res.headers['X-Thumb-Source'], 'placeholder');
});

test('avatar: an expired avatar_url falls back to the creator avatar on one of their video pages', async () => {
  const seen = stubNetwork(pageHtml());
  const sb = fakeSupabase({
    creators: [{ creator_key: 'someone', avatar_url: 'https://cdn.test/expired-a.jpeg?x-expires=1&x-signature=z' }],
    product_videos: [{ creator_key: 'someone', video_id: VID }],
  });
  const res = fakeRes();
  await serveAvatar(sb, 'someone', res);
  assert.equal(res.statusCode, 302);
  assert.equal(res.headers['X-Avatar-Source'], 'page');
  assert.ok(sb.objects.has('thumbnails/avatars/someone.jpg'));
  assert.ok(!seen.some((u) => u.includes('expired-a')));
});

test('avatar: nothing resolvable is the placeholder', async () => {
  stubNetwork(null);
  const sb = fakeSupabase({ creators: [{ creator_key: 'someone', avatar_url: null }] });
  const res = fakeRes();
  await serveAvatar(sb, 'someone', res);
  assert.equal(res.headers['X-Avatar-Source'], 'placeholder');
});

const HEIC = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypheic'), Buffer.alloc(600, 1)]);

test('avatar: a stored HEIC is a miss and is replaced by a browser-safe image', async () => {
  stubNetwork(pageHtml());
  const sb = fakeSupabase({
    creators: [{ creator_key: 'someone', avatar_url: null }],
    product_videos: [{ creator_key: 'someone', video_id: VID }],
  });
  sb.objects.set('thumbnails/avatars/someone.jpg', { buf: HEIC, contentType: 'image/heic' });
  const res = fakeRes();
  await serveAvatar(sb, 'someone', res);
  assert.equal(res.headers['X-Avatar-Source'], 'page');
  assert.equal(sb.objects.get('thumbnails/avatars/someone.jpg').contentType, 'image/jpeg');
});

test('avatar: a stored webp is still a hit', async () => {
  const seen = stubNetwork(pageHtml());
  const sb = fakeSupabase();
  sb.objects.set('thumbnails/avatars/someone.jpg', { buf: JPEG, contentType: 'image/webp' });
  const res = fakeRes();
  await serveAvatar(sb, 'someone', res);
  assert.equal(res.headers['X-Avatar-Source'], 'storage');
  assert.equal(seen.length, 0);
});

test('image types: HEIC is not browser-safe, the rest are', () => {
  assert.equal(browserSafeType('image/heic'), false);
  assert.equal(browserSafeType('image/svg+xml'), false);
  assert.equal(browserSafeType(undefined), false);
  for (const t of ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif']) assert.equal(browserSafeType(t), true);
});
