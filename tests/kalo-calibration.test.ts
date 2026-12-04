/**
 * The calibration hook is identity and off by default, only touches modeled unit
 * counts, and never a measured delta. The calibrate script's pure analysis is
 * covered here too.
 */
import test from 'node:test';
import { REALIZED_PRICE_FACTOR_DEFAULT } from '../api/_lib/estimator-rules';
import assert from 'node:assert/strict';
import { estimateProductMetrics } from '../api/top-products';
import {
  KALO_CALIBRATION, applyCalibration, calibrationActive, usableRatio, type KaloCalibration,
} from '../api/_lib/kalo-calibration';
// @ts-ignore plain JS module
import {
  buildReport, confidence, snapshotRate, kalodataWindow, joinSides, loadFromDb, median,
} from '../pipeline/kalo-calibrate.js';
import fs from 'node:fs';

const on = (ratio: number): KaloCalibration => ({ enabled: true, metrics: { modeled_units: { ratio } } });
const off = (ratio: number): KaloCalibration => ({ enabled: false, metrics: { modeled_units: { ratio } } });

test('shipped config is off and every ratio is exactly 1', () => {
  assert.equal(KALO_CALIBRATION.enabled, false);
  for (const m of Object.values(KALO_CALIBRATION.metrics)) assert.equal(m.ratio, 1);
  assert.equal(calibrationActive('modeled_units'), false);
});

test('off or ratio 1: the value comes back untouched, whatever the ratios say', () => {
  assert.equal(applyCalibration('modeled_units', 1234), 1234);
  assert.equal(applyCalibration('modeled_units', 1234, off(3)), 1234);
  assert.equal(applyCalibration('modeled_units', 1234, on(1)), 1234);
});

test('on with a usable ratio: the modeled value is scaled and rounded', () => {
  assert.equal(applyCalibration('modeled_units', 1000, on(2.5)), 2500);
  assert.equal(applyCalibration('modeled_units', 7, on(0.5)), 4);
  assert.equal(calibrationActive('modeled_units', on(2.5)), true);
});

test('unusable ratios and values are ignored rather than applied', () => {
  for (const r of [0, -1, NaN, Infinity, 5000]) assert.equal(applyCalibration('modeled_units', 100, on(r)), 100);
  assert.equal(usableRatio(1.2), true);
  assert.equal(usableRatio('2'), false);
  assert.equal(applyCalibration('modeled_units', NaN, on(2)), NaN);
  assert.equal(applyCalibration('modeled_units', -5, on(2)), -5);
  // a missing metric entry is identity
  assert.equal(applyCalibration('modeled_units', 10, { enabled: true, metrics: {} as any }), 10);
});

const product = { product_id: 'p1', niche_slug: 'beauty', sale_price: 10, sold_count: 500_000, created_at: '2025-01-01T00:00:00Z' };
const stats = { periodViews: 200_000, periodVideoCount: 10, totalViews: 5_000_000, videoCount: 100 };

test('estimator: default call is identical to an explicit identity config', () => {
  const a = estimateProductMetrics(product, [], 30, 20, [], stats, false, null);
  const b = estimateProductMetrics(product, [], 30, 20, [], stats, false, null, off(7));
  const c = estimateProductMetrics(product, [], 30, 20, [], stats, false, null, on(1));
  assert.deepEqual(b, a);
  assert.deepEqual(c, a);
});

test('estimator: an active ratio scales a modeled figure and drops its error band', () => {
  const base = estimateProductMetrics(product, [], 30, 20, [], stats, false, null);
  const m = estimateProductMetrics(product, [], 30, 20, [], stats, false, null, on(2));
  assert.equal(m.estPeriodUnitsSold, (base.estPeriodUnitsSold as number) * 2);
  assert.equal(m.errorBandPct, null);
  assert.equal(m.hasRealDelta, false);
  assert.equal(m.estRevenue, (m.estPeriodUnitsSold as number) * 10 * REALIZED_PRICE_FACTOR_DEFAULT);
});

test('estimator: a measured snapshot delta is never calibrated', () => {
  const ago = (d: number) => new Date(Date.now() - d * 86400000).toISOString().slice(0, 10);
  const snaps = [
    { snapshot_date: ago(30), sold_count: 1000, sale_price: 10 },
    { snapshot_date: ago(0), sold_count: 4000, sale_price: 10 },
  ];
  const base = estimateProductMetrics(product, [], 30, 20, snaps, stats, false, null);
  const m = estimateProductMetrics(product, [], 30, 20, snaps, stats, false, null, on(5));
  assert.equal(base.hasRealDelta, true);
  assert.equal(m.estPeriodUnitsSold, base.estPeriodUnitsSold);
  assert.equal(m.hasRealDelta, true);
});

test('estimator: a calibrated figure is still capped at the lifetime sold count', () => {
  const small = { ...product, sold_count: 300 };
  const m = estimateProductMetrics(small, [], 30, 20, [], stats, false, null, on(100));
  assert.ok((m.estPeriodUnitsSold as number) <= 300);
});

// ---- calibrate script -----------------------------------------------------

test('kalodataWindow: 30 whole days ending the day before the file date', () => {
  assert.deepEqual(kalodataWindow('2026-12-01', 'last_30d'), { days: 30, start: '2026-11-01', end: '2026-11-30' });
  assert.deepEqual(kalodataWindow('2026-12-01', 'last_7d'), { days: 7, start: '2026-11-24', end: '2026-11-30' });
});

test('snapshotRate: newest against the oldest reading within 14 days, at least 2 days apart', () => {
  const r = snapshotRate([
    { date: '2026-11-10', sold_count: 100 }, { date: '2026-11-14', sold_count: 400 }, { date: '2026-11-17', sold_count: 1000 },
  ]);
  assert.equal(r.from, '2026-11-10');
  assert.equal(r.perDay, 900 / 7);
  assert.equal(snapshotRate([{ date: '2026-11-17', sold_count: 1 }]), null);
  assert.equal(snapshotRate([{ date: '2026-11-16', sold_count: 1 }, { date: '2026-11-17', sold_count: 9 }]), null); // 1 day apart
  assert.equal(snapshotRate([{ date: '2026-11-10', sold_count: 50 }, { date: '2026-11-17', sold_count: 9 }]), null); // went backwards
});

test('confidence: small n is never better than low, and a window mismatch caps it', () => {
  assert.equal(confidence(2), 'insufficient');
  assert.equal(confidence(5), 'very low');
  assert.equal(confidence(14), 'moderate');
  assert.equal(confidence(14, { windowMatched: false }), 'very low');
  assert.equal(confidence(40), 'good');
  assert.equal(median([3, 1, 2]), 2);
});

const fixture = JSON.parse(fs.readFileSync(new URL('./fixtures/kalo-calibrate.fixture.json', import.meta.url), 'utf8'));

test('report on the committed fixture: overlap, ratios, and a proposal that is never recommended at this n', () => {
  const rep = buildReport(fixture);
  assert.equal(rep.overlap.products.kalodata, 4);
  assert.equal(rep.overlap.products.inDb, 3);
  assert.equal(rep.overlap.creators.inDb, 2);
  const units = rep.productSummary.find((s: any) => s.metric.startsWith('units_30d vs our measured'));
  assert.equal(units.n, 2);
  assert.equal(units.confidence, 'insufficient');
  const comm = rep.productSummary.find((s: any) => s.metric === 'commission_rate');
  assert.equal(comm.confidence, 'insufficient');
  for (const v of Object.values(rep.proposal)) if (typeof v === 'object') assert.equal((v as any).recommended, false);
  // the one creator with a nonzero modeled GMV, and the zero follower change flag
  assert.equal(rep.creatorRows.find((c: any) => c.handle === 'synthetic_a').gmv.kalodataOverOurs, 100);
  assert.equal(rep.creatorRows.find((c: any) => c.handle === 'synthetic_b').followerChangeSuspect, true);
});

test('a price ratio far from 1 is flagged as an implausible stored price, not averaged away', () => {
  const rep = buildReport(fixture);
  const price = rep.productSummary.find((s: any) => s.metric === 'price');
  assert.match(price.finding, /implausible/);
});

test('joinSides matches products by id and creators by handle, case-insensitively', () => {
  const j = joinSides(
    { date: '2026-12-01', products: [{ product_id: '1', units_sold: 5, revenue: 50, price_min: 10, price_max: 10, commission_rate: 0.1, growth: null, rank: 1 }], creators: [{ handle: 'AbC', revenue: 1, units_sold: 1, followers: 1, follower_change: 0, rank: 1 }] },
    { products: [{ product_id: '1', sale_price: 10, snapshots: [] }], creators: [{ handle: 'abc' }] },
  );
  assert.equal(j.products[0].ours.sale_price, 10);
  assert.equal(j.creators[0].ours.handle, 'abc');
});

test('loadFromDb issues select queries only', async () => {
  const calls: string[] = [];
  const rows: Record<string, any[]> = {
    kalodata_cache: [],
    products: [], product_snapshots: [], creators: [],
  };
  const client: any = {
    from: (t: string) => {
      const q: any = new Proxy({}, {
        get: (_o, prop: string) => {
          if (prop === 'then') return (ok: any) => Promise.resolve({ data: rows[t], error: null }).then(ok);
          calls.push(`${t}.${prop}`);
          return () => q;
        },
      });
      return q;
    },
  };
  const out = await loadFromDb(client);
  assert.equal(out.kalo.products.length, 0);
  assert.ok(calls.length > 0);
  for (const c of calls) assert.doesNotMatch(c, /\.(insert|update|upsert|delete|rpc)$/);
  assert.ok(calls.some((c) => c.endsWith('.select')));
});
