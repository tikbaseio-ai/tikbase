/**
 * Display jitter for Kalodata figures: deterministic, bounded, never exactly 1,
 * top 3 order intact, commission untouched, labelled "Estimate", and the raw
 * rows (and so the calibration tool) never see it.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  FALLBACK_SALT, JITTER_MAX, JITTER_MIN, JITTER_MIN_DISTANCE, TOP_FIXED,
  jitterEnabled, jitterList, jitterMultiplier, jitterRow, jitterSalt, jitterValue,
} from '../api/_lib/kalodata-jitter';
import { loadKalodata, resetKalodataMemo } from '../api/_lib/kalodata-store';
import { blendCreator, blendProduct } from '../api/_lib/kalodata-primary';
import type { KalodataRow } from '../api/_lib/kalodata-gap-fill';
import { kalodataKind, kalodataNote, SOURCE_LABEL, type KalodataFigure } from '../client/src/lib/source-label';
// @ts-ignore plain JS module
import { loadFromDb } from '../pipeline/kalo-calibrate.js';

const SALT = 'test-salt';
const productRow = (i: number, over: Partial<KalodataRow> = {}): KalodataRow => ({
  entity_type: 'product', source_date: '2026-12-03', window_key: 'last_30d', window_text: null,
  rank: i, kalodata_url: `https://www.kalodata.com/product/detail?id=${1000 + i}&region=US`,
  product_id: `1729472017${String(i).padStart(9, "0")}`, handle: null,
  revenue: 11070000 / i, revenue_text: '$x', units_sold: Math.round(49510 / i), units_text: '49.51k',
  growth: 0.78 - i * 0.01, growth_capped: false, growth_text: '78%',
  commission_rate: 0.2, commission_text: '20%', followers: null, followers_text: null, ...over,
});
const creatorRow = (handle: string, rank: number, over: Partial<KalodataRow> = {}): KalodataRow => ({
  entity_type: 'creator', source_date: '2026-12-03', window_key: 'last_30d', window_text: null,
  rank, kalodata_url: `https://www.kalodata.com/creator/detail?id=${rank}&region=US`, product_id: null, handle,
  revenue: 5070000 / rank, revenue_text: '$5.07m', units_sold: 30740, units_text: '30.74k', growth: null, growth_capped: false, growth_text: null,
  commission_rate: null, commission_text: null, followers: 169600 + rank * 1234, followers_text: '169.6k', ...over,
});
const within = (jit: number, raw: number) => {
  const lo = Math.min(raw * JITTER_MIN, raw * JITTER_MAX), hi = Math.max(raw * JITTER_MIN, raw * JITTER_MAX);
  return jit >= lo - 1e-9 && jit <= hi + 1e-9;
};

// ---- switch and salt ------------------------------------------------------

test('on unless KALODATA_JITTER is off', () => {
  assert.equal(jitterEnabled({}), true);
  assert.equal(jitterEnabled({ KALODATA_JITTER: 'on' }), true);
  assert.equal(jitterEnabled({ KALODATA_JITTER: '' }), true);
  assert.equal(jitterEnabled({ KALODATA_JITTER: 'off' }), false);
  assert.equal(jitterEnabled({ KALODATA_JITTER: ' OFF ' }), false);
});

test('salt comes from the env, with a fallback constant', () => {
  assert.equal(jitterSalt({}), FALLBACK_SALT);
  assert.equal(jitterSalt({ KALODATA_JITTER_SALT: '  ' }), FALLBACK_SALT);
  assert.equal(jitterSalt({ KALODATA_JITTER_SALT: 'abc' }), 'abc');
});

// ---- determinism ----------------------------------------------------------

test('same entity, metric, date and salt give the same factor, every time', () => {
  const a = jitterMultiplier('p1', 'revenue', '2026-12-03', SALT);
  for (let i = 0; i < 50; i++) assert.equal(jitterMultiplier('p1', 'revenue', '2026-12-03', SALT), a);
});

test('a different entity, metric, date or salt changes the factor', () => {
  const base = jitterMultiplier('p1', 'revenue', '2026-12-03', SALT);
  assert.notEqual(jitterMultiplier('p2', 'revenue', '2026-12-03', SALT), base);
  assert.notEqual(jitterMultiplier('p1', 'units', '2026-12-03', SALT), base);
  assert.notEqual(jitterMultiplier('p1', 'revenue', '2026-12-04', SALT), base);
  assert.notEqual(jitterMultiplier('p1', 'revenue', '2026-12-03', 'other'), base);
});

test('jitterRow and jitterList are stable across calls and do not mutate their input', () => {
  const rows = Array.from({ length: 12 }, (_, i) => productRow(i + 1));
  const snapshot = JSON.stringify(rows);
  assert.deepEqual(jitterList(rows, SALT), jitterList(rows, SALT));
  assert.deepEqual(jitterRow(rows[0], SALT), jitterRow(rows[0], SALT));
  assert.equal(JSON.stringify(rows), snapshot);
});

// ---- bounds ---------------------------------------------------------------

test('every factor is inside [0.94, 1.06] and never within 0.005 of 1', () => {
  for (let i = 0; i < 20000; i++) {
    for (const metric of ['revenue', 'units', 'followers', 'growth'] as const) {
      const m = jitterMultiplier(`id${i}`, metric, '2026-12-03', SALT);
      assert.ok(m >= JITTER_MIN && m <= JITTER_MAX, `${m}`);
      assert.ok(Math.abs(m - 1) >= JITTER_MIN_DISTANCE - 1e-12, `${m}`);
    }
  }
});

test('factors spread across the range, on both sides of 1', () => {
  const ms = Array.from({ length: 2000 }, (_, i) => jitterMultiplier(`id${i}`, 'revenue', '2026-12-03', SALT));
  assert.ok(ms.filter((m) => m < 1).length > 700 && ms.filter((m) => m > 1).length > 700);
  assert.ok(Math.min(...ms) < 0.945 && Math.max(...ms) > 1.055);
});

test('rounded values stay inside the bounds, for any size and either sign', () => {
  const raws = [1, 7, 99, 1234, 49510, 169600, 5070000, 11070000, 987654321];
  for (const raw of raws) for (const metric of ['revenue', 'units', 'followers'] as const) {
    for (let i = 0; i < 300; i++) {
      const v = jitterValue(raw, metric, jitterMultiplier(`x${i}`, metric, 'd', SALT));
      assert.ok(within(v, raw), `${metric} ${raw} -> ${v}`);
    }
  }
  for (const raw of [0.78, 0.05, -0.3, 12.5, 0.001]) for (let i = 0; i < 300; i++) {
    const v = jitterValue(raw, 'growth', jitterMultiplier(`x${i}`, 'growth', 'd', SALT));
    assert.ok(within(v, raw), `growth ${raw} -> ${v}`);
  }
});

test('precision is plausible: 3 significant figures, whole units', () => {
  const r = jitterValue(11070000, 'revenue', 1.0317);
  assert.equal(r, 11400000);
  assert.equal(Number.isInteger(jitterValue(49510, 'units', 0.9731)), true);
  assert.equal(jitterValue(0.78, 'growth', 1.0317), 0.805);
});

test('at the edge of the bounds a figure still has 3 significant figures, rounded inward', () => {
  assert.equal(jitterValue(11290000, 'revenue', 0.94), 10700000);
  assert.equal(jitterValue(11290000, 'revenue', 1.06), 11900000);
  for (let i = 0; i < 2000; i++) {
    const raw = 1000000 + i * 7919;
    for (const m of [0.94, 1.06]) {
      const v = jitterValue(raw, 'revenue', m);
      assert.equal(v, Number(v.toPrecision(3)), `${raw} * ${m} -> ${v}`);
      assert.ok(within(v, raw));
    }
  }
});

test('a row: revenue, units, followers and growth change; commission and identity do not', () => {
  const p = jitterRow(productRow(1), SALT);
  assert.notEqual(p.revenue, 11070000);
  assert.notEqual(p.units_sold, 49510);
  assert.notEqual(p.growth, 0.77);
  assert.equal(p.commission_rate, 0.2);
  assert.equal(p.commission_text, '20%');
  assert.equal(p.product_id, productRow(1).product_id);
  const c = jitterRow(creatorRow('DealsWithTy', 1), SALT);
  assert.notEqual(c.followers, 169600 + 1234);
  assert.notEqual(c.revenue, 5070000);
  assert.equal(c.jittered, true);
});

test('a creator is seeded by the handle without @ and case, so spelling does not change the number', () => {
  assert.equal(jitterRow(creatorRow('@DealsWithTy', 1), SALT).revenue, jitterRow(creatorRow('dealswithty', 1), SALT).revenue);
});

test('texts that would contradict the new number are dropped; nulls stay null; a capped growth is left alone', () => {
  const p = jitterRow(productRow(1), SALT);
  assert.equal(p.revenue_text, null);
  assert.equal(p.units_text, null);
  assert.equal(p.growth_text, null);
  const n = jitterRow(productRow(1, { units_sold: null, growth: null, growth_text: null }), SALT);
  assert.equal(n.units_sold, null);
  assert.equal(n.growth, null);
  const capped = jitterRow(productRow(1, { growth: 9.999, growth_capped: true, growth_text: '>999.9%' }), SALT);
  assert.equal(capped.growth, 9.999);
  assert.equal(capped.growth_text, '>999.9%');
});

test('no link back to the source is carried', () => {
  assert.equal(jitterRow(productRow(1), SALT).kalodata_url, '');
});

// ---- rankings -------------------------------------------------------------

test('top 3 keep their order and members, whatever the factors', () => {
  for (const salt of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']) {
    // close values so the jitter crosses them a lot
    const rows = Array.from({ length: 30 }, (_, i) => productRow(i + 1, { revenue: 1000000 - i * 3000 }));
    const out = jitterList(rows, `${salt}-${Math.random()}`);
    assert.deepEqual(out.slice(0, TOP_FIXED).map((r) => r.product_id), rows.slice(0, TOP_FIXED).map((r) => r.product_id));
    assert.deepEqual(out.map((r) => r.rank), rows.map((r) => r.rank));
  }
});

test('below the top 3, only adjacent items swap, only when the jittered values cross, one place at most', () => {
  let swaps = 0;
  for (let t = 0; t < 40; t++) {
    const rows = Array.from({ length: 40 }, (_, i) => productRow(i + 1, { revenue: 1000000 - i * 2000 }));
    const salt = `salt-${t}`;
    const jit = rows.map((r) => jitterRow(r, salt));
    const out = jitterList(rows, salt);
    const pos = new Map(out.map((r, i) => [r.product_id, i]));
    rows.forEach((r, i) => {
      const moved = pos.get(r.product_id)! - i;
      assert.ok(Math.abs(moved) <= 1, `${r.product_id} moved ${moved}`);
    });
    for (let i = TOP_FIXED; i < out.length - 1; i++) {
      const orig = rows.findIndex((r) => r.product_id === out[i].product_id);
      const next = rows.findIndex((r) => r.product_id === out[i + 1].product_id);
      if (orig === i + 1 && next === i) { // a swap: the lower item must now read higher
        swaps++;
        assert.ok(jit[orig].revenue! > jit[next].revenue!);
      }
    }
    // no swap where the values did not cross
    for (let i = TOP_FIXED; i < rows.length - 1; i++) {
      if (jit[i].revenue! >= jit[i + 1].revenue!) {
        assert.equal(out[i].product_id === rows[i].product_id || out[i].product_id === rows[i - 1]?.product_id, true);
      }
    }
  }
  assert.ok(swaps > 0, 'the test data should produce some swaps');
});

test('well separated values never swap', () => {
  const rows = Array.from({ length: 10 }, (_, i) => productRow(i + 1, { revenue: 1000000 / Math.pow(2, i) }));
  assert.deepEqual(jitterList(rows, SALT).map((r) => r.product_id), rows.map((r) => r.product_id));
});

// ---- labels ---------------------------------------------------------------

test('a jittered figure says "Estimate" and carries no Kalodata link; a raw one is unchanged', () => {
  const fig = blendProduct({}, jitterRow(productRow(1), SALT), 'primary').revenue as KalodataFigure;
  assert.equal(fig.jittered, true);
  assert.equal(fig.url, '');
  assert.equal(kalodataKind(fig), 'estimate');
  assert.equal(SOURCE_LABEL[kalodataKind(fig)], 'Estimate');
  assert.doesNotMatch(kalodataNote(fig), /kalodata/i);
  const raw = blendProduct({}, productRow(1), 'primary').revenue as KalodataFigure;
  assert.equal(raw.jittered, undefined);
  assert.equal(kalodataKind(raw), 'kalodata');
  assert.equal(SOURCE_LABEL.kalodata, 'Kalodata estimate');
  const cf = blendCreator({}, jitterRow(creatorRow('a', 1), SALT), 'primary').followers as KalodataFigure;
  assert.equal(kalodataKind(cf), 'estimate');
});

// ---- raw stays raw --------------------------------------------------------

/** Chainable stand-in for the kalodata_cache reads loadKalodata and loadFromDb make. */
function fakeCache(rows: any[]) {
  return {
    from: (table: string) => {
      const filters: [string, unknown][] = [];
      let max = Infinity;
      const run = () => {
        const data = table === 'kalodata_cache' ? rows.filter((r) => filters.every(([c, v]) => r[c] === v)) : [];
        return data.sort((a, b) => String(b.source_date).localeCompare(String(a.source_date)) || a.rank - b.rank).slice(0, max);
      };
      const q: any = {
        select: () => q,
        eq: (c: string, v: unknown) => (filters.push([c, v]), q),
        in: () => q,
        order: () => q,
        limit: (n: number) => ((max = n), q),
        then: (ok: any, bad: any) => Promise.resolve({ data: run(), error: null }).then(ok, bad),
      };
      return q;
    },
  } as any;
}

test('the read layer jitters; the calibration tool reads the same table raw', async () => {
  const rawRows = [
    ...Array.from({ length: 8 }, (_, i) => productRow(i + 1)),
    ...[ 'alpha', 'beta', 'gamma', 'delta' ].map((h, i) => creatorRow(h, i + 1)),
  ];
  const db = fakeCache(rawRows);

  resetKalodataMemo();
  const shown = await loadKalodata(db, { KALODATA_DISPLAY: 'on', KALODATA_JITTER_SALT: SALT });
  const p1 = shown.products.get(rawRows[0].product_id!)!;
  assert.equal(p1.jittered, true);
  assert.ok(within(p1.revenue!, rawRows[0].revenue!));
  assert.notEqual(p1.revenue, rawRows[0].revenue);
  assert.equal(p1.commission_rate, 0.2);

  const cal = await loadFromDb(db);
  assert.equal(cal.kalo.products.length, 8);
  for (const r of cal.kalo.products) {
    const raw = rawRows.find((x) => x.entity_type === 'product' && x.product_id === r.product_id)!;
    assert.equal(r.revenue, raw.revenue);
    assert.equal(r.units_sold, raw.units_sold);
    assert.equal(r.growth, raw.growth);
    assert.equal(r.kalodata_url, raw.kalodata_url);
    assert.equal(r.jittered, undefined);
  }
  for (const r of cal.kalo.creators) {
    const raw = rawRows.find((x) => x.entity_type === 'creator' && x.handle === r.handle)!;
    assert.equal(r.followers, raw.followers);
    assert.equal(r.revenue, raw.revenue);
  }
  resetKalodataMemo();
});

test('KALODATA_JITTER=off serves the raw rows', async () => {
  const rawRows = [productRow(1), productRow(2)];
  resetKalodataMemo();
  const shown = await loadKalodata(fakeCache(rawRows), { KALODATA_DISPLAY: 'on', KALODATA_JITTER: 'off' });
  assert.equal(shown.products.get(rawRows[0].product_id!)!.revenue, rawRows[0].revenue);
  assert.equal(shown.products.get(rawRows[0].product_id!)!.jittered, undefined);
  resetKalodataMemo();
});

test('the calibration files never import the jitter or the display store', () => {
  for (const f of ['pipeline/kalo-calibrate.js', 'api/_lib/kalo-calibration.ts']) {
    const src = fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /kalodata-jitter|kalodata-store/, f);
  }
});
