// Reads the hook library rows. Shared by the library and generator endpoints so
// both rank the same rows. Lives in _lib because Vercel ships api/_lib imports
// but a handler importing another handler is a routing accident waiting to happen.
import { createClient } from '@supabase/supabase-js';
import type { HookRow } from './scripts-library.js';

export const SCRIPT_NICHES = new Set([
  'all', 'beauty-skincare', 'gym-fitness', 'health-wellness', 'mens-wear', 'womens-wear',
  'tech-gadgets', 'pet-products', 'home-kitchen', 'food-beverage', 'shoes-footwear',
  'accessories-jewelry', 'baby-kids', 'toys-games', 'fragrance', 'supplements',
  'mens-grooming', 'haircare', 'makeup', 'collectibles',
]);

// Rows per category are in the hundreds. The 1000-row PostgREST cap is far above
// a category and a single page of 'all' is bounded the same way, so ranking
// happens in memory over one read. Ten minutes: the capture job runs nightly.
const ROW_CAP = 1000;
const CACHE_TTL_MS = 10 * 60_000;
const cache = new Map<string, { at: number; rows: HookRow[]; updated: string | null }>();

export function getAdminClient() {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Missing Supabase env vars');
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

const COLS =
  'video_id,product_id,hook_text,hook_end_seconds,hook_type,template,view_count,like_count,outlier_ratio,creator_key,author_name,video_url,posted_at,duration_seconds,fetched_at,products!inner(title,niche_slug,sale_price,sold_count)';

export async function readHookRows(admin: any, niche: string, now = Date.now()) {
  const hit = cache.get(niche);
  if (hit && now - hit.at < CACHE_TTL_MS) return hit;
  let q = admin.from('video_hooks').select(COLS).eq('status', 'ok').order('view_count', { ascending: false }).limit(ROW_CAP);
  if (niche !== 'all') q = q.eq('products.niche_slug', niche);
  const { data, error } = await q;
  if (error) throw new Error(`video_hooks read failed: ${error.message}`);
  const rows = ((data as any[]) || []).map((r) => ({ ...r, products: Array.isArray(r.products) ? r.products[0] : r.products })) as HookRow[];
  const updated = rows.reduce<string | null>((m, r) => (r.fetched_at && (!m || r.fetched_at > m) ? r.fetched_at : m), null);
  const entry = { at: now, rows, updated };
  cache.set(niche, entry);
  return entry;
}

