import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fitCalibration, lookupRate, priceTier, isHoldout, calibratedUnits, renderTableModule,
  type Observation, type CalibrationArtifact,
} from '../api/_lib/revenue-calibration';
import { estimateProductMetrics } from '../api/top-products';

// Deterministic fixture: the "true" rate per cell is known, with a small
// repeatable wobble so the fit is not trivially exact.
const TRUE: Record<string, number> = { 'beauty|under-15': 0.004, 'beauty|15-30': 0.002, 'home|under-15': 0.001 };
const PRICE: Record<string, number> = { 'under-15': 9.99, '15-30': 19.99, '30-60': 44.99 };

function fixture(perCell = 120): Observation[] {
  const out: Observation[] = [];
  for (const [key, rate] of Object.entries(TRUE)) {
    const [niche, tier] = key.split('|');
    for (let i = 0; i < perCell; i++) {
      const views = 20_000 + i * 1500;
      const wobble = 1 + ((i % 5) - 2) * 0.02; // +/-4%, symmetric
      out.push({ productId: `${key}-${i}`, niche, price: PRICE[tier], periodViews: views, units: Math.round(views * rate * wobble) });
    }
  }
  return out;
}
const AT = '2026-12-01T00:00:00.000Z';

test('price tiers', () => {
  assert.equal(priceTier(9.99), 'under-15');
  assert.equal(priceTier(15), '15-30');
  assert.equal(priceTier(59.99), '30-60');
  assert.equal(priceTier(60), '60-plus');
  assert.equal(priceTier(0), null);
  assert.equal(priceTier(null), null);
});

test('split is deterministic and by product', () => {
  assert.equal(isHoldout('abc'), isHoldout('abc'));
  const share = fixture().filter((o) => isHoldout(o.productId)).length / fixture().length;
  assert.ok(share > 0.1 && share < 0.3, `holdout share ${share}`);
});

test('fit recovers the known cell rates', () => {
  const fit = fitCalibration(fixture(), { fittedAt: AT });
  for (const [key, rate] of Object.entries(TRUE)) {
    const got = fit.rates.cell[key];
    assert.ok(got, `cell ${key} fitted`);
    assert.ok(Math.abs(got.rate - rate) / rate < 0.05, `${key}: ${got.rate} vs ${rate}`);
  }
});

test('holdout error is computed on held-out rows only, and is small for a clean fixture', () => {
  const obs = fixture();
  const fit = fitCalibration(obs, { fittedAt: AT });
  assert.equal(fit.trainN + fit.holdoutN, obs.length);
  assert.ok(fit.holdoutScored > 0);
  assert.ok(fit.mape != null && fit.mape < 0.1);
  assert.ok(fit.mdape != null && fit.mdape <= fit.mape + 0.05);
  assert.equal(fit.errorPct, Math.round(fit.mdape! * 100));
  assert.equal(fit.holdoutByLevel.cell, fit.holdoutScored);
});

test('error metric definition: median and mean of |pred-actual|/actual', () => {
  // one cell, constant rate 0.01 on train; holdout rows are crafted to miss by known amounts
  const rows: Observation[] = [];
  for (let i = 0; i < 400; i++) rows.push({ productId: `t${i}`, niche: 'n', price: 10, periodViews: 10_000, units: 100 });
  const hold = rows.filter((o) => isHoldout(o.productId));
  const trainOnly = rows.filter((o) => !isHoldout(o.productId));
  assert.ok(hold.length >= 3);
  // actual 50 vs predicted 100 -> APE 1.0 ; actual 200 -> 0.5 ; actual 100 -> 0
  hold.forEach((o, i) => { o.units = [50, 200, 100][i % 3]; });
  const fit = fitCalibration([...trainOnly, ...hold], { fittedAt: AT });
  assert.equal(fit.rates.global!.rate, 0.01);
  const apes = hold.map((_, i) => [1, 0.5, 0][i % 3]);
  const mean = apes.reduce((a, b) => a + b, 0) / apes.length;
  assert.ok(Math.abs(fit.mape! - mean) < 1e-9);
});

test('sparse cells fall back: cell -> niche -> tier -> global', () => {
  const obs = fixture();
  // a niche with too few rows to fit anything of its own
  for (let i = 0; i < 5; i++) obs.push({ productId: `rare-${i}`, niche: 'rare', price: 9.99, periodViews: 50_000, units: 100 });
  const fit = fitCalibration(obs, { fittedAt: AT });
  assert.equal(lookupRate(fit, 'beauty', 9.99)!.level, 'cell');
  // beauty has no 30-60 cell, but the niche pool is trusted
  assert.equal(lookupRate(fit, 'beauty', 44.99)!.level, 'niche');
  // unseen niche, known tier
  assert.equal(lookupRate(fit, 'rare', 9.99)!.level, 'tier');
  // unseen niche, no price
  assert.equal(lookupRate(fit, 'nope', null)!.level, 'global');
  assert.equal(lookupRate(null, 'beauty', 9.99), null);
});

test('too little data fits nothing and reports no error', () => {
  const fit = fitCalibration(fixture(3), { fittedAt: AT });
  assert.equal(fit.rates.global, null);
  assert.equal(fit.errorPct, null);
  assert.equal(calibratedUnits(fit, { niche: 'beauty', price: 9.99, periodViews: 100_000 }), null);
});

test('rows under the view floor are not fitted', () => {
  const obs = fixture().map((o) => ({ ...o, periodViews: 500 }));
  assert.equal(fitCalibration(obs, { fittedAt: AT }).trainN, 0);
});

test('rendered table module round-trips the unfitted and fitted states', () => {
  assert.match(renderTableModule(null), /FITTED_CALIBRATION: CalibrationArtifact \| null = null;/);
  assert.match(renderTableModule(fitCalibration(fixture(), { fittedAt: AT })), /"errorPct"/);
});

// ---- estimator wiring ----------------------------------------------------

const product = { product_id: 'p1', niche_slug: 'beauty', sale_price: 9.99, sold_count: 500_000, created_at: '2025-01-01T00:00:00Z' };
const stats = { periodViews: 200_000, periodVideoCount: 10, totalViews: 5_000_000, videoCount: 100 };
const table: CalibrationArtifact = {
  ...fitCalibration(fixture(), { fittedAt: AT }),
};

test('estimator: unfitted state keeps the heuristic and shows no band', () => {
  const m = estimateProductMetrics(product, [], 30, 20, [], stats, false, null);
  assert.equal(m.estimateBasis, 'heuristic');
  assert.equal(m.errorBandPct, null);
  assert.equal(m.hasRealDelta, false);
});

test('estimator: a fitted table replaces the hardcoded rate and carries its error', () => {
  const m = estimateProductMetrics(product, [], 30, 20, [], stats, false, table);
  const rate = table.rates.cell['beauty|under-15'].rate;
  assert.equal(m.estPeriodUnitsSold, Math.round(stats.periodViews * rate));
  assert.equal(m.estimateBasis, 'calibrated');
  assert.equal(m.errorBandPct, table.errorPct);
  assert.equal(m.hasRealDelta, false);
  const heuristic = estimateProductMetrics(product, [], 30, 20, [], stats, false, null);
  assert.notEqual(m.estPeriodUnitsSold, heuristic.estPeriodUnitsSold);
});

test('estimator: a binding lifetime cap drops the band', () => {
  const small = { ...product, sold_count: 100 };
  const m = estimateProductMetrics(small, [], 7, 20, [], stats, false, table);
  assert.equal(m.errorBandPct, null);
  assert.ok(m.estPeriodUnitsSold! <= 15);
});

test('estimator: a measured delta ignores the table entirely', () => {
  const d = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
  const snaps = [
    { snapshot_date: d(30), sold_count: 400_000, sale_price: 9.99 },
    { snapshot_date: d(0), sold_count: 450_000, sale_price: 9.99 },
  ];
  const withTable = estimateProductMetrics(product, [], 30, 20, snaps, stats, false, table);
  const without = estimateProductMetrics(product, [], 30, 20, snaps, stats, false, null);
  assert.equal(withTable.estPeriodUnitsSold, 50_000);
  assert.equal(withTable.hasRealDelta, true);
  assert.equal(withTable.estimateBasis, 'measured');
  assert.equal(withTable.errorBandPct, null);
  assert.equal(without.estPeriodUnitsSold, 50_000);
});

test('estimator: no usable rate for the product falls back to the heuristic', () => {
  const lowViews = { ...stats, periodViews: 500 };
  const m = estimateProductMetrics(product, [], 30, 20, [], lowViews, false, table);
  assert.equal(m.estimateBasis, 'heuristic');
  assert.equal(m.errorBandPct, null);
});
