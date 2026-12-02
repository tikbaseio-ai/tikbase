import test from 'node:test';
import assert from 'node:assert/strict';
import { reconcileWindows, type WindowFigure } from '../api/_lib/window-sanity';
import { estimateProductMetrics } from '../api/top-products';

const w = (unitsSold: number, price = 10, real = false): WindowFigure => ({
  revenue: unitsSold * price,
  unitsSold,
  hasRealDelta: real,
  hasRealPrice: true,
  errorBandPct: real ? null : 40,
});

test('consistent windows pass through untouched', () => {
  const input = { '7': w(100), '30': w(400) };
  const out = reconcileWindows(input, 10_000);
  assert.deepEqual(out, input);
  assert.equal(out['7']!.adjusted, undefined);
});

test('modelled 30d below modelled 7d is raised to the 7d figure', () => {
  const out = reconcileWindows({ '7': w(900), '30': w(300) }, 50_000);
  assert.equal(out['7']!.unitsSold, 900);
  assert.equal(out['30']!.unitsSold, 900);
  assert.equal(out['30']!.revenue, 9000);
  assert.equal(out['30']!.adjusted, true);
  assert.equal(out['30']!.errorBandPct, null);
});

test('measured 7d is kept and a modelled 30d is raised to it', () => {
  const out = reconcileWindows({ '7': w(900, 10, true), '30': w(300) }, 50_000);
  assert.equal(out['7']!.hasRealDelta, true);
  assert.equal(out['7']!.adjusted, undefined);
  assert.equal(out['30']!.unitsSold, 900);
  assert.equal(out['30']!.hasRealDelta, false);
});

test('measured 30d wins over a modelled 7d: the 7d is lowered and loses the measured flag', () => {
  const out = reconcileWindows({ '7': w(900), '30': w(300, 10, true) }, 50_000);
  assert.equal(out['30']!.unitsSold, 300);
  assert.equal(out['30']!.hasRealDelta, true);
  assert.equal(out['7']!.unitsSold, 300);
  assert.equal(out['7']!.revenue, 3000);
  assert.equal(out['7']!.adjusted, true);
});

test('both measured and conflicting: the shorter is lowered and no longer claims to be measured', () => {
  const out = reconcileWindows({ '7': w(500, 10, true), '30': w(400, 10, true) }, 50_000);
  assert.equal(out['7']!.unitsSold, 400);
  assert.equal(out['7']!.hasRealDelta, false);
  assert.equal(out['30']!.hasRealDelta, true);
});

test('no window exceeds lifetime sales, and ordering holds across three windows', () => {
  const out = reconcileWindows({ '7': w(5000), '30': w(2000), '90': w(8000) }, 3000);
  assert.deepEqual(['7', '30', '90'].map((k) => out[k]!.unitsSold), [3000, 3000, 3000]);
  for (const k of ['7', '30', '90']) assert.ok(out[k]!.unitsSold <= 3000);
});

test('7 <= 30 <= 90 <= lifetime after reconciling arbitrary figures', () => {
  const cases = [[10, 5, 1], [1, 2, 3], [100, 50, 70], [0, 0, 0], [9, 9, 2]];
  for (const [a, b, c] of cases) {
    const out = reconcileWindows({ '7': w(a), '30': w(b), '90': w(c) }, 60);
    const u = ['7', '30', '90'].map((k) => out[k]!.unitsSold);
    assert.ok(u[0] <= u[1] && u[1] <= u[2] && u[2] <= 60, JSON.stringify([a, b, c, u]));
    for (const k of ['7', '30', '90']) assert.ok(out[k]!.revenue >= 0);
  }
});

test('unknown lifetime does not clamp; null windows stay null (not ranked is not zero)', () => {
  const out = reconcileWindows({ '7': w(100), '30': null, '90': w(50) }, null);
  assert.equal(out['30'], null);
  assert.equal(out['7']!.unitsSold, 100);
  assert.equal(out['90']!.unitsSold, 100);
});

test('garbage figures become null instead of propagating', () => {
  const bad = { ...w(1), unitsSold: Number.NaN };
  const neg = { ...w(1), unitsSold: -5 };
  const out = reconcileWindows({ '7': bad, '30': neg, '90': w(10) }, 100);
  assert.equal(out['7'], null);
  assert.equal(out['30'], null);
  assert.equal(out['90']!.unitsSold, 10);
});

test('zero-unit window raised from a donor takes the donor price', () => {
  const zero: WindowFigure = { revenue: 0, unitsSold: 0, hasRealDelta: false, hasRealPrice: false };
  const out = reconcileWindows({ '7': w(50, 4), '30': zero }, 1000);
  assert.equal(out['30']!.unitsSold, 50);
  assert.equal(out['30']!.revenue, 200);
});

test('input is not mutated', () => {
  const input = { '7': w(900), '30': w(300) };
  const copy = JSON.parse(JSON.stringify(input));
  reconcileWindows(input, 100);
  assert.deepEqual(input, copy);
});

// ---- estimator ----------------------------------------------------------

const product = { product_id: 'p1', niche_slug: 'beauty', sale_price: 10, sold_count: 1000, created_at: '2025-01-01T00:00:00Z' };
const stats = { periodViews: 5_000_000, periodVideoCount: 50, totalViews: 6_000_000, videoCount: 100 };

test('estimator: a heavy-view product never gets more window units than lifetime sold', () => {
  for (const days of [7, 14, 30, 90, 180, 365]) {
    const m = estimateProductMetrics(product, [], days, 20, [], stats, false, null);
    assert.ok(m.estPeriodUnitsSold! >= 0 && m.estPeriodUnitsSold! <= 1000, `${days}d: ${m.estPeriodUnitsSold}`);
  }
});

test('estimator: a span-scaled measured delta that overshoots lifetime is cut and loses the measured flag', () => {
  const d = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
  const snaps = [
    { snapshot_date: d(20), sold_count: 100, sale_price: 10 },
    { snapshot_date: d(0), sold_count: 1000, sale_price: 10 },
  ];
  const m = estimateProductMetrics(product, [], 30, 20, snaps, stats, false, null);
  assert.equal(m.estPeriodUnitsSold, 1000);
  assert.equal(m.hasRealDelta, false);
  assert.notEqual(m.estimateBasis, 'measured');
});

test('estimator: a non-finite input gives null units and revenue, not NaN', () => {
  const m = estimateProductMetrics(product, [], 30, 20, [], { ...stats, periodViews: Number.NaN }, false, null);
  assert.equal(m.estPeriodUnitsSold, null);
  assert.equal(m.estRevenue, null);
  assert.equal(m.hasRealDelta, false);
});
