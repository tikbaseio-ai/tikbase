import test from 'node:test';
import assert from 'node:assert/strict';
import { trendReason, emptyChartText, axisTitle, type ProductTrend } from '../client/src/lib/trends';
import { dedupeCreators } from '../client/src/lib/dedupe-creators';

const t = (over: Partial<ProductTrend>): ProductTrend => ({
  status: 'short-history', asOf: '2026-12-04', historyDays: 102, units: null, priorUnits: null, growth: null, points: [], ...over,
});

test('102 days of history is never told a 30 day comparison needs 60', () => {
  const msg = trendReason(t({}), 30);
  assert.ok(!/needs 60/.test(msg), msg);
  assert.match(msg, /too few daily snapshots/);
  assert.match(msg, /102 days/);
});

test('genuinely short history still says what it needs', () => {
  assert.match(trendReason(t({ historyDays: 40 }), 30), /needs 60/);
});

test('the empty chart text does not repeat the history length', () => {
  const text = emptyChartText(t({}), 30);
  assert.equal(text.match(/102 days/g)?.length, 1);
  assert.equal(emptyChartText(null, 30), 'No sales history for this product.');
  assert.match(emptyChartText(t({ status: 'too-few-sales', historyDays: 90 }), 30), /We hold 90 days of history\.$/);
});

test('axis titles carry the unit', () => {
  assert.match(axisTitle('units'), /Units sold per day/);
  assert.match(axisTitle('revenue'), /USD/);
});

test('dedupeCreators merges one creator across rows and keeps distinct ones', () => {
  const out = dedupeCreators([
    { creator_key: 'kajsa', videos: 2, views: 100, author_name: null },
    { creator_key: 'Kajsa', videos: 1, views: 50, author_name: 'Kajsa' },
    { creator_key: 'id:7', videos: 1, views: 5 },
  ]);
  assert.equal(out.length, 2);
  assert.equal(out[0].videos, 3);
  assert.equal(out[0].views, 150);
  assert.equal(out[0].author_name, 'Kajsa');
});
