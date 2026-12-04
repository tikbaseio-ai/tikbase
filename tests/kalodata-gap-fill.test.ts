/**
 * Kalodata gap-fill: it fills only what we have no figure for, never averages,
 * never overrides, and with nothing in kalodata_cache nothing changes.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fillProduct, fillCreator, annotateCreators, handleKey, type KalodataRow,
} from '../api/_lib/kalodata-gap-fill';
import { loadKalodata, kalodataEnabled, resetKalodataMemo } from '../api/_lib/kalodata-store';

const URL_P = 'https://www.kalodata.com/product/detail?id=1729472017600516508&region=US';
const URL_C = 'https://www.kalodata.com/creator/detail?id=7275090345011414059&region=US';

const productRow = (over: Partial<KalodataRow> = {}): KalodataRow => ({
  entity_type: 'product', source_date: '2026-12-01', window_key: 'last_30d', window_text: 'Last 30 Days (11/01 ~ 11/30)',
  rank: 1, kalodata_url: URL_P, product_id: '1729472017600516508', handle: null,
  revenue: 11070000, revenue_text: '$11.07m', growth: 9.999, growth_capped: true, growth_text: '>999.9%',
  commission_rate: 0.2, commission_text: '20%', followers: null, followers_text: null, ...over,
});
const creatorRow = (over: Partial<KalodataRow> = {}): KalodataRow => ({
  entity_type: 'creator', source_date: '2026-12-01', window_key: 'last_30d', window_text: null,
  rank: 1, kalodata_url: URL_C, product_id: null, handle: 'dealswithty',
  revenue: 5070000, revenue_text: '$5.07m', growth: null, growth_capped: false, growth_text: null,
  commission_rate: null, commission_text: null, followers: 169600, followers_text: '169.6k', ...over,
});

test('product gaps are filled from Kalodata with source, url, date and window', () => {
  const f = fillProduct({ commission_rate: null, growth: null }, productRow());
  assert.equal(f.commission_rate?.value, 0.2);
  assert.equal(f.commission_rate?.source, 'kalodata');
  assert.equal(f.commission_rate?.url, URL_P);
  assert.equal(f.commission_rate?.asOf, '2026-12-01');
  assert.equal(f.commission_rate?.window, 'last_30d');
  assert.equal(f.growth?.value, 9.999);
  assert.equal(f.growth?.capped, true);
  assert.equal(f.growth?.text, '>999.9%');
});

test('measured growth wins: Kalodata is not used and is not averaged in', () => {
  const f = fillProduct({ growth: 0.4 }, productRow({ growth: 1.0, growth_capped: false }));
  assert.equal(f.growth, undefined);
  // The measured number is not touched: the function has no way to return a blend.
  assert.deepEqual(Object.keys(f), ['commission_rate']);
});

test('a measured growth of exactly 0 is a real claim and still wins', () => {
  assert.equal(fillProduct({ growth: 0 }, productRow()).growth, undefined);
});

test('a stored commission rate above 0 wins; 0 and null are gaps', () => {
  assert.equal(fillProduct({ commission_rate: 0.08 }, productRow()).commission_rate, undefined);
  assert.equal(fillProduct({ commission_rate: 0 }, productRow()).commission_rate?.value, 0.2);
  assert.equal(fillProduct({ commission_rate: null }, productRow()).commission_rate?.value, 0.2);
});

test('a Kalodata null stays a gap: nothing is invented', () => {
  const f = fillProduct({}, productRow({ commission_rate: null, commission_text: null, growth: null }));
  assert.deepEqual(f, {});
});

test('no row, or a row of the wrong entity type, fills nothing', () => {
  assert.deepEqual(fillProduct({}, undefined), {});
  assert.deepEqual(fillProduct({}, null), {});
  assert.deepEqual(fillProduct({}, creatorRow()), {});
  assert.deepEqual(fillCreator({}, productRow()), {});
});

test('creator followers fill (we hold none) and GMV fills only where our modelled GMV is 0', () => {
  const none = fillCreator({ followers: null, gmv: 0 }, creatorRow());
  assert.equal(none.followers?.value, 169600);
  assert.equal(none.gmv?.value, 5070000);
  const ours = fillCreator({ followers: null, gmv: 125000 }, creatorRow());
  assert.equal(ours.followers?.value, 169600);
  assert.equal(ours.gmv, undefined);
  const both = fillCreator({ followers: 1000, gmv: 125000 }, creatorRow());
  assert.deepEqual(both, {});
});

test('handleKey: no @, lower case, null when empty', () => {
  assert.equal(handleKey('@DealsWithTy'), 'dealswithty');
  assert.equal(handleKey('  '), null);
  assert.equal(handleKey(null), null);
});

test('annotateCreators with an empty map returns the very same array (output unchanged)', () => {
  const rows = [{ creator_key: 'dealswithty', handle: 'dealswithty', metrics: { attributedGmv: 0 } }];
  assert.equal(annotateCreators(rows, new Map()), rows);
});

test('annotateCreators attaches fills to matching rows, copies them, and leaves others alone', () => {
  const a = { creator_key: 'dealswithty', handle: 'dealswithty', metrics: { attributedGmv: 0 } };
  const b = { creator_key: 'other', handle: 'other', metrics: { attributedGmv: 10 } };
  const rows = [a, b];
  const out = annotateCreators(rows, new Map([['dealswithty', creatorRow()]]));
  assert.notEqual(out, rows);
  assert.equal((out[0] as any).kalodata.gmv.value, 5070000);
  assert.equal((out[0] as any).kalodata.followers.value, 169600);
  assert.equal(out[1], b);
  assert.equal((a as any).kalodata, undefined, 'the cached input row is not mutated');
  assert.equal(a.metrics.attributedGmv, 0, 'our own metrics are never overwritten');
});

test('annotateCreators leaves a creator with a modelled GMV on our number (followers still fill)', () => {
  const a = { creator_key: 'dealswithty', handle: 'dealswithty', metrics: { attributedGmv: 99 } };
  const out = annotateCreators([a], new Map([['dealswithty', creatorRow()]]));
  assert.equal((out[0] as any).kalodata.gmv, undefined);
  assert.equal(out[0].metrics!.attributedGmv, 99);
});

test('annotateCreators matches a numeric-key creator with no handle by creator_key', () => {
  const a = { creator_key: 'DealsWithTy', handle: null, metrics: { attributedGmv: 0 } };
  const out = annotateCreators([a], new Map([['dealswithty', creatorRow()]]));
  assert.ok((out[0] as any).kalodata);
});

// ---- store: fails closed ----------------------------------------------------

function fakeKalodataDb(tables: { rows?: any[]; error?: string }) {
  let calls = 0;
  const client: any = {
    get calls() { return calls; },
    from: (table: string) => {
      calls++;
      assert.equal(table, 'kalodata_cache');
      const f: Record<string, unknown> = {};
      let cols = '';
      let max = Infinity;
      let desc = false;
      let orderCol = '';
      const q: any = {
        select: (c: string) => ((cols = c), q),
        eq: (c: string, v: unknown) => ((f[c] = v), q),
        order: (c: string, o: { ascending: boolean }) => ((orderCol = c), (desc = !o.ascending), q),
        limit: (n: number) => ((max = n), q),
        then: (ok: any, bad: any) => {
          if (tables.error) return Promise.resolve({ data: null, error: { message: tables.error } }).then(ok, bad);
          let r = (tables.rows || []).filter((x) => Object.entries(f).every(([c, v]) => x[c] === v));
          r = [...r].sort((a, b) => (a[orderCol] < b[orderCol] ? -1 : 1) * (desc ? -1 : 1)).slice(0, max);
          if (cols === 'source_date') r = r.map((x) => ({ source_date: x.source_date }));
          return Promise.resolve({ data: r, error: null }).then(ok, bad);
        },
      };
      return q;
    },
  };
  return client;
}

// Jitter is off here: these tests are about which rows are read, and check raw values.
// The jitter has its own tests (kalodata-jitter.test.ts).
const ON = { KALODATA_DISPLAY: 'on', KALODATA_JITTER: 'off' };

test('display is off unless KALODATA_DISPLAY=on: no query is made', async () => {
  resetKalodataMemo();
  const db = fakeKalodataDb({ rows: [productRow()] });
  const d = await loadKalodata(db, {});
  assert.equal(d.products.size + d.creators.size, 0);
  assert.equal(db.calls, 0);
  assert.equal(kalodataEnabled({ KALODATA_DISPLAY: 'off' }), false);
  assert.equal(kalodataEnabled(ON), true);
});

test('an empty table gives empty maps', async () => {
  resetKalodataMemo();
  const d = await loadKalodata(fakeKalodataDb({ rows: [] }), ON);
  assert.equal(d.products.size, 0);
  assert.equal(d.creators.size, 0);
});

test('a failed read (table missing, migration not applied) gives empty maps and does not throw', async () => {
  resetKalodataMemo();
  const d = await loadKalodata(fakeKalodataDb({ error: 'relation "kalodata_cache" does not exist' }), ON);
  assert.equal(d.products.size + d.creators.size, 0);
});

test('only the newest source_date is used, products keyed by id and creators by handle', async () => {
  resetKalodataMemo();
  const rows = [
    productRow({ source_date: '2026-11-30', commission_rate: 0.99 }),
    productRow({ source_date: '2026-12-01' }),
    creatorRow({ source_date: '2026-12-01', handle: 'DealsWithTy' }),
  ].map((r) => ({ ...r }));
  const d = await loadKalodata(fakeKalodataDb({ rows }), ON);
  assert.equal(d.products.get('1729472017600516508')?.commission_rate, 0.2);
  assert.equal(d.products.get('1729472017600516508')?.source_date, '2026-12-01');
  assert.equal(d.creators.get('dealswithty')?.followers, 169600);
});

test('7 day rows on the newest date are never read, even when they are the newest or the last by rank', async () => {
  resetKalodataMemo();
  const rows = [
    productRow({ source_date: '2026-12-03', commission_rate: 0.2 }),
    productRow({ source_date: '2026-12-03', window_key: 'last_7d', window_text: 'Last 7 Days (11/25 ~ 12/01)', commission_rate: 0.99, rank: 5 }),
    productRow({ source_date: '2026-12-04', window_key: 'last_7d', commission_rate: 0.88 }),
    creatorRow({ source_date: '2026-12-03', window_key: 'last_7d', handle: 'seven', followers: 1 }),
  ].map((r) => ({ ...r }));
  const d = await loadKalodata(fakeKalodataDb({ rows }), ON);
  const p = d.products.get('1729472017600516508')!;
  assert.equal(p.window_key, 'last_30d');
  assert.equal(p.commission_rate, 0.2);
  assert.equal(p.source_date, '2026-12-03');
  assert.equal(d.creators.size, 0);
});

test('numeric strings from the database are normalised to numbers', async () => {
  resetKalodataMemo();
  const rows = [{ ...productRow(), growth: '0.5', commission_rate: '0.15', revenue: '1000' }];
  const d = await loadKalodata(fakeKalodataDb({ rows }), ON);
  const r = d.products.get('1729472017600516508')!;
  assert.equal(r.growth, 0.5);
  assert.equal(r.commission_rate, 0.15);
  assert.equal(r.revenue, 1000);
});
