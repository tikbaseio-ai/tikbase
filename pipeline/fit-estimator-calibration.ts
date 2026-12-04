/**
 * fit-estimator-calibration.ts
 *
 * Fits the per-bucket unit calibration (api/_lib/estimator-calibration.ts) from
 * how the site's own raw estimates compare with the reference lists in
 * kalodata_cache, and writes it to the estimator_calibration table. The table is
 * what /api/top-products and the nightly precompute read. Nothing from the
 * reference data is written anywhere except that table's ratios.
 *
 * Reads only. The one write is replacing estimator_calibration. No
 * ScrapeCreators calls, so it costs no credits.
 *
 * Run it before precompute-rankings, so tonight's rankings use the freshest fit:
 *   tsx pipeline/fit-estimator-calibration.ts            # fit and write
 *   tsx pipeline/fit-estimator-calibration.ts --dry-run  # print, write nothing
 *
 * Failure is safe: the loader treats a missing or empty table as identity, and
 * rows older than 10 days are ignored.
 */
import { createClient } from '@supabase/supabase-js';
import { estimateProductMetrics, fetchViewStats } from '../api/top-products';
import { fitCalibration, basisBandOf, CALIBRATED_WINDOWS, type Obs } from '../api/_lib/estimator-calibration';

const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error('Missing required env vars: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY');
  process.exit(1);
}
const supabase = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
const dryRun = process.argv.includes('--dry-run');
const MAX_REF_AGE_DAYS = 8;
const WINDOW_KEYS: Record<string, number> = { last_7d: 7, last_30d: 30 };
const SNAPSHOT_BASELINE_DAYS = [7, 14, 30, 90, 180, 365];

async function main() {
  const since = new Date(Date.now() - MAX_REF_AGE_DAYS * 86400000).toISOString().slice(0, 10);
  // Newest reference row per product and window.
  const { data: ref, error } = await supabase
    .from('kalodata_cache')
    .select('product_id, window_key, source_date, units_sold')
    .eq('entity_type', 'product')
    .in('window_key', Object.keys(WINDOW_KEYS))
    .gte('source_date', since)
    .not('product_id', 'is', null)
    .not('units_sold', 'is', null)
    .order('source_date', { ascending: false })
    .range(0, 9999);
  if (error) throw new Error('reference read failed: ' + error.message);
  const latest = new Map<string, { id: string; days: number; units: number }>();
  for (const r of ref || []) {
    const k = `${r.product_id}|${r.window_key}`;
    if (!latest.has(k)) latest.set(k, { id: String(r.product_id), days: WINDOW_KEYS[r.window_key as string], units: Number(r.units_sold) });
  }
  const ids = [...new Set([...latest.values()].map((v) => v.id))];
  console.log(`reference rows: ${latest.size} (${ids.length} products) since ${since}`);
  if (ids.length === 0) { console.log('nothing to fit; leaving the table as it is'); return; }

  const products = new Map<string, any>();
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error: e } = await supabase.from('products')
      .select('product_id, niche_slug, sale_price, sold_count, created_at').in('product_id', ids.slice(i, i + 200));
    if (e) throw new Error('products read failed: ' + e.message);
    for (const p of data || []) products.set(String(p.product_id), p);
  }
  const snaps = new Map<string, any[]>();
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error: e } = await supabase.rpc('product_snapshot_bounds', {
      p_product_ids: ids.slice(i, i + 200), p_days: SNAPSHOT_BASELINE_DAYS,
    });
    if (e) throw new Error('snapshot bounds failed: ' + e.message);
    for (const r of (data as any[]) || []) {
      if (!snaps.has(r.product_id)) snaps.set(r.product_id, []);
      snaps.get(r.product_id)!.push(r);
    }
  }
  const viewStats = new Map<number, Awaited<ReturnType<typeof fetchViewStats>>>();
  for (const d of CALIBRATED_WINDOWS) viewStats.set(d, await fetchViewStats(supabase, ids.filter((x) => products.has(x)), d));

  const obs: Obs[] = [];
  for (const v of latest.values()) {
    const p = products.get(v.id);
    if (!p || !(v.units > 0)) continue;
    const vs = viewStats.get(v.days)!;
    // Raw: the estimator with the default (empty) calibration.
    const m = estimateProductMetrics(p, [], v.days, 30, snaps.get(v.id) || [], vs.stats.get(v.id), vs.unknown.has(v.id));
    const band = basisBandOf(m.estimateBasis, m.averagedOverDays);
    const raw = m.estPeriodUnitsSold ?? 0;
    if (!band || !(raw > 0)) continue;
    obs.push({
      windowDays: v.days, basisBand: band, category: p.niche_slug ?? null,
      price: m.hasRealPrice ? (m.estRevenue as number) / Math.max(1, raw) : null,
      rawUnits: raw, refUnits: v.units,
    });
  }
  const fitDate = new Date().toISOString().slice(0, 10);
  const rows = fitCalibration(obs, fitDate);
  console.log(`observations: ${obs.length}; fitted buckets: ${rows.length}`);
  for (const r of rows) {
    console.log(`  ${r.windowDays}d ${r.basisBand} cat=${r.category ?? '*'} price=${r.priceBand ?? '*'}  x${r.ratio.toFixed(2)}  n=${r.n}  minRaw=${Math.round(r.minRaw)}`);
  }
  if (dryRun) { console.log('dry run: nothing written'); return; }
  if (rows.length === 0) { console.log('no bucket has enough observations; leaving the table as it is'); return; }

  const toDb = rows.map((r) => ({
    key: `${r.windowDays}|${r.basisBand}|${r.category ?? ''}|${r.priceBand ?? ''}`,
    window_days: r.windowDays, basis_band: r.basisBand, category: r.category, price_band: r.priceBand,
    ratio: r.ratio, n: r.n, min_raw: r.minRaw, fit_date: r.fitDate, fitted_at: new Date().toISOString(),
  }));
  const { error: up } = await supabase.from('estimator_calibration').upsert(toDb, { onConflict: 'key' });
  if (up) throw new Error('write failed: ' + up.message);
  // Drop buckets this fit no longer supports, so a stale ratio cannot linger.
  const keep = toDb.map((r) => r.key);
  const { error: del } = await supabase.from('estimator_calibration').delete().not('key', 'in', `(${keep.map((k) => `"${k}"`).join(',')})`);
  if (del) console.warn('  [WARN] stale-row cleanup failed:', del.message);
  console.log(`wrote ${toDb.length} rows to estimator_calibration`);
}

main().catch((e) => { console.error('fit failed (the table is unchanged):', e.message); process.exit(0); });
