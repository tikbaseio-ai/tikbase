import test from 'node:test';
import assert from 'node:assert/strict';
import { ageDays, engagementRate, rankVideos, viewsPerDay } from '../api/_lib/video-rank';

const NOW = Date.parse('2026-11-12T00:00:00Z');
const day = 86400000;
const mk = (url: string, views: number, ageD: number, extra: Record<string, number> = {}) => ({
  video_url: url,
  view_count: views,
  viewsPerDay: viewsPerDay(views, ageDays(new Date(NOW - ageD * day), NOW)),
  engagementRate: engagementRate({ view_count: views, ...extra }),
});

test('a faster young video outranks a bigger old one', () => {
  const r = rankVideos([mk('old', 3_000_000, 90), mk('new', 2_000_000, 4)]);
  assert.deepEqual(r.map((x) => x.video_url), ['new', 'old']);
  assert.equal(r[0].viewsPerDay, 500_000);
});

test('age is floored at 2 days', () => {
  assert.equal(viewsPerDay(1000, 0.1), 500);
  const r = rankVideos([mk('hours', 1000, 0.1), mk('twodays', 900, 2)]);
  assert.equal(r[0].video_url, 'hours');
});

test('ties go to engagement rate, then raw views, then url', () => {
  const a = mk('a', 1000, 2, { like_count: 10 });
  const b = mk('b', 1000, 2, { like_count: 100, comment_count: 5 });
  assert.deepEqual(rankVideos([a, b]).map((x) => x.video_url), ['b', 'a']);
  // equal views/day, no engagement fields: larger raw views first
  const c = mk('c', 2000, 4);
  const d = mk('d', 1000, 2);
  assert.deepEqual(rankVideos([d, c]).map((x) => x.video_url), ['c', 'd']);
  const e = mk('e', 1000, 2);
  assert.deepEqual(rankVideos([e, d]).map((x) => x.video_url), ['d', 'e']);
});

test('engagement is null when no field is stored, and does not mutate input', () => {
  assert.equal(engagementRate({ view_count: 100 }), null);
  assert.equal(engagementRate({ view_count: 0, like_count: 5 }), null);
  const rows = [mk('x', 10, 2), mk('y', 20, 2)];
  rankVideos(rows);
  assert.equal(rows[0].video_url, 'x');
});
