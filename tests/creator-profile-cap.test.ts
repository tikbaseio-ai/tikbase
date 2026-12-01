import test from 'node:test';
import assert from 'node:assert/strict';
import { capTopVideos, FREE_TOP_VIDEOS } from '../api/creator-profile';

const strip = Array.from({ length: 12 }, (_, i) => ({ video_id: String(1000 + i), view_count: 1_000_000 - i }));

test('free callers get the first three top videos, in order', () => {
  const out = capTopVideos(strip, 'free');
  assert.equal(FREE_TOP_VIDEOS, 3);
  assert.equal(out.length, 3);
  assert.deepEqual(out, strip.slice(0, 3));
});

test('paid callers get the whole strip, unchanged', () => {
  const out = capTopVideos(strip, 'paid');
  assert.equal(out.length, 12);
  assert.deepEqual(out, strip);
});

test('the cap matches the products cap on the same page (3)', () => {
  assert.equal(FREE_TOP_VIDEOS, 3);
});

test('a short strip is not padded, and a missing one is an empty list', () => {
  assert.equal(capTopVideos(strip.slice(0, 2), 'free').length, 2);
  assert.deepEqual(capTopVideos(null, 'free'), []);
  assert.deepEqual(capTopVideos(undefined, 'paid'), []);
});

test('the free slice is a copy, so capping cannot mutate the source', () => {
  const copy = [...strip];
  capTopVideos(copy, 'free');
  assert.equal(copy.length, 12);
});
