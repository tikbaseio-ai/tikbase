import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  parseCsv, parseCompact, parsePercent, parsePriceRange, windowKey, idFromLink,
  productRow, creatorRow, newestPair, parseProducts, parseCreators,
} from './kalodata-parse.js';
import { parseArgs, loadNewest } from './kalodata-import.js';

test('parseCompact reads k, m and b suffixes without float noise', () => {
  assert.equal(parseCompact('$11.07m'), 11070000);
  assert.equal(parseCompact('49.51k'), 49510);
  assert.equal(parseCompact('4.6m'), 4600000);
  assert.equal(parseCompact('1.2b'), 1200000000);
  assert.equal(parseCompact('$388.70'), 388.7);
  assert.equal(parseCompact('1,234'), 1234);
  assert.equal(parseCompact('-1.2k'), -1200);
  assert.equal(parseCompact('0'), 0);
});

test('parseCompact: blank or unreadable is null, never 0', () => {
  assert.equal(parseCompact(''), null);
  assert.equal(parseCompact(undefined), null);
  assert.equal(parseCompact('n/a'), null);
  assert.equal(parseCompact('$-'), null);
});

test('parsePercent gives fractions and flags the capped floor', () => {
  assert.deepEqual(parsePercent('78%'), { value: 0.78, capped: false });
  assert.deepEqual(parsePercent('-50.3%'), { value: -0.503, capped: false });
  assert.deepEqual(parsePercent('119.3%'), { value: 1.193, capped: false });
  assert.deepEqual(parsePercent('>999.9%'), { value: 9.999, capped: true });
  assert.deepEqual(parsePercent('20%'), { value: 0.2, capped: false });
  assert.deepEqual(parsePercent(''), { value: null, capped: false });
  assert.deepEqual(parsePercent('lots'), { value: null, capped: false });
});

test('parsePriceRange handles a single price and a range', () => {
  assert.deepEqual(parsePriceRange('$388.70'), { min: 388.7, max: 388.7 });
  assert.deepEqual(parsePriceRange('$63.70 - $331.55'), { min: 63.7, max: 331.55 });
  assert.deepEqual(parsePriceRange(''), { min: null, max: null });
  assert.deepEqual(parsePriceRange('$5 - oops'), { min: null, max: null });
});

test('windowKey normalises Last N Days and slugs anything else', () => {
  assert.equal(windowKey('Last 30 Days (11/01 ~ 11/30)'), 'last_30d');
  assert.equal(windowKey('Last 7 days'), 'last_7d');
  assert.equal(windowKey('Nov 2026'), 'nov_2026');
  assert.equal(windowKey(''), 'unknown');
});

test('idFromLink takes the id parameter and rejects anything else', () => {
  assert.equal(idFromLink('https://www.kalodata.com/product/detail?id=1729472017600516508&region=US'), '1729472017600516508');
  assert.equal(idFromLink('https://www.kalodata.com/product/detail?region=US'), null);
  assert.equal(idFromLink('not a url'), null);
  assert.equal(idFromLink('https://x.test/?id=abc'), null);
});

test('parseCsv keeps commas, quotes and newlines inside quoted fields', () => {
  const rows = parseCsv('\uFEFFa,b,c\r\n1,"x, y",3\r\n"he said ""hi""","multi\nline",\r\n\r\n');
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], { a: '1', b: 'x, y', c: '3' });
  assert.deepEqual(rows[1], { a: 'he said "hi"', b: 'multi\nline', c: '' });
});

const PRODUCT_HEADER = 'rank,product_name,kalodata_link,price,revenue,units_sold,revenue_growth_rate,commission_rate,followers,category,date_window';
const CREATOR_HEADER = 'rank,creator_handle,creator_name,kalodata_link,price,revenue,units_sold,growth_follower_change,commission_rate,followers,category,date_window';
const P1 = '1,"Nex, Playground",https://www.kalodata.com/product/detail?id=1729472017600516508&region=US,$388.70,$11.07m,49.51k,>999.9%,20%,,,Last 30 Days (11/01 ~ 11/30)';
const P3 = '3,Blanket,https://www.kalodata.com/product/detail?id=1729931833196778371&region=US,$63.70 - $331.55,$6.39m,90.27k,78%,,,,Last 30 Days (11/01 ~ 11/30)';
const C1 = '1,@dealswithty,Ty,https://www.kalodata.com/creator/detail?id=7275090345011414059&region=US,,$5.07m,30.74k,6.1k,,169.6k,,Last 30 Days (11/01 ~ 11/30)';

test('a product row keeps raw text next to the parsed number and maps the product id', () => {
  const [r] = parseProducts(`${PRODUCT_HEADER}\n${P1}\n`, '2026-12-01');
  assert.equal(r.entity_type, 'product');
  assert.equal(r.product_id, '1729472017600516508');
  assert.equal(r.kalodata_id, '1729472017600516508');
  assert.equal(r.name, 'Nex, Playground');
  assert.equal(r.revenue, 11070000);
  assert.equal(r.revenue_text, '$11.07m');
  assert.equal(r.units_sold, 49510);
  assert.equal(r.growth, 9.999);
  assert.equal(r.growth_capped, true);
  assert.equal(r.growth_text, '>999.9%');
  assert.equal(r.commission_rate, 0.2);
  assert.equal(r.window_key, 'last_30d');
  assert.equal(r.source_date, '2026-12-01');
  assert.equal(r.rank, 1);
});

test('blank product followers and category stay null; blank commission is null, not 0', () => {
  const [r] = parseProducts(`${PRODUCT_HEADER}\n${P3}\n`, '2026-12-01');
  assert.equal(r.followers, null);
  assert.equal(r.followers_text, null);
  assert.equal(r.category, null);
  assert.equal(r.commission_rate, null);
  assert.equal(r.commission_text, null);
  assert.equal(r.price_min, 63.7);
  assert.equal(r.price_max, 331.55);
  assert.equal(r.price_text, '$63.70 - $331.55');
});

test('a creator row drops the @, parses followers, and leaves price, commission and category null', () => {
  const [r] = parseCreators(`${CREATOR_HEADER}\n${C1}\n`, '2026-12-01');
  assert.equal(r.entity_type, 'creator');
  assert.equal(r.handle, 'dealswithty');
  assert.equal(r.product_id, null);
  assert.equal(r.followers, 169600);
  assert.equal(r.follower_change, 6100);
  assert.equal(r.revenue, 5070000);
  assert.equal(r.price_min, null);
  assert.equal(r.commission_rate, null);
  assert.equal(r.category, null);
});

test('a row with no usable id or rank fails loudly instead of loading half a file', () => {
  assert.throws(() => productRow({ rank: '1', kalodata_link: 'https://www.kalodata.com/product/detail' }, '2026-12-01'), /no usable id/);
  assert.throws(() => creatorRow({ rank: 'x', kalodata_link: 'https://www.kalodata.com/creator/detail?id=7275090345011414059' }, '2026-12-01'), /bad rank/);
});

test('newestPair picks the newest date that has both files', () => {
  const files = [
    '2026-11-30-products.csv', '2026-11-30-creators.csv',
    '2026-12-01-products.csv', '2026-12-01-creators.csv',
    '2026-12-02-products.csv', // half-written morning: no creators yet
    'notes.txt', '2026-12-03-products.csv.bak',
  ];
  assert.deepEqual(newestPair(files), {
    date: '2026-12-01', products: '2026-12-01-products.csv', creators: '2026-12-01-creators.csv',
  });
  assert.equal(newestPair(['2026-12-02-products.csv']), null);
  assert.equal(newestPair([]), null);
});

test('parseArgs: dry-run flag, and directory from arg, --dir, env, then the default', () => {
  assert.deepEqual(parseArgs(['--dry-run'], {}), { dryRun: true, dir: '/workspace/kalodata-daily' });
  assert.equal(parseArgs(['/a'], { KALODATA_DIR: '/b' }).dir, '/a');
  assert.equal(parseArgs(['--dir', '/c'], { KALODATA_DIR: '/b' }).dir, '/c');
  assert.equal(parseArgs([], { KALODATA_DIR: '/b' }).dir, '/b');
  assert.throws(() => parseArgs(['--wat'], {}), /unknown flag/);
});

test('loadNewest reads the newest pair from a directory and is deterministic (idempotent input)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kalo-'));
  try {
    fs.writeFileSync(path.join(dir, '2026-11-30-products.csv'), `${PRODUCT_HEADER}\n${P3}\n`);
    fs.writeFileSync(path.join(dir, '2026-11-30-creators.csv'), `${CREATOR_HEADER}\n${C1}\n`);
    fs.writeFileSync(path.join(dir, '2026-12-01-products.csv'), `${PRODUCT_HEADER}\n${P1}\n${P3}\n`);
    fs.writeFileSync(path.join(dir, '2026-12-01-creators.csv'), `${CREATOR_HEADER}\n${C1}\n`);
    const a = loadNewest(dir);
    const b = loadNewest(dir);
    assert.equal(a.date, '2026-12-01');
    assert.equal(a.products.length, 2);
    assert.equal(a.creators.length, 1);
    assert.deepEqual(a, b);
    // The upsert key is unique within a file.
    const keys = [...a.products, ...a.creators].map((r) => `${r.entity_type}|${r.source_date}|${r.kalodata_id}`);
    assert.equal(new Set(keys).size, keys.length);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('loadNewest throws when there is no complete pair', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kalo-'));
  try {
    fs.writeFileSync(path.join(dir, '2026-12-01-products.csv'), `${PRODUCT_HEADER}\n${P1}\n`);
    assert.throws(() => loadNewest(dir), /no YYYY-MM-DD/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
