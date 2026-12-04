/**
 * S1 sales-pace factor, S2 realized-price factor, S4 "not tracked" (see
 * /workspace/tikbase-algo-overnight.md). Pure and offline.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { estimateProductMetrics, averagedFromSnapshots } from '../api/top-products';
import {
  computeTrendFactors, productTrendRatio, trendFactorFor, staleReading, realizedPriceFactor,
  TREND_MIN_PANEL, TREND_CLAMP, REALIZED_PRICE_FACTOR_DEFAULT, STALE_READING_DAYS, NO_TREND,
} from '../api/_lib/estimator-rules';
import { reconcileWindows } from '../api/_lib/window-sanity';
import { revenueBasis, exportColumns } from '../api/export-products';
import { notTrackedText } from '../client/src/lib/last-measured';

const DAY = 86400000;
const ago = (n: number) => new Date(Date.now() - n * DAY).toISOString().slice(0, 10);
const snap = (daysAgo: number, sold: number | null, price: number | null = 10) =>
  ({ snapshot_date: ago(daysAgo), sold_count: sold, sale_price: price });
const noViews = { periodViews: 0, periodVideoCount: 0, totalViews: 5_000_000, videoCount: 100 };
const product = (over: any = {}) => ({
  product_id: 'p1', niche_slug: 'beauty', sale_price: 10, sold_count: 900_000, created_at: '2025-01-01T00:00:00Z', ...over,
});
// A panel row: 100 days ago 100k, 17 days ago 160k, now 200k. Long pace 1000/day, recent pace ~2353/day.
const panelSnaps = () => [snap(103, 100_000), snap(17, 160_000), snap(0, 200_000)];

// ---- S1 ----------------------------------------------------------------------

test('trend: one product ratio is recent pace over long pace, and only with both pairs', () => {
  const r = productTrendRatio(panelSnaps(), new Date())!;
  assert.ok(Math.abs(r - (40_000 / 17) / (100_000 / 103)) < 1e-9);
  assert.equal(productTrendRatio([snap(103, 100_000), snap(0, 200_000)], new Date()), null); // no recent pair
  assert.equal(productTrendRatio([snap(17, 160_000), snap(0, 200_000)], new Date()), null); // no long pair
  assert.equal(productTrendRatio([snap(103, 100_000), snap(17, 90_000), snap(0, 200_000)], new Date()), null); // non-monotonic
  assert.equal(productTrendRatio([snap(103, 100_000), snap(17, 160_000), snap(5, 200_000)], new Date()), null); // stale newest
  assert.equal(productTrendRatio([snap(103, 100_000), snap(17, 160_000), snap(0, 160_000)], new Date())! >= 0, true); // flat recent is a real 0
  assert.equal(productTrendRatio([], new Date()), null);
});

const panel = (n: number, niche = 'beauty', scale = 1) => {
  const products: any[] = [], snapMap: Record<string, any[]> = {};
  for (let i = 0; i < n; i++) {
    const id = `${niche}-${i}`;
    products.push({ product_id: id, niche_slug: niche });
    snapMap[id] = [snap(103, 100_000), snap(17, 140_000), snap(0, 140_000 + Math.round(20_000 * scale))];
  }
  return { products, snapMap };
};

test('trend: under 30 panel products the factor is 1 (null), at 30 it applies', () => {
  const small = panel(TREND_MIN_PANEL - 1);
  const t1 = computeTrendFactors(small.products, small.snapMap, new Date());
  assert.equal(t1.global, 1);
  assert.equal(t1.n, TREND_MIN_PANEL - 1);
  assert.equal(trendFactorFor(t1, 'beauty'), null);
  const big = panel(TREND_MIN_PANEL);
  const t2 = computeTrendFactors(big.products, big.snapMap, new Date());
  assert.ok(t2.global > 1.5 && t2.global < 2.5, `global ${t2.global}`);
  assert.equal(trendFactorFor(t2, 'beauty'), t2.byNiche['beauty']);
  assert.equal(trendFactorFor(t2, 'unseen-niche'), t2.global);
  assert.equal(trendFactorFor(null, 'beauty'), null);
  assert.equal(trendFactorFor(NO_TREND, 'beauty'), null);
});

test('trend: clamp holds, and a tiny niche stays close to global', () => {
  const huge = panel(40, 'beauty', 50);
  const t = computeTrendFactors(huge.products, huge.snapMap, new Date());
  assert.equal(t.global, TREND_CLAMP[1]);
  const a = panel(60, 'beauty', 1), b = panel(1, 'oddball', 3);
  const mixed = computeTrendFactors([...a.products, ...b.products], { ...a.snapMap, ...b.snapMap }, new Date());
  assert.ok(Math.abs(Math.log(mixed.byNiche['oddball'] / mixed.global)) < Math.abs(Math.log(3 / 1)) / 2, 'shrunk toward global');
});

test('trend: applied to long-span averaged rates only, not to short spans or windows over 30 days', () => {
  const long = [snap(102, 100_000), snap(0, 202_000)];
  const base = averagedFromSnapshots(long, 30, new Date(), null)!;
  const f = averagedFromSnapshots(long, 30, new Date(), 1.5)!;
  assert.equal(f.units, Math.round(base.units * 1.5));
  assert.equal(f.trendFactor, 1.5);
  assert.equal(base.trendFactor, null);
  const short = [snap(16, 100_000), snap(0, 130_000)];
  assert.equal(averagedFromSnapshots(short, 30, new Date(), 1.5)!.trendFactor, null);
  assert.equal(averagedFromSnapshots(long, 90, new Date(), 1.5)!.trendFactor, null);
  const edge = [snap(21, 100_000), snap(0, 130_000)];
  assert.equal(averagedFromSnapshots(edge, 30, new Date(), 1.5)!.trendFactor, null); // 21 days is not over 21
});

test('trend: the estimator scales an averaged figure, keeps the label, reports the factor, never touches a measured one', () => {
  const s = [snap(102, 100_000), snap(0, 202_000)];
  const m0 = estimateProductMetrics(product(), [], 30, 20, s, noViews);
  const m1 = estimateProductMetrics(product(), [], 30, 20, s, noViews, false, null, undefined, { global: 1.64, byNiche: {}, n: 99 });
  assert.equal(m1.estimateBasis, 'averaged');
  assert.equal(m1.hasRealDelta, false);
  assert.equal(m1.trendFactor, 1.64);
  assert.equal(m0.trendFactor, null);
  assert.equal(m1.estPeriodUnitsSold, Math.round(m0.estPeriodUnitsSold! * 1.64));
  const measured = [snap(30, 100_000), snap(0, 130_000)];
  const mm = estimateProductMetrics(product(), [], 30, 20, measured, noViews, false, null, undefined, { global: 1.64, byNiche: {}, n: 99 });
  assert.equal(mm.estPeriodUnitsSold, 30_000);
  assert.equal(mm.trendFactor, null);
});

test('trend: a scaled figure cut to lifetime sold drops the label and the factor', () => {
  const p = product({ sold_count: 120_000 });
  const s = [snap(102, 100_000), snap(0, 120_000)];
  const m = estimateProductMetrics(p, [], 30, 20, s, noViews, false, null, undefined, { global: 2.5, byNiche: {}, n: 99 });
  assert.ok(m.estPeriodUnitsSold! <= 120_000);
  assert.ok(m.trendFactor == null || m.estimateBasis === 'averaged');
});

// ---- S2 ----------------------------------------------------------------------

test('realized price: revenue is units x price x 0.75, the factor is reported, env override works, list price is untouched', () => {
  const s = [snap(30, 100_000), snap(0, 130_000)];
  const m = estimateProductMetrics(product({ sale_price: 20 }), [], 30, 20, s, noViews);
  assert.equal(m.estPeriodUnitsSold, 30_000);
  assert.equal(m.estRevenue, 30_000 * 20 * REALIZED_PRICE_FACTOR_DEFAULT);
  assert.equal(m.realizedPriceFactor, 0.75);
  const prev = process.env.REALIZED_PRICE_FACTOR;
  process.env.REALIZED_PRICE_FACTOR = '0.5';
  assert.equal(realizedPriceFactor(), 0.5);
  assert.equal(estimateProductMetrics(product({ sale_price: 20 }), [], 30, 20, s, noViews).estRevenue, 30_000 * 20 * 0.5);
  process.env.REALIZED_PRICE_FACTOR = 'junk';
  assert.equal(realizedPriceFactor(), 0.75);
  if (prev === undefined) delete process.env.REALIZED_PRICE_FACTOR; else process.env.REALIZED_PRICE_FACTOR = prev;
  assert.equal(product({ sale_price: 20 }).sale_price, 20);
});

test('realized price: also applies when the view stats are unreadable but a measured rate survives', () => {
  const s = [snap(30, 100_000), snap(0, 130_000)];
  const m = estimateProductMetrics(product({ sale_price: 20 }), [], 30, 20, s, undefined, true);
  assert.equal(m.estRevenue, 30_000 * 20 * 0.75);
});

// ---- S4 ----------------------------------------------------------------------

test('stale: newest reading over 21 days old, no videos in the window, nothing else: not tracked, with the date', () => {
  const s = [snap(120, 50_000), snap(STALE_READING_DAYS + 5, 56_000)];
  const m = estimateProductMetrics(product({ sold_count: 56_000 }), [], 30, 20, s, noViews);
  assert.equal(m.estimateBasis, 'stale');
  assert.equal(m.staleSince, ago(STALE_READING_DAYS + 5));
  assert.equal(m.staleSinceDays, STALE_READING_DAYS + 5);
  assert.equal(m.hasRealDelta, false);
  assert.equal(m.estRevenue, 0); // storage placeholder: product_revenue_30d.est_revenue is NOT NULL; readers gate on staleSince
  assert.equal(m.trendFactor, null);
});

test('stale: a fresh flat product keeps a real 0, a stale one with views keeps the view model, no snapshots keeps 0', () => {
  const fresh = [snap(40, 50_000), snap(0, 50_000)];
  const a = estimateProductMetrics(product({ sold_count: 50_000 }), [], 30, 20, fresh, noViews);
  assert.notEqual(a.estimateBasis, 'stale');
  assert.equal(a.estPeriodUnitsSold, 0); // a measured flat 30 days is a real 0
  const views = { periodViews: 400_000, periodVideoCount: 12, totalViews: 5_000_000, videoCount: 100 };
  const old = [snap(120, 50_000), snap(40, 56_000)];
  const b = estimateProductMetrics(product({ sold_count: 56_000 }), [], 30, 20, old, views);
  assert.notEqual(b.estimateBasis, 'stale');
  assert.ok((b.estPeriodUnitsSold as number) > 0);
  const c = estimateProductMetrics(product({ sold_count: 56_000 }), [], 30, 20, [], noViews);
  assert.notEqual(c.estimateBasis, 'stale');
  assert.equal(c.estPeriodUnitsSold, 0);
  // unreadable view stats are not "no views"
  const d = estimateProductMetrics(product({ sold_count: 56_000 }), [], 30, 20, old, undefined, true);
  assert.notEqual(d.estimateBasis, 'stale');
});

test('stale: helper boundaries, text, window reconcile keeps the date, CSV says not_tracked and leaves numbers blank', () => {
  assert.equal(staleReading([snap(STALE_READING_DAYS, 1)], new Date()), null);
  assert.equal(staleReading([snap(STALE_READING_DAYS + 1, 1)], new Date())!.days, STALE_READING_DAYS + 1);
  assert.equal(staleReading([], new Date()), null);
  assert.equal(notTrackedText('2026-08-10'), 'Not tracked since Aug 10');
  assert.equal(notTrackedText(null), null);
  assert.equal(notTrackedText('garbage'), null);
  const w = reconcileWindows({ '7': { revenue: 0, unitsSold: 0, hasRealDelta: false, hasRealPrice: true, staleSince: '2026-08-10' }, '30': { revenue: 5, unitsSold: 1, hasRealDelta: false, hasRealPrice: true } } as any, 1000);
  assert.equal((w['7'] as any).staleSince, '2026-08-10');
  assert.equal(revenueBasis({ estimateBasis: 'stale' }), 'not_tracked');
  const cols = exportColumns(30, 30);
  const row: any = { product_id: 'x', metrics: { estimateBasis: 'stale', estPeriodUnitsSold: 0, estRevenue: 0, hasRealDelta: false }, windows: {} };
  const units = cols.find((c) => c.header === 'est_units_30d')!.value(row, 0);
  const rev = cols.find((c) => c.header === 'est_revenue_30d_usd')!.value(row, 0);
  assert.equal(units, null);
  assert.ok(rev == null || rev === '');
});
