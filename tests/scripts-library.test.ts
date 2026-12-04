import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FREE_HOOKS_PER_CATEGORY, rankHookRows, sliceForCaller, type HookRow } from '../api/_lib/scripts-library.ts';

const NOW = Date.parse('2026-12-04T00:00:00Z');
const day = 86_400_000;

function row(i: number, over: Partial<HookRow> = {}): HookRow {
  return {
    video_id: `v${i}`,
    product_id: `1000${i}`,
    hook_text: `unique hook number ${i} about the product`,
    hook_end_seconds: 2.5,
    hook_type: i % 2 ? 'question' : 'price-anchor',
    template: null,
    view_count: 1_000_000 - i * 1000,
    like_count: 40_000,
    outlier_ratio: 2,
    creator_key: `c${i}`,
    author_name: `Creator ${i}`,
    video_url: `https://www.tiktok.com/@c${i}/video/${i}`,
    posted_at: new Date(NOW - 10 * day).toISOString(),
    duration_seconds: 30,
    products: { title: `P${i}`, niche_slug: 'gym-fitness', sale_price: 19.99, sold_count: 1200 },
    ...over,
  };
}

const rows = Array.from({ length: 10 }, (_, i) => row(i + 1));

test('free caller gets exactly the best 3, whatever type or page is asked for', () => {
  const ranked = rankHookRows(rows, NOW);
  const base = sliceForCaller(ranked, { isPaid: false });
  assert.equal(base.hooks.length, FREE_HOOKS_PER_CATEGORY);
  assert.equal(base.total, 10);
  assert.equal(base.type_counts, null);
  const pushed = sliceForCaller(ranked, { isPaid: false, type: 'question', page: 4, limit: 50 });
  assert.deepEqual(pushed.hooks.map((h) => h.id), base.hooks.map((h) => h.id));
});

test('paid caller filters by type, pages, and gets type counts', () => {
  const ranked = rankHookRows(rows, NOW);
  const q = sliceForCaller(ranked, { isPaid: true, type: 'question', limit: 3 });
  assert.equal(q.total, 5);
  assert.equal(q.hooks.length, 3);
  assert.ok(q.hooks.every((h) => h.type === 'question'));
  assert.deepEqual(q.type_counts, { question: 5, 'price-anchor': 5 });
  const p2 = sliceForCaller(ranked, { isPaid: true, limit: 4, page: 3 });
  assert.equal(p2.hooks.length, 2);
  assert.equal(sliceForCaller(ranked, { isPaid: true, type: 'not-a-type' }).total, 10);
});

test('the same hook line on two videos is shown once, the stronger copy', () => {
  const dup = [row(1, { hook_text: 'Why is nobody talking about this?' }), row(2, { hook_text: 'why is nobody talking about THIS', view_count: 10 })];
  const ranked = rankHookRows(dup, NOW);
  assert.equal(ranked.length, 1);
  assert.equal(ranked[0].video_id, 'v1');
});

test('cards carry the source link, creator credit and the product sold count', () => {
  const c = sliceForCaller(rankHookRows(rows, NOW), { isPaid: false }).hooks[0];
  assert.match(c.video_url!, /tiktok\.com/);
  assert.ok(c.creator.key);
  assert.equal(c.product.sold_count, 1200);
  assert.ok(c.type_label.length > 0);
});

test('an unknown stored type is shown as Other, not dropped', () => {
  const c = sliceForCaller(rankHookRows([row(1, { hook_type: 'weird' })], NOW), { isPaid: true }).hooks[0];
  assert.equal(c.type, 'other');
});
