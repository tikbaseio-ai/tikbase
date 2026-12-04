import test from 'node:test';
import assert from 'node:assert/strict';
import {
  sourceKind, SOURCE_LABEL, safeKalodataUrl, windowLabel, kalodataNote, formatKalodataPercent,
  type KalodataFigure,
} from '../client/src/lib/source-label';

const fig = (over: Partial<KalodataFigure> = {}): KalodataFigure => ({
  value: 9.999, text: '>999.9%', capped: true, source: 'kalodata',
  url: 'https://www.kalodata.com/product/detail?id=1729472017600516508&region=US',
  asOf: '2026-12-01', window: 'last_30d', ...over,
});

test('labels use the agreed words (jittered Kalodata figures read just "Estimate")', () => {
  assert.deepEqual(SOURCE_LABEL, { measured: 'Measured', modeled: 'Modeled', kalodata: 'Kalodata estimate', estimate: 'Estimate' });
});

test('a real delta is Measured; no real delta or unknown is Modeled', () => {
  assert.equal(sourceKind({ hasRealDelta: true }), 'measured');
  assert.equal(sourceKind({ hasRealDelta: false }), 'modeled');
  assert.equal(sourceKind({ hasRealDelta: null }), 'modeled');
  assert.equal(sourceKind({}), 'modeled');
});

test('a figure from Kalodata is always a Kalodata estimate, even next to a real delta flag', () => {
  assert.equal(sourceKind({ fromKalodata: true }), 'kalodata');
  assert.equal(sourceKind({ fromKalodata: true, hasRealDelta: true }), 'kalodata');
});

test('only https links to kalodata.com are linkable', () => {
  assert.ok(safeKalodataUrl('https://www.kalodata.com/product/detail?id=1&region=US'));
  assert.ok(safeKalodataUrl('https://kalodata.com/x'));
  assert.equal(safeKalodataUrl('http://www.kalodata.com/x'), null);
  assert.equal(safeKalodataUrl('https://evil.test/www.kalodata.com'), null);
  assert.equal(safeKalodataUrl('https://www.kalodata.com.evil.test/x'), null);
  assert.equal(safeKalodataUrl('javascript:alert(1)'), null);
  assert.equal(safeKalodataUrl(null), null);
  assert.equal(safeKalodataUrl(''), null);
});

test('window and note text say whose figure it is and for when', () => {
  assert.equal(windowLabel('last_30d'), 'last 30 days');
  assert.equal(windowLabel('nov_2026'), 'nov 2026');
  const n = kalodataNote(fig());
  assert.match(n, /Kalodata estimate/);
  assert.match(n, /last 30 days/);
  assert.match(n, /2026-12-01/);
  assert.match(n, /at least this high/);
  assert.doesNotMatch(kalodataNote(fig({ capped: false })), /at least/);
});

test('percent text prefers Kalodata\u2019s own wording and falls back to the number', () => {
  assert.equal(formatKalodataPercent(fig()), '>999.9%');
  assert.equal(formatKalodataPercent(fig({ text: null, capped: false, value: 0.2 })), '20%');
  assert.equal(formatKalodataPercent(fig({ text: null, capped: false, value: -0.503 })), '-50.3%');
});
