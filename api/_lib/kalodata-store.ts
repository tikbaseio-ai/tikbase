// Reads the newest Kalodata rows from kalodata_cache for the read layer. Never
// writes; the only writer is pipeline/kalodata-import.js, reading local CSVs.
//
// Everything here fails closed to "no Kalodata data": a missing table (migration
// not applied), a failed query, or an empty table all return empty maps, and the
// response is then exactly what it was before this file existed. A Kalodata
// problem must never become a product page problem.
//
// Display is OFF unless KALODATA_DISPLAY=on. Merging this code, applying the
// migration and loading a CSV do not show anything to anyone; showing Kalodata's
// numbers publicly is a separate decision (terms of service, see
// /workspace/tikbase-kalo-plan.md) and this is the switch for it.
import type { SupabaseClient } from '@supabase/supabase-js';
import { handleKey, type KalodataRow } from './kalodata-gap-fill.js';
import { jitterEnabled, jitterList, jitterSalt } from './kalodata-jitter.js';

export interface KalodataData {
  /** keyed by products.product_id */
  products: Map<string, KalodataRow>;
  /** keyed by handleKey(): lower case, no @ */
  creators: Map<string, KalodataRow>;
}

const COLUMNS =
  'entity_type,source_date,window_key,window_text,rank,kalodata_url,product_id,handle,' +
  'revenue,revenue_text,units_sold,units_text,growth,growth_capped,growth_text,commission_rate,commission_text,' +
  'followers,followers_text';

// Rows land once a day. Ten minutes keeps a fresh import visible quickly and the
// database quiet. An empty or failed read is remembered for less: it should
// recover soon after the migration or the first import, but a missing table must
// not be queried on every request.
const TTL_MS = 10 * 60 * 1000;
const EMPTY_TTL_MS = 2 * 60 * 1000;

let memo: { at: number; ttl: number; data: KalodataData } | null = null;

export function kalodataEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.KALODATA_DISPLAY === 'on';
}

/**
 * Kalodata-first display. Only meaningful with KALODATA_DISPLAY=on (without it
 * nothing Kalodata is loaded at all). Default off: with it off the read layer is
 * the gap-fill one, where our own figure always wins. Changes display only; it
 * never writes anything and never alters a stored or measured value.
 */
export function kalodataPrimary(env: Record<string, string | undefined> = process.env): boolean {
  return kalodataEnabled(env) && env.KALODATA_PRIMARY === 'on';
}

export const emptyKalodata = (): KalodataData => ({ products: new Map(), creators: new Map() });

/** For tests. */
export function resetKalodataMemo(): void {
  memo = null;
}

// The table also holds 7 day rows (same date, same ids). Our own figures are 30
// day figures, so the read layer only ever reads the 30 day window.
const READ_WINDOW = 'last_30d';

async function newestRows(
  supabase: SupabaseClient,
  entity: 'product' | 'creator',
  env: Record<string, string | undefined> = process.env,
): Promise<KalodataRow[]> {
  const newest = await supabase
    .from('kalodata_cache')
    .select('source_date')
    .eq('entity_type', entity)
    .eq('window_key', READ_WINDOW)
    .order('source_date', { ascending: false })
    .limit(1);
  if (newest.error) throw new Error(newest.error.message);
  const date = (newest.data as any[] | null)?.[0]?.source_date;
  if (!date) return [];
  const rows = await supabase
    .from('kalodata_cache')
    .select(COLUMNS)
    .eq('entity_type', entity)
    .eq('window_key', READ_WINDOW)
    .eq('source_date', date)
    .order('rank', { ascending: true })
    .limit(200);
  if (rows.error) throw new Error(rows.error.message);
  const raw = ((rows.data as any[]) || []).map(normalize);
  // Display only: kalodata_cache keeps the raw rows, and calibration reads them
  // from there, never through this function. KALODATA_JITTER=off turns it off.
  return jitterEnabled(env) ? jitterList(raw, jitterSalt(env)) : raw;
}

const num = (v: unknown): number | null => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

// numeric columns arrive from PostgREST as numbers or strings depending on the
// driver; normalise once so the pure layer can trust the types.
function normalize(r: any): KalodataRow {
  return {
    entity_type: r.entity_type,
    source_date: String(r.source_date),
    window_key: String(r.window_key),
    window_text: r.window_text ?? null,
    rank: Number(r.rank),
    kalodata_url: String(r.kalodata_url),
    product_id: r.product_id ?? null,
    handle: r.handle ?? null,
    revenue: num(r.revenue),
    revenue_text: r.revenue_text ?? null,
    units_sold: num(r.units_sold),
    units_text: r.units_text ?? null,
    growth: num(r.growth),
    growth_capped: r.growth_capped === true,
    growth_text: r.growth_text ?? null,
    commission_rate: num(r.commission_rate),
    commission_text: r.commission_text ?? null,
    followers: num(r.followers),
    followers_text: r.followers_text ?? null,
  };
}

/** Newest Kalodata rows, or empty maps when display is off or anything goes wrong. */
export async function loadKalodata(
  supabase: SupabaseClient,
  env: Record<string, string | undefined> = process.env,
): Promise<KalodataData> {
  if (!kalodataEnabled(env)) return emptyKalodata();
  const now = Date.now();
  if (memo && now - memo.at < memo.ttl) return memo.data;
  let data = emptyKalodata();
  let ttl = EMPTY_TTL_MS;
  try {
    const [products, creators] = await Promise.all([newestRows(supabase, 'product', env), newestRows(supabase, 'creator', env)]);
    for (const r of products) if (r.product_id) data.products.set(r.product_id, r);
    for (const r of creators) {
      const k = handleKey(r.handle);
      if (k) data.creators.set(k, r);
    }
    if (data.products.size || data.creators.size) ttl = TTL_MS;
  } catch (err: any) {
    console.warn('kalodata: could not read kalodata_cache, serving without it:', err?.message);
    data = emptyKalodata();
  }
  memo = { at: now, ttl, data };
  return data;
}
