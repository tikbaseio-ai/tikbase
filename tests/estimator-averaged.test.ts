/**
 * Estimator fixes from the TikBase vs Kalodata baseline audit:
 *   1. a measured run rate from the latest snapshot pair, labelled "averaged over N days"
 *   2. a shorter-window delta scaled up BEFORE the "no videos in window means 0 units" rule
 *   3. a first-snapshot baseline is exempt from the 50%-of-lifetime guard
 *   4. price hygiene: lower of two prices 3x apart, absurd prices treated as missing
 */
import test from 'node:test';
import { REALIZED_PRICE_FACTOR_DEFAULT } from '../api/_lib/estimator-rules';
import assert from 'node:assert/strict';
import {
  estimateProductMetrics, calculateSnapshotDelta, snapshotDeltaDetail, averagedFromSnapshots,
} from '../api/top-products';
import { latestPairRate, resolvePrice, snapshotIsFresh, ABSURD_PRICE_USD } from '../api/_lib/estimator-rules';
import { reconcileWindows } from '../api/_lib/window-sanity';
import { revenueBasis } from '../api/export-products';
import { averagedLabel } from '../client/src/lib/source-label';
import { KALO_CALIBRATION, type KaloCalibration } from '../api/_lib/kalo-calibration';

const DAY = 86400000;
const ago = (n: number) => new Date(Date.now() - n * DAY).toISOString().slice(0, 10);
const snap = (daysAgo: number, sold: number | null, price: number | null = 10) =>
  ({ snapshot_date: ago(daysAgo), sold_count: sold, sale_price: price });
const noViews = { periodViews: 0, periodVideoCount: 0, totalViews: 5_000_000, videoCount: 100 };
const someViews = { periodViews: 200_000, periodVideoCount: 10, totalViews: 5_000_000, videoCount: 100 };
const product = (over: any = {}) => ({
  product_id: 'p1', niche_slug: 'beauty', sale_price: 10, sold_count: 100_000, created_at: '2025-01-01T00:00:00Z', ...over,
});

// ---- 1. latest pair run rate ------------------------------------------------

test('rate: a 102 day pair becomes a per-day rate scaled to the window, labelled with its span', () => {
  const r = latestPairRate([snap(102, 100_000), snap(0, 202_000)], 30, new Date());
  assert.ok(r);
  assert.equal(r!.overDays, 102);
  assert.equal(r!.units, Math.round((102_000 / 102) * 30)); // 30,000
  assert.equal(latestPairRate([snap(102, 100_000), snap(0, 202_000)], 7, new Date())!.units, 7000);
});

test('rate: no pair, one snapshot, or unsorted input all behave', () => {
  assert.equal(latestPairRate([], 30, new Date()), null);
  assert.equal(latestPairRate([snap(0, 500)], 30, new Date()), null);
  const r = latestPairRate([snap(0, 2000), snap(10, 1000)], 30, new Date());
  assert.equal(r!.units, 3000);
  assert.equal(r!.overDays, 10);
});

test('rate: a stale newest snapshot says nothing about now', () => {
  assert.equal(latestPairRate([snap(120, 1000), snap(100, 2000)], 30, new Date()), null);
  assert.equal(snapshotIsFresh([snap(4, 1)], new Date()), false);
  assert.equal(snapshotIsFresh([snap(3, 1)], new Date()), true);
  assert.equal(snapshotIsFresh([], new Date()), false);
});

test('rate: a zero or missing baseline is a missing reading, not "sold nothing"', () => {
  assert.equal(latestPairRate([snap(20, 0), snap(0, 5000)], 30, new Date()), null);
  assert.equal(latestPairRate([snap(20, null), snap(0, 5000)], 30, new Date()), null);
});

test('rate: a baseline under 2 days back is skipped in favour of an earlier one', () => {
  const r = latestPairRate([snap(30, 1000), snap(1, 3900), snap(0, 4000)], 30, new Date());
  assert.equal(r!.overDays, 30);
  assert.equal(r!.units, 3000);
  // and with nothing earlier there is no figure rather than a noisy 1 day rate
  assert.equal(latestPairRate([snap(1, 3900), snap(0, 4000)], 30, new Date()), null);
});

test('rate: spans over 120 days, flat or backwards counters give no figure', () => {
  assert.equal(latestPairRate([snap(130, 1000), snap(0, 5000)], 30, new Date()), null);
  assert.equal(latestPairRate([snap(20, 5000), snap(0, 5000)], 30, new Date()), null);
  assert.equal(latestPairRate([snap(20, 6000), snap(0, 5000)], 30, new Date()), null);
});

test('estimator: no in-rule delta and no window videos now gives an averaged figure, not 0', () => {
  // 102 day pair: the 30d rule wants 20 to 45 days, so nothing is "measured"
  const snaps = [snap(102, 50_000), snap(0, 100_000)];
  assert.equal(calculateSnapshotDelta(snaps, 30), null);
  const m = estimateProductMetrics(product(), [], 30, 20, snaps, noViews, false, null);
  assert.equal(m.estimateBasis, 'averaged');
  assert.equal(m.averagedOverDays, 102);
  assert.equal(m.hasRealDelta, false, 'an averaged rate is never badged as a measured window');
  assert.equal(m.errorBandPct, null);
  assert.equal(m.estPeriodUnitsSold, Math.round((50_000 / 102) * 30));
  assert.equal(m.estRevenue, m.estPeriodUnitsSold! * 10 * REALIZED_PRICE_FACTOR_DEFAULT);
});

test('estimator: the averaged figure beats the view model, and models are untouched without snapshots', () => {
  const snaps = [snap(102, 50_000), snap(0, 100_000)];
  const avg = estimateProductMetrics(product(), [], 30, 20, snaps, someViews, false, null);
  assert.equal(avg.estimateBasis, 'averaged');
  const modeled = estimateProductMetrics(product(), [], 30, 20, [], someViews, false, null);
  assert.equal(modeled.estimateBasis, 'heuristic');
  assert.equal(modeled.averagedOverDays, null);
  // a measured in-rule delta still wins and is still "measured"
  const real = estimateProductMetrics(product(), [], 30, 20, [snap(30, 90_000), snap(0, 100_000)], someViews, false, null);
  assert.equal(real.estimateBasis, 'measured');
  assert.equal(real.hasRealDelta, true);
  assert.equal(real.averagedOverDays, null);
});

test('estimator: a stale pair is not presented as current; with no views it stays 0', () => {
  const snaps = [snap(150, 50_000), snap(130, 60_000)];
  const m = estimateProductMetrics(product(), [], 30, 20, snaps, noViews, false, null);
  assert.equal(m.estPeriodUnitsSold, 0);
  assert.notEqual(m.estimateBasis, 'averaged');
  assert.equal(m.averagedOverDays, null);
});

test('estimator: an averaged figure over lifetime is cut and stops claiming to be averaged', () => {
  const snaps = [snap(3, 100), snap(0, 99_000)]; // absurd jump, rate x 30 far above lifetime
  const m = estimateProductMetrics(product({ sold_count: 99_000 }), [], 30, 20, snaps, noViews, false, null);
  assert.equal(m.estPeriodUnitsSold, 99_000);
  assert.notEqual(m.estimateBasis, 'averaged');
  assert.equal(m.averagedOverDays, null);
});

test('estimator: an averaged figure is not touched by the modeled-units calibration', () => {
  const on: KaloCalibration = { enabled: true, metrics: { modeled_units: { ratio: 2 } } };
  const snaps = [snap(102, 50_000), snap(0, 100_000)];
  const a = estimateProductMetrics(product(), [], 30, 20, snaps, noViews, false, null, KALO_CALIBRATION);
  const b = estimateProductMetrics(product(), [], 30, 20, snaps, noViews, false, null, on);
  assert.deepEqual(b, a);
});

test('estimator: an averaged figure survives unknown view stats (it never used them)', () => {
  const snaps = [snap(102, 50_000), snap(0, 100_000)];
  const m = estimateProductMetrics(product(), [], 30, 20, snaps, undefined, true, null);
  assert.equal(m.estimateBasis, 'averaged');
  assert.ok(m.estPeriodUnitsSold! > 0);
  assert.equal(m.periodViews, null);
});

// ---- 2. shorter window before the zero rule --------------------------------

test('estimator: a 14 day delta is scaled to 30 days instead of "no videos means 0"', () => {
  // 19 day pair: valid for 14d (9.3 to 21 days) but not 30d (needs 20+)
  const snaps = [snap(19, 40_000), snap(0, 60_000)];
  assert.equal(calculateSnapshotDelta(snaps, 30), null);
  assert.notEqual(calculateSnapshotDelta(snaps, 14), null);
  const m = estimateProductMetrics(product({ sold_count: 60_000 }), [], 30, 20, snaps, noViews, false, null);
  assert.ok(m.estPeriodUnitsSold! > 0, 'used to serve 0 here');
  assert.equal(m.estimateBasis, 'averaged');
  assert.equal(m.averagedOverDays, 19);
  assert.equal(m.estPeriodUnitsSold, Math.round(calculateSnapshotDelta(snaps, 14)! * (30 / 14)));
});

test('estimator: the scaled shorter window needs a fresh newest snapshot', () => {
  const snaps = [snap(40, 40_000), snap(21, 60_000)];
  assert.equal(averagedFromSnapshots(snaps, 90, new Date()), null);
});

// ---- 3. first snapshot exempt from the 50% guard ---------------------------

test('delta: a first-snapshot baseline over 7 days back may exceed half of lifetime in a 14 day window', () => {
  const snaps = [snap(19, 9_868), snap(0, 24_296)];
  const d = snapshotDeltaDetail(snaps, 14);
  assert.ok(d, 'a riser we only started tracking is real, not a glitch');
  assert.equal(d!.units, Math.round(14_428 * (14 / 19)));
  assert.equal(d!.spanDays, 19);
});

test('delta: the guard still applies to a later baseline, a short span, and a zero first reading', () => {
  // not the first snapshot
  assert.equal(calculateSnapshotDelta([snap(60, 5_000), snap(19, 9_868), snap(0, 24_296)], 14), null);
  // first snapshot but only 6 days back
  assert.equal(calculateSnapshotDelta([snap(6, 9_868), snap(0, 24_296)], 7), null);
  // a zero first reading is still a missing reading
  assert.equal(calculateSnapshotDelta([snap(19, 0), snap(0, 24_296)], 14), null);
  // small lifetimes were never guarded
  assert.notEqual(calculateSnapshotDelta([snap(15, 100), snap(0, 900)], 14), null);
});

// ---- 4. price hygiene --------------------------------------------------------

test('price: stored and snapshot prices more than 3x apart use the lower one', () => {
  assert.deepEqual(resolvePrice(308.1, 89.91), { price: 89.91, flag: 'lower_of_two' });
  assert.deepEqual(resolvePrice(10, 45), { price: 10, flag: 'lower_of_two' });
  // within 3x: the stored price, as before
  assert.deepEqual(resolvePrice(38.94, 20), { price: 38.94, flag: null });
  assert.deepEqual(resolvePrice(10, 10), { price: 10, flag: null });
});

test('price: an absurd price is missing, and the other price is used when it is sane', () => {
  assert.equal(ABSURD_PRICE_USD, 2000);
  assert.deepEqual(resolvePrice(9878.7, 9878.7), { price: null, flag: 'absurd_dropped' });
  assert.deepEqual(resolvePrice(9878.7, 17.42), { price: 17.42, flag: 'absurd_dropped' });
  assert.deepEqual(resolvePrice(17.42, 9878.7), { price: 17.42, flag: 'absurd_dropped' });
  // a pricey but real product is not absurd
  assert.deepEqual(resolvePrice(583.7, 583.7), { price: 583.7, flag: null });
});

test('price: missing and junk values fall through in the existing order', () => {
  assert.deepEqual(resolvePrice(null, 12), { price: 12, flag: null });
  assert.deepEqual(resolvePrice(0, 12), { price: 12, flag: null });
  assert.deepEqual(resolvePrice(12, null), { price: 12, flag: null });
  assert.deepEqual(resolvePrice(undefined, undefined), { price: null, flag: null });
  assert.deepEqual(resolvePrice('abc', -5), { price: null, flag: null });
  assert.deepEqual(resolvePrice(Number.NaN, Infinity), { price: null, flag: null });
});

test('estimator: product 1732293553906094315 (9,878.70 in both tables) prices at the category median, honestly', () => {
  const snaps = [snap(102, 289_281, 9878.7), snap(0, 700_457, 9878.7)];
  const m = estimateProductMetrics(
    product({ product_id: '1732293553906094315', sale_price: 9878.7, sold_count: 700_457 }),
    [], 30, 17, snaps, noViews, false, null,
  );
  assert.equal(m.hasRealPrice, false);
  assert.equal(m.priceFlag, 'absurd_dropped');
  assert.equal(m.estRevenue, m.estPeriodUnitsSold! * 17 * REALIZED_PRICE_FACTOR_DEFAULT);
  assert.ok(m.estRevenue! < 10_000_000, 'not units x $9,878');
});

test('estimator: a stored price 3x above the snapshot price uses the snapshot price', () => {
  const m = estimateProductMetrics(
    product({ sale_price: 90 }), [], 30, 20, [snap(30, 90_000, 20), snap(0, 100_000, 20)], someViews, false, null,
  );
  assert.equal(m.priceFlag, 'lower_of_two');
  assert.equal(m.hasRealPrice, true);
  assert.equal(m.estRevenue, m.estPeriodUnitsSold! * 20 * REALIZED_PRICE_FACTOR_DEFAULT);
});

// ---- labels stay honest -----------------------------------------------------

test('labels: an adjusted window stops saying "averaged"; export and tooltip say how many days', () => {
  const base = { revenue: 3000, unitsSold: 300, hasRealDelta: false, hasRealPrice: true, errorBandPct: null };
  const out = reconcileWindows(
    { '7': { ...base, unitsSold: 900, revenue: 9000, averagedOverDays: 20 }, '30': { ...base, averagedOverDays: 102 } },
    10_000,
  );
  assert.equal(out['30']!.averagedOverDays, null);
  assert.equal(out['30']!.adjusted, true);
  assert.equal(out['7']!.averagedOverDays, 20);
  assert.equal(revenueBasis({ hasRealDelta: true }), 'measured');
  assert.equal(revenueBasis({ hasRealDelta: false, estimateBasis: 'averaged', averagedOverDays: 102 }), 'averaged_over_102d');
  assert.equal(revenueBasis({ hasRealDelta: false, estimateBasis: 'heuristic' }), 'estimated');
  assert.equal(revenueBasis({ hasRealDelta: false, estimateBasis: 'averaged', averagedOverDays: null }), 'estimated');
  assert.equal(revenueBasis(null), 'estimated');
  assert.equal(averagedLabel(102), 'Averaged over 102 days');
  assert.equal(averagedLabel(1), 'Averaged over 1 day');
});
