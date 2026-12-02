/**
 * Kalodata-first precedence. Gap mode (default) is exactly the old gap-fill;
 * primary mode puts Kalodata first for covered products and creators, with ours
 * beside it. In neither mode is anything averaged, overwritten or invented.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { fillProduct, fillCreator, annotateCreators, type KalodataRow } from '../api/_lib/kalodata-gap-fill';
import { blendProduct, blendCreator, annotateCreatorsBlend } from '../api/_lib/kalodata-primary';
import { kalodataPrimary, kalodataEnabled } from '../api/_lib/kalodata-store';
import { kalodataNote, showsOurs, type KalodataFigure } from '../client/src/lib/source-label';

const URL_P = 'https://www.kalodata.com/product/detail?id=1729472017600516508&region=US';
const URL_C = 'https://www.kalodata.com/creator/detail?id=7275090345011414059&region=US';

const productRow = (over: Partial<KalodataRow> = {}): KalodataRow => ({
  entity_type: 'product', source_date: '2026-12-01', window_key: 'last_30d', window_text: 'Last 30 Days (11/01 ~ 11/30)',
  rank: 1, kalodata_url: URL_P, product_id: '1729472017600516508', handle: null,
  revenue: 11070000, revenue_text: '$11.07m', units_sold: 49510, units_text: '49.51k',
  growth: 0.78, growth_capped: false, growth_text: '78%',
  commission_rate: 0.2, commission_text: '20%', followers: null, followers_text: null, ...over,
});
const creatorRow = (over: Partial<KalodataRow> = {}): KalodataRow => ({
  entity_type: 'creator', source_date: '2026-12-01', window_key: 'last_30d', window_text: null,
  rank: 1, kalodata_url: URL_C, product_id: null, handle: 'dealswithty',
  revenue: 5070000, revenue_text: '$5.07m', units_sold: 30740, units_text: '30.74k', growth: null, growth_capped: false, growth_text: null,
  commission_rate: null, commission_text: null, followers: 169600, followers_text: '169.6k', ...over,
});

// ---- products -------------------------------------------------------------

test('gap mode is exactly fillProduct: same keys, same values', () => {
  const cases = [
    [{ commission_rate: null, growth: null }, productRow()],
    [{ commission_rate: 0.08, growth: 0.4 }, productRow()],
    [{ growth: 0 }, productRow()],
    [{}, productRow({ commission_rate: null, commission_text: null, growth: null })],
  ] as const;
  for (const [m, row] of cases) assert.deepEqual(blendProduct({ ...m, revenue: 5, units: 5 }, row, 'gap'), fillProduct(m, row));
});

test('gap mode never leads with Kalodata where we have a figure', () => {
  const f = blendProduct({ commission_rate: 0.08, growth: 0.4, revenue: 1000 }, productRow(), 'gap');
  assert.deepEqual(f, {});
});

test('primary mode: Kalodata is the headline for every covered product field, labelled and linked', () => {
  const f = blendProduct({}, productRow(), 'primary');
  for (const k of ['commission_rate', 'growth', 'revenue', 'units'] as const) {
    assert.equal(f[k]?.primary, true, k);
    assert.equal(f[k]?.source, 'kalodata', k);
    assert.equal(f[k]?.url, URL_P, k);
    assert.equal(f[k]?.asOf, '2026-12-01', k);
    assert.equal(f[k]?.window, 'last_30d', k);
    assert.equal((f[k] as any).ours, undefined, `${k} has no ours when we have none`);
  }
  assert.equal(f.revenue?.value, 11070000);
  assert.equal(f.units?.value, 49510);
  assert.equal(f.growth?.value, 0.78);
  assert.equal(f.commission_rate?.value, 0.2);
});

test('primary mode: our figure rides along as secondary, unchanged, never averaged', () => {
  const f = blendProduct(
    { commission_rate: 0.08, growth: 0.4, revenue: 123456, units: 999, kinds: { growth: 'measured', revenue: 'modeled', units: 'modeled', commission_rate: 'measured' } },
    productRow(), 'primary',
  );
  // headline is Kalodata's exact value, not a mix
  assert.equal(f.revenue?.value, 11070000);
  assert.equal(f.growth?.value, 0.78);
  assert.deepEqual((f.revenue as any).ours, { value: 123456, kind: 'modeled' });
  assert.deepEqual((f.growth as any).ours, { value: 0.4, kind: 'measured' });
  assert.deepEqual((f.commission_rate as any).ours, { value: 0.08, kind: 'measured' });
  assert.deepEqual((f.units as any).ours, { value: 999, kind: 'modeled' });
});

test('primary mode: a measured growth of exactly 0 still shows as ours; a 0 revenue or commission does not', () => {
  const f = blendProduct({ growth: 0, revenue: 0, commission_rate: 0 }, productRow(), 'primary');
  assert.deepEqual((f.growth as any).ours, { value: 0, kind: 'measured' });
  assert.equal((f.revenue as any).ours, undefined);
  assert.equal((f.commission_rate as any).ours, undefined);
});

test('primary mode: a field Kalodata has no value for is not primary, ours stays the headline', () => {
  const f = blendProduct({ growth: 0.4 }, productRow({ commission_rate: null, commission_text: null, growth: null, units_sold: null, revenue: null }), 'primary');
  assert.deepEqual(f, {});
});

test('primary mode: a capped growth stays marked as a floor', () => {
  const f = blendProduct({}, productRow({ growth: 9.999, growth_capped: true, growth_text: '>999.9%' }), 'primary');
  assert.equal(f.growth?.capped, true);
  assert.equal(f.growth?.text, '>999.9%');
});

test('primary mode: revenue, units and growth need a like-for-like 30 day window; commission does not', () => {
  const f = blendProduct({}, productRow({ window_key: 'last_7d' }), 'primary');
  assert.equal(f.revenue, undefined);
  assert.equal(f.units, undefined);
  assert.equal(f.growth, undefined);
  assert.equal(f.commission_rate?.value, 0.2);
});

test('both modes: no row, or a creator row on a product, gives nothing', () => {
  for (const mode of ['gap', 'primary'] as const) {
    assert.deepEqual(blendProduct({}, null, mode), {});
    assert.deepEqual(blendProduct({}, undefined, mode), {});
    assert.deepEqual(blendProduct({}, creatorRow(), mode), {});
  }
});

test('primary mode does not touch its inputs', () => {
  const m = { growth: 0.4, revenue: 10, kinds: { growth: 'measured' as const } };
  const snapshot = JSON.stringify(m);
  const row = productRow();
  const rowSnapshot = JSON.stringify(row);
  blendProduct(m, row, 'primary');
  assert.equal(JSON.stringify(m), snapshot);
  assert.equal(JSON.stringify(row), rowSnapshot);
});

// ---- creators -------------------------------------------------------------

test('gap mode is exactly fillCreator', () => {
  for (const m of [{ followers: null, gmv: null }, { followers: 5, gmv: 100 }, { followers: null, gmv: 0 }]) {
    assert.deepEqual(blendCreator(m, creatorRow(), 'gap'), fillCreator(m, creatorRow()));
  }
});

test('primary mode: Kalodata leads on followers and GMV, ours beside it', () => {
  const f = blendCreator({ followers: null, gmv: 11778, kinds: { gmv: 'modeled' } }, creatorRow(), 'primary');
  assert.equal(f.gmv?.value, 5070000);
  assert.equal(f.gmv?.primary, true);
  assert.deepEqual((f.gmv as any).ours, { value: 11778, kind: 'modeled' });
  assert.equal(f.followers?.value, 169600);
  assert.equal((f.followers as any).ours, undefined);
  assert.equal(f.gmv?.url, URL_C);
});

test('primary mode: Kalodata GMV is 30 day, so a 7 day leaderboard does not lead with it', () => {
  assert.equal(blendCreator({}, creatorRow(), 'primary', { days: 7 }).gmv, undefined);
  assert.equal(blendCreator({}, creatorRow(), 'primary', { days: 7 }).followers?.value, 169600);
  assert.equal(blendCreator({}, creatorRow(), 'primary', { days: 30 }).gmv?.value, 5070000);
});

test('annotateCreatorsBlend: empty cache returns the same array; rows are copied, not mutated', () => {
  const rows = [{ creator_key: 'dealswithty', handle: 'dealswithty', metrics: { attributedGmv: 0 } }];
  assert.equal(annotateCreatorsBlend(rows, new Map(), 'primary'), rows);
  const out = annotateCreatorsBlend(rows, new Map([['dealswithty', creatorRow()]]), 'primary', { days: 30 });
  assert.notEqual(out, rows);
  assert.equal((rows[0] as any).kalodata, undefined);
  assert.equal(out[0].kalodata?.gmv?.value, 5070000);
});

test('annotateCreatorsBlend in gap mode matches annotateCreators', () => {
  const rows = [
    { creator_key: 'dealswithty', handle: 'dealswithty', metrics: { attributedGmv: 0 } },
    { creator_key: 'other', handle: 'other', metrics: { attributedGmv: 50 } },
  ];
  const map = new Map([['dealswithty', creatorRow()], ['other', creatorRow({ handle: 'other' })]]);
  assert.deepEqual(annotateCreatorsBlend(rows, map, 'gap'), annotateCreators(rows, map));
});

test('annotateCreatorsBlend: gmv confidence decides the Measured or Modeled label on ours', () => {
  const rows = [{ creator_key: 'dealswithty', handle: 'dealswithty', metrics: { attributedGmv: 900, gmvConfidence: 1 } }];
  const out = annotateCreatorsBlend(rows, new Map([['dealswithty', creatorRow()]]), 'primary', { days: 30 });
  assert.equal((out[0].kalodata?.gmv as any).ours.kind, 'measured');
});

// ---- switches and labels ----------------------------------------------------

test('KALODATA_PRIMARY does nothing unless KALODATA_DISPLAY is on, and is off by default', () => {
  assert.equal(kalodataPrimary({}), false);
  assert.equal(kalodataPrimary({ KALODATA_PRIMARY: 'on' }), false);
  assert.equal(kalodataPrimary({ KALODATA_DISPLAY: 'on' }), false);
  assert.equal(kalodataPrimary({ KALODATA_DISPLAY: 'on', KALODATA_PRIMARY: 'on' }), true);
  assert.equal(kalodataPrimary({ KALODATA_DISPLAY: 'on', KALODATA_PRIMARY: 'true' }), false);
  assert.equal(kalodataEnabled({ KALODATA_PRIMARY: 'on' }), false);
});

const fig = (over: Partial<KalodataFigure> = {}): KalodataFigure => ({
  value: 1, text: null, source: 'kalodata', url: URL_P, asOf: '2026-12-01', window: 'last_30d', ...over,
});

test('labels: showsOurs only for a primary figure that carries ours', () => {
  assert.equal(showsOurs(fig()), false);
  assert.equal(showsOurs(fig({ primary: true })), false);
  assert.equal(showsOurs(fig({ primary: true, ours: { value: 3, kind: 'measured' } })), true);
  assert.equal(showsOurs(fig({ ours: { value: 3, kind: 'measured' } })), false);
  assert.equal(showsOurs(undefined), false);
});

test('labels: the hover note says why the figure is shown, per mode', () => {
  assert.match(kalodataNote(fig()), /only because we have no figure of our own/);
  assert.match(kalodataNote(fig({ primary: true })), /shown first/);
  assert.match(kalodataNote(fig({ primary: true })), /no figure of our own/);
  assert.match(kalodataNote(fig({ primary: true, ours: { value: 2, kind: 'modeled' } })), /shown below it, separately/);
});
