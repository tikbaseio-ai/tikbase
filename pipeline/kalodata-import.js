/**
 * Load the newest Kalodata CSV pair into kalodata_cache.
 *
 *   node pipeline/kalodata-import.js --dry-run          # parse and print, no database
 *   node pipeline/kalodata-import.js [dir]              # write (needs Supabase env)
 *
 * Reads two local files and nothing else. It never calls Kalodata's site or API
 * and never calls ScrapeCreators, so it costs no credits. The directory is, in
 * order: the first argument, --dir, $KALODATA_DIR, /workspace/kalodata-daily.
 *
 * Idempotent: rows are keyed on (entity_type, source_date, kalodata_id), so a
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
import { newestPair, parseProducts, parseCreators } from './kalodata-parse.js';

const DEFAULT_DIR = '/workspace/kalodata-daily';
// What the files hold today: the Starter plan shows 20 products and 10 creators
// (creator ranks 11-20 are locked). A different count is reported, not fatal.
const EXPECTED = { products: 20, creators: 10 };

export function parseArgs(argv, env = process.env) {
  const flags = { dryRun: false, dir: null };
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') flags.dryRun = true;
    else if (a === '--dir') flags.dir = argv[++i];
    else if (a.startsWith('--dir=')) flags.dir = a.slice(6);
    else if (a.startsWith('--')) throw new Error(`unknown flag ${a}`);
    else positional.push(a);
  }
  return { dryRun: flags.dryRun, dir: positional[0] || flags.dir || env.KALODATA_DIR || DEFAULT_DIR };
}

/** Read and parse the newest pair in `dir`. Throws if there is no complete pair or no rows. */
export function loadNewest(dir) {
  const pair = newestPair(fs.readdirSync(dir));
  if (!pair) throw new Error(`no YYYY-MM-DD-products.csv + YYYY-MM-DD-creators.csv pair in ${dir}`);
  const products = parseProducts(fs.readFileSync(path.join(dir, pair.products), 'utf8'), pair.date);
  const creators = parseCreators(fs.readFileSync(path.join(dir, pair.creators), 'utf8'), pair.date);
  if (!products.length) throw new Error(`${pair.products} has no rows`);
  if (!creators.length) throw new Error(`${pair.creators} has no rows`);
  return { date: pair.date, files: pair, products, creators };
}

function summarize(loaded) {
  const lines = [`pair ${loaded.date}: ${loaded.files.products} (${loaded.products.length} rows), ${loaded.files.creators} (${loaded.creators.length} rows)`];
  for (const [k, n] of Object.entries(EXPECTED)) {
    const got = loaded[k].length;
    if (got !== n) lines.push(`  note: expected ${n} ${k}, file has ${got}`);
  }
  return lines.join('\n');
}

async function main() {
  const { dryRun, dir } = parseArgs(process.argv.slice(2));
  const loaded = loadNewest(dir);
  console.log(summarize(loaded));
  const rows = [...loaded.products, ...loaded.creators];

  if (dryRun) {
    console.log('dry run: no database access, nothing written. Would upsert into kalodata_cache on (entity_type, source_date, kalodata_id):');
    for (const r of rows) {
      console.log(
        `  ${r.entity_type.padEnd(7)} #${String(r.rank).padStart(2)} ${r.kalodata_id}  ` +
        `${(r.handle ? '@' + r.handle : (r.name || '').slice(0, 40)).padEnd(42)} ` +
        `rev=${r.revenue ?? 'null'} units=${r.units_sold ?? 'null'} ` +
        `growth=${r.growth ?? 'null'}${r.growth_capped ? '+' : ''} comm=${r.commission_rate ?? 'null'} ` +
        `followers=${r.followers ?? 'null'} ${r.window_key}`,
      );
    }
    console.log(`dry run: ${rows.length} rows (${loaded.products.length} products, ${loaded.creators.length} creators).`);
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
    .upsert(rows, { onConflict: 'entity_type,source_date,kalodata_id' });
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
