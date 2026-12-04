/**
 * Load the newest Kalodata CSV files into kalodata_cache: the 30 day pair, plus the
 * 7 day pair (<date>-products-7d.csv, <date>-creators-7d.csv) when both exist.
 *
 *   node pipeline/kalodata-import.js --dry-run          # parse and print, no database
 *   node pipeline/kalodata-import.js [dir]              # write (needs Supabase env)
 *   node pipeline/kalodata-import.js --date 2026-12-03  # a given date instead of the newest
 *   node pipeline/kalodata-import.js --sql-out /tmp/x.sql  # write the upsert SQL to a file, no database
 *
 * Reads two local files and nothing else. It never calls Kalodata's site or API
 * and never calls ScrapeCreators, so it costs no credits. The directory is, in
 * order: the first argument, --dir, $KALODATA_DIR, /workspace/kalodata-daily.
 *
 * Idempotent: rows are keyed on (entity_type, source_date, window_key, kalodata_id), so a
 * second run on the same pair rewrites the same rows, and each new date adds
 * rows rather than replacing the old ones (the table is also the history).
 *
 * The write path touches kalodata_cache only. The one other table it reads is
 * products, with a select, to report how many ids TikBase already has.
 *
 * Requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY unless --dry-run.
 */
import fs from 'node:fs';
import path from 'node:path';
import { newestPair, pairFor, parseProducts, parseCreators, assertWindow } from './kalodata-parse.js';

const DEFAULT_DIR = '/workspace/kalodata-daily';
// What the files hold today: 30 products and 10 creators per window (creator ranks
// 11-20 are locked on the plan). Older files held 20 products. A different count
// is reported, not fatal.
const EXPECTED = { products: 30, creators: 10 };

export function parseArgs(argv, env = process.env) {
  const flags = { dryRun: false, dir: null, date: null, sqlOut: null };
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') flags.dryRun = true;
    else if (a === '--dir') flags.dir = argv[++i];
    else if (a.startsWith('--dir=')) flags.dir = a.slice(6);
    else if (a === '--date') flags.date = argv[++i];
    else if (a.startsWith('--date=')) flags.date = a.slice(7);
    else if (a === '--sql-out') flags.sqlOut = argv[++i];
    else if (a.startsWith('--sql-out=')) flags.sqlOut = a.slice(10);
    else if (a.startsWith('--')) throw new Error(`unknown flag ${a}`);
    else positional.push(a);
  }
  if (flags.date && !/^\d{4}-\d{2}-\d{2}$/.test(flags.date)) throw new Error(`--date must be YYYY-MM-DD, got "${flags.date}"`);
  return {
    dryRun: flags.dryRun,
    dir: positional[0] || flags.dir || env.KALODATA_DIR || DEFAULT_DIR,
    date: flags.date,
    sqlOut: flags.sqlOut,
  };
}

/**
 * Read and parse one date's files in `dir`: the newest complete 30 day pair, or the
 * pair for `date` when given. The 7 day pair is loaded too when both of its files
 * exist. Throws if there is no complete pair, no rows, or a file whose rows carry
 * the wrong window.
 */
export function loadNewest(dir, date = null) {
  const names = fs.readdirSync(dir);
  const pair = date ? pairFor(names, date) : newestPair(names);
  if (!pair) throw new Error(`no YYYY-MM-DD-products.csv + YYYY-MM-DD-creators.csv pair${date ? ` for ${date}` : ''} in ${dir}`);
  const read = (f) => fs.readFileSync(path.join(dir, f), 'utf8');
  const products = parseProducts(read(pair.products), pair.date);
  const creators = parseCreators(read(pair.creators), pair.date);
  if (!products.length) throw new Error(`${pair.products} has no rows`);
  if (!creators.length) throw new Error(`${pair.creators} has no rows`);
  assertWindow(products, 'last_30d', pair.products);
  assertWindow(creators, 'last_30d', pair.creators);
  const out = { date: pair.date, files: pair, products, creators, products7d: [], creators7d: [] };
  if (pair.products7d) {
    out.products7d = parseProducts(read(pair.products7d), pair.date);
    out.creators7d = parseCreators(read(pair.creators7d), pair.date);
    assertWindow(out.products7d, 'last_7d', pair.products7d);
    assertWindow(out.creators7d, 'last_7d', pair.creators7d);
  }
  return out;
}

/** Every row of a loaded date, 30 day then 7 day. */
export const allRows = (loaded) => [...loaded.products, ...loaded.creators, ...loaded.products7d, ...loaded.creators7d];

const COLUMNS = [
  'entity_type', 'source_date', 'window_key', 'window_text', 'rank', 'kalodata_id', 'kalodata_url', 'product_id',
  'name', 'handle', 'price_text', 'price_min', 'price_max', 'revenue_text', 'revenue', 'units_text', 'units_sold',
  'growth_text', 'growth', 'growth_capped', 'commission_text', 'commission_rate', 'followers_text', 'followers',
  'follower_change_text', 'follower_change', 'category',
];
const KEY = ['entity_type', 'source_date', 'window_key', 'kalodata_id'];

/**
 * One idempotent upsert statement for kalodata_cache, for tools that can run SQL
 * but have no service key (the Supabase connector). Rows travel as one JSON
 * document, so no value is ever spliced into SQL text. fetched_at is set to
 * now() on insert and on every update.
 */
export function buildUpsertSql(rows) {
  if (!rows.length) throw new Error('no rows to upsert');
  const json = JSON.stringify(rows.map((r) => Object.fromEntries(COLUMNS.map((c) => [c, r[c] ?? null]))));
  let tag = 'kalo';
  while (json.includes(`$${tag}$`)) tag += 'x';
  const sets = COLUMNS.filter((c) => !KEY.includes(c)).map((c) => `${c} = excluded.${c}`).concat('fetched_at = now()');
  return [
    `insert into kalodata_cache (${COLUMNS.join(', ')}, fetched_at)`,
    `select ${COLUMNS.join(', ')}, now()`,
    `from jsonb_populate_recordset(null::kalodata_cache, $${tag}$${json}$${tag}$::jsonb)`,
    `on conflict (${KEY.join(', ')}) do update set ${sets.join(', ')};`,
  ].join('\n');
}

function summarize(loaded) {
  const f = loaded.files;
  const lines = [
    `date ${loaded.date}: ${f.products} (${loaded.products.length} rows), ${f.creators} (${loaded.creators.length} rows)` +
      (f.products7d ? `, ${f.products7d} (${loaded.products7d.length} rows), ${f.creators7d} (${loaded.creators7d.length} rows)` : ', no 7 day pair'),
  ];
  for (const [k, n] of Object.entries(EXPECTED)) {
    for (const [label, got] of [['30d', loaded[k].length], ['7d', loaded[`${k}7d`].length]]) {
      if (label === '7d' && !f.products7d) continue;
      if (got !== n) lines.push(`  note: expected ${n} ${k} (${label}), file has ${got}`);
    }
  }
  return lines.join('\n');
}

async function main() {
  const { dryRun, dir, date, sqlOut } = parseArgs(process.argv.slice(2));
  const loaded = loadNewest(dir, date);
  console.log(summarize(loaded));
  const rows = allRows(loaded);

  if (sqlOut) {
    fs.writeFileSync(sqlOut, buildUpsertSql(rows) + '\n');
    console.log(`wrote upsert SQL for ${rows.length} rows to ${sqlOut}. No database access.`);
    return;
  }

  if (dryRun) {
    console.log('dry run: no database access, nothing written. Would upsert into kalodata_cache on (entity_type, source_date, window_key, kalodata_id):');
    for (const r of rows) {
      console.log(
        `  ${r.entity_type.padEnd(7)} #${String(r.rank).padStart(2)} ${r.kalodata_id}  ` +
        `${(r.handle ? '@' + r.handle : (r.name || '').slice(0, 40)).padEnd(42)} ` +
        `rev=${r.revenue ?? 'null'} units=${r.units_sold ?? 'null'} ` +
        `growth=${r.growth ?? 'null'}${r.growth_capped ? '+' : ''} comm=${r.commission_rate ?? 'null'} ` +
        `followers=${r.followers ?? 'null'} ${r.window_key}`,
      );
    }
    console.log(`dry run: ${rows.length} rows (${loaded.products.length + loaded.products7d.length} products, ${loaded.creators.length + loaded.creators7d.length} creators).`);
    return;
  }

  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required (or pass --dry-run)');
  // Imported here so --dry-run never loads a database client.
  const { createClient } = await import('@supabase/supabase-js');
  const supabase = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

  // Select only: how many of these products does TikBase already track.
  const ids = loaded.products.map((p) => p.product_id);
  const { data: known, error: knownErr } = await supabase.from('products').select('product_id').in('product_id', ids);
  if (knownErr) console.warn(`  [WARN] could not check products: ${knownErr.message}`);
  else console.log(`${known.length} of ${ids.length} product ids already exist in products`);

  const { error } = await supabase
    .from('kalodata_cache')
    .upsert(rows.map((r) => ({ ...r, fetched_at: new Date().toISOString() })), { onConflict: 'entity_type,source_date,window_key,kalodata_id' });
  if (error) throw new Error(`upsert failed: ${error.message}`);
  console.log(`upserted ${rows.length} rows into kalodata_cache for ${loaded.date}`);
}

import { fileURLToPath } from 'node:url';
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(`kalodata-import: ${err.message}`);
    process.exit(1);
  });
}
