/**
 * Fits the modeled-revenue conversion rates and holdout error from live data.
 *
 *   tsx --env-file=.env pipeline/fit-revenue-calibration.ts            # fit, print, write nothing
 *   tsx --env-file=.env pipeline/fit-revenue-calibration.ts --write    # also rewrite api/_lib/calibration-table.ts
 *   tsx --env-file=.env pipeline/fit-revenue-calibration.ts --windows=7,30
 *
 * Read-only against Supabase (two existing RPCs plus a products read). It never
 * calls ScrapeCreators and spends no credits. The only side effect is the
 * --write flag, which regenerates the committed artifact; review that diff and
 * commit it, then run the precompute so cached payloads pick it up.
 *
 * Observations: for each window W, every product whose calculateSnapshotDelta
 * is a MEASURED delta (the same gate as hasRealDelta) contributes
 * (niche, real price, period views, measured units). That is the population the
 * estimator never needs to model, used here to teach it how to model the rest.
 * It skews toward products with snapshot history; see REPORT.md for the risk.
 */
import { createClient } from '@supabase/supabase-js';
import { writeFileSync } from 'node:fs';
import { calculateSnapshotDelta, fetchViewStats } from '../api/top-products';
import {
  fitCalibration, renderTableModule, type Observation,
} from '../api/_lib/revenue-calibration';

const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error('Missing required env vars: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY');
  process.exit(1);
}
const supabase = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

const args = process.argv.slice(2);
const write = args.includes('--write');
const windows = (args.find((a) => a.startsWith('--windows='))?.split('=')[1] ?? '7,30')
  .split(',').map(Number).filter((d) => [7, 14, 30, 90, 180, 365].includes(d));
const BASELINE_DAYS = [7, 14, 30, 90, 180, 365];
const CHUNK = 100;

async function loadProducts(): Promise<any[]> {
  const out: any[] = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await supabase
      .from('products')
      .select('product_id, niche_slug, sale_price, sold_count')
      .gt('sold_count', 0)
      .not('price_unavailable', 'is', true)
      .order('product_id')
      .range(offset, offset + 999);
    if (error) throw new Error(`products read failed: ${error.message}`);
    if (!data?.length) break;
    out.push(...data);
    if (data.length < 1000) break;
  }
  return out;
}

async function main() {
  const products = await loadProducts();
  console.log(`products with sales: ${products.length}`);
  const observations: Observation[] = [];

  for (let i = 0; i < products.length; i += CHUNK) {
    const batch = products.slice(i, i + CHUNK);
    const { data: snaps, error } = await supabase.rpc('product_snapshot_bounds', {
      p_product_ids: batch.map((p) => p.product_id), p_days: BASELINE_DAYS,
    });
    if (error) { console.warn(`  [WARN] snapshot chunk ${i / CHUNK} failed: ${error.message}; skipped`); continue; }
    const byId = new Map<string, any[]>();
    for (const r of (snaps as any[]) || []) {
      if (!byId.has(r.product_id)) byId.set(r.product_id, []);
      byId.get(r.product_id)!.push(r);
    }

    for (const w of windows) {
      const measured = batch
        .map((p) => ({ p, snaps: byId.get(p.product_id) ?? [], units: calculateSnapshotDelta(byId.get(p.product_id) ?? [], w) }))
        .filter((m) => m.units != null);
      if (!measured.length) continue;
      const { stats, unknown } = await fetchViewStats(supabase, measured.map((m) => m.p.product_id), w);
      for (const m of measured) {
        const id = String(m.p.product_id);
        const s = stats.get(id);
        // Unknown views are not zero views: leave the product out, never fit it as 0.
        if (!s || unknown.has(id)) continue;
        const latest = [...m.snaps].sort((a, b) => a.snapshot_date.localeCompare(b.snapshot_date)).at(-1);
        const price = m.p.sale_price > 0 ? m.p.sale_price : latest?.sale_price > 0 ? latest.sale_price : null;
        observations.push({ productId: id, niche: m.p.niche_slug ?? null, price, periodViews: s.periodViews, units: m.units! });
      }
    }
    if ((i / CHUNK) % 10 === 0) console.log(`  ${Math.min(i + CHUNK, products.length)}/${products.length}, ${observations.length} observations`);
  }

  const fit = fitCalibration(observations, { fittedAt: new Date().toISOString() });
  console.log(JSON.stringify({ ...fit, rates: { ...fit.rates, cell: `${Object.keys(fit.rates.cell).length} cells` } }, null, 2));
  if (fit.errorPct == null) {
    console.error('No holdout error could be computed. Not writing an artifact.');
    process.exit(2);
  }
  if (write) {
    writeFileSync(new URL('../api/_lib/calibration-table.ts', import.meta.url), renderTableModule(fit));
    console.log('wrote api/_lib/calibration-table.ts');
  } else {
    console.log('dry run: pass --write to regenerate api/_lib/calibration-table.ts');
  }
}

main().catch((e) => { console.error(e?.message ?? e); process.exit(1); });
