import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fitCalibration, lookupRatio, applyUnitCalibration, basisBandOf, priceBandOf, loadUnitCalibration,
  resetCalibrationCache, EMPTY_CALIBRATION, MAX_AGE_DAYS, RATIO_MAX, RATIO_MIN, type Obs, type CalRow,
} from '../api/_lib/estimator-calibration';
import { resolveRealizedPrice } from '../api/_lib/estimator-rules';
import { estimateProductMetrics } from '../api/top-products';

const DAY = 86400000;
const ago = (n: number) => new Date(Date.now() - n * DAY).toISOString().slice(0, 10);
const today = ago(0);
const obs = (n: number, ratio: number, over: Partial<Obs> = {}): Obs[] =>
  Array.from({ length: n }, (_, i) => ({
    windowDays: 30, basisBand: 'avg_long' as const, category: 'beauty', price: 20,
    rawUnits: 10_000 + i * 100, refUnits: Math.round((10_000 + i * 100) * ratio), ...over,
  }));

test('bands: averaged splits at 45 days, heuristic is modeled, measured and calibrated are not calibrated', () => {
  assert.equal(basisBandOf('averaged', 16), 'avg_short');
  assert.equal(basisBandOf('averaged', 45), 'avg_short');
  assert.equal(basisBandOf('averaged', 102), 'avg_long');
  assert.equal(basisBandOf('heuristic', null), 'modeled');
  assert.equal(basisBandOf('measured', null), null);
  assert.equal(basisBandOf('calibrated', null), null);
  assert.equal(priceBandOf(9), 'lt15');
  assert.equal(priceBandOf(20), '15-40');
  assert.equal(priceBandOf(60), '40-100');
  assert.equal(priceBandOf(500), 'gt100');
  assert.equal(priceBandOf(0), null);
});

test('fit: shrinks toward 1, needs enough observations, clamps', () => {
  assert.deepEqual(fitCalibration(obs(5, 2), today), []);
  const rows = fitCalibration(obs(20, 2), today);
  const basis = rows.find((r) => r.category == null && r.priceBand == null)!;
  assert.ok(basis.ratio > 1.7 && basis.ratio < 2, `shrunk below 2, got ${basis.ratio}`);
  assert.equal(basis.n, 20);
  const big = fitCalibration(obs(40, 50), today).find((r) => r.category == null && r.priceBand == null)!;
  assert.equal(big.ratio, RATIO_MAX);
  const small = fitCalibration(obs(40, 0.01), today).find((r) => r.category == null && r.priceBand == null)!;
  assert.equal(small.ratio, RATIO_MIN);
});

test('fit: cell, category, price and basis levels are all produced when populated', () => {
  const rows = fitCalibration(obs(20, 1.5), today);
  const levels = rows.map((r) => `${r.category ? 'c' : ''}${r.priceBand ? 'p' : ''}`).sort();
  assert.deepEqual(levels, ['', 'c', 'cp', 'p']);
});

test('fit ignores zero or missing figures', () => {
  const o = [...obs(10, 2), { ...obs(1, 2)[0], rawUnits: 0 }, { ...obs(1, 2)[0], refUnits: 0 }];
  assert.equal(fitCalibration(o, today)[0].n, 10);
});

const cal = (rows: Partial<CalRow>[]) => ({
  rows: rows.map((r) => ({ windowDays: 30, basisBand: 'avg_long', category: null, priceBand: null, ratio: 2, n: 20, minRaw: 5000, fitDate: today, ...r })) as CalRow[],
});
const q = (over: any = {}) => ({ windowDays: 30, basis: 'averaged', overDays: 102, category: 'beauty', price: 20, rawUnits: 10_000, now: new Date(), ...over });

test('lookup: most specific bucket wins, falls back, and identity when nothing applies', () => {
  const c = cal([{ ratio: 2 }, { priceBand: '15-40', ratio: 1.5 }, { category: 'beauty', ratio: 1.8 }, { category: 'beauty', priceBand: '15-40', ratio: 1.2 }]);
  assert.equal(lookupRatio(c, q())!.level, 'cell');
  assert.equal(lookupRatio(c, q())!.ratio, 1.2);
  assert.equal(lookupRatio(c, q({ price: 80 }))!.level, 'category');
  assert.equal(lookupRatio(c, q({ category: 'pets' }))!.level, 'price');
  assert.equal(lookupRatio(c, q({ category: 'pets', price: 80 }))!.level, 'basis');
  assert.equal(lookupRatio(c, q({ basis: 'measured' })), null);
  assert.equal(lookupRatio(c, q({ windowDays: 14 })), null);
  assert.equal(lookupRatio(c, q({ overDays: 16 })), null);
  assert.equal(lookupRatio(EMPTY_CALIBRATION, q()), null);
  assert.equal(lookupRatio(null, q()), null);
});

test('lookup: never raises a zero, never extrapolates below the sample, expires', () => {
  const c = cal([{ ratio: 2 }]);
  assert.equal(lookupRatio(c, q({ rawUnits: 0 })), null);
  assert.equal(lookupRatio(c, q({ rawUnits: 4999 })), null);
  assert.ok(lookupRatio(c, q({ rawUnits: 5000 })));
  const old = cal([{ fitDate: ago(MAX_AGE_DAYS + 1) }]);
  assert.equal(lookupRatio(old, q()), null);
  assert.ok(lookupRatio(cal([{ fitDate: ago(MAX_AGE_DAYS - 1) }]), q()));
});

test('apply: scales and rounds; ratio 1 is identity', () => {
  assert.deepEqual(applyUnitCalibration(cal([{ ratio: 1.5 }]), q({ rawUnits: 10_001 })), { units: 15002, ratio: 1.5, level: 'basis' });
  assert.equal(applyUnitCalibration(cal([{ ratio: 1 }]), q()), null);
});

test('loader: a failing or missing table is identity; rows map; result is cached', async () => {
  resetCalibrationCache();
  const bad = { from: () => ({ select: async () => ({ data: null, error: { message: 'no table' } }) }) };
  assert.deepEqual(await loadUnitCalibration(bad), EMPTY_CALIBRATION);
  resetCalibrationCache();
  const throws = { from: () => { throw new Error('boom'); } };
  assert.deepEqual(await loadUnitCalibration(throws), EMPTY_CALIBRATION);
  resetCalibrationCache();
  let calls = 0;
  const ok = { from: () => ({ select: async () => { calls++; return { data: [{ window_days: 30, basis_band: 'avg_long', category: null, price_band: null, ratio: '1.9', n: 12, min_raw: '4000', fit_date: today }], error: null }; } }) };
  const got = await loadUnitCalibration(ok);
  assert.equal(got.rows[0].ratio, 1.9);
  await loadUnitCalibration(ok);
  assert.equal(calls, 1);
  resetCalibrationCache();
});

// ---- realized price ----------------------------------------------------------

const snap = (daysAgo: number, sold: number | null, price: number | null) => ({ snapshot_date: ago(daysAgo), sold_count: sold, sale_price: price });

test('price: lowest of the recent snapshot prices, listed price untouched elsewhere', () => {
  const now = new Date();
  // 1732052189676081387 shape: $31 in August, $87.10 now, Kalodata realized $30.75
  const r = resolveRealizedPrice(31, [snap(102, 1, 31), snap(0, 2, 87.1)], now);
  assert.equal(r.price, 31);
  const r2 = resolveRealizedPrice(87.1, [snap(100, 1, 40), snap(60, 2, 45), snap(0, 3, 87.1)], now);
  assert.equal(r2.price, 40);
  assert.equal(r2.flag, 'realized_low');
});

test('price: absurd values never count, old snapshots do not count, a tiny gap is not flagged', () => {
  const now = new Date();
  assert.equal(resolveRealizedPrice(9878.7, [snap(100, 1, 23), snap(0, 2, 9878.7)], now).price, 23);
  assert.equal(resolveRealizedPrice(50, [snap(300, 1, 5), snap(0, 2, 50)], now).price, 50);
  const r = resolveRealizedPrice(50, [snap(10, 1, 49), snap(0, 2, 50)], now);
  assert.equal(r.price, 50);
  assert.equal(r.flag, null);
  assert.equal(resolveRealizedPrice(null, [], now).price, null);
  assert.equal(resolveRealizedPrice(null, [snap(2, 1, 12)], now).price, 12);
});

// ---- estimator integration -----------------------------------------------------

const product = { product_id: 'p', niche_slug: 'beauty', sale_price: 20, sold_count: 500_000, created_at: '2025-01-01T00:00:00Z' };
const views = { periodViews: 0, periodVideoCount: 0, totalViews: 5_000_000, videoCount: 10 };

test('estimator: no calibration passed means unchanged output and a null ratio', () => {
  const s = [snap(102, 100_000, 20), snap(0, 202_000, 20)];
  const m = estimateProductMetrics(product, [], 30, 20, s, views);
  assert.equal(m.estPeriodUnitsSold, 30_000);
  assert.equal(m.calibrationRatio, null);
  assert.equal(m.estimateBasis, 'averaged');
});

test('estimator: an averaged long-span figure is scaled and carries its ratio; measured is not', () => {
  const s = [snap(102, 100_000, 20), snap(0, 202_000, 20)];
  const m = estimateProductMetrics(product, [], 30, 20, s, views, false, null, undefined, cal([{ ratio: 1.6, minRaw: 1000 }]));
  assert.equal(m.estPeriodUnitsSold, 48_000);
  assert.equal(m.calibrationRatio, 1.6);
  assert.equal(m.estimateBasis, 'averaged');
  assert.equal(m.hasRealDelta, false);
  const measured = [snap(30, 100_000, 20), snap(0, 130_000, 20)];
  const mm = estimateProductMetrics(product, [], 30, 20, measured, views, false, null, undefined, cal([{ ratio: 1.6, minRaw: 1000 }]));
  assert.equal(mm.estPeriodUnitsSold, 30_000);
  assert.equal(mm.calibrationRatio, null);
  assert.equal(mm.hasRealDelta, true);
});

test('estimator: a product with no estimate stays at zero, and a calibrated figure is cut to lifetime', () => {
  const zero = estimateProductMetrics(product, [], 30, 20, [], views, false, null, undefined, cal([{ ratio: 3, minRaw: 1 }]));
  assert.equal(zero.estPeriodUnitsSold, 0);
  const small = { ...product, sold_count: 12_000 };
  const s = [snap(102, 1_000, 20), snap(0, 12_000, 20)];
  const m = estimateProductMetrics(small, [], 30, 20, s, views, false, null, undefined, cal([{ ratio: 4, minRaw: 1 }]));
  assert.equal(m.estPeriodUnitsSold, 12_000);
  assert.equal(m.calibrationRatio, null);
  assert.equal(m.estimateBasis, 'heuristic');
});
