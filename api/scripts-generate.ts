// Scripts: write hooks, a timed script and shot notes for one product.
//
// Pro only, enforced here from the bearer token (never a query param). Free
// callers get 403 pro_required so the client shows the upgrade card.
//
// Limits: 6 per minute per user (in-memory burst brake) and SCRIPTS_DAILY_CAP
// per rolling 24h (default 30), counted from script_generations so it holds
// across instances. The model path is behind SCRIPTS_AI_ENABLED (see
// _lib/script-engine.ts); with it off the same endpoint answers from the
// template engine.

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { resolveTier } from './_lib/resolve-tier.js';
import { userRateLimited } from './_lib/user-rate-limit.js';
import { aiAvailable, generateScript } from './_lib/script-engine.js';
import { LENGTHS, type Length, type ProductFacts, type Reference } from './_lib/script-gen.js';
import { readHookRows } from './_lib/hook-store.js';
import { rankHookRows } from './_lib/scripts-library.js';
import { HOOK_TYPES, type HookType } from './_lib/hook-extract.js';

const DEFAULT_DAILY_CAP = 30;
const MAX_ANGLE = 200;

function getAdminClient() {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Missing Supabase env vars');
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

function dailyCap(): number {
  const raw = Number(process.env.SCRIPTS_DAILY_CAP);
  return Number.isFinite(raw) && raw >= 0 ? raw : DEFAULT_DAILY_CAP;
}

function bearer(req: VercelRequest): string {
  const raw = req.headers.authorization;
  const h = Array.isArray(raw) ? raw[0] : raw || '';
  return h.startsWith('Bearer ') ? h.slice(7) : '';
}

const asType = (t: string): HookType => ((HOOK_TYPES as readonly string[]).includes(t) ? (t as HookType) : 'other');

async function loadReferences(admin: SupabaseClient, productId: string, niche: string | null): Promise<Reference[]> {
  const refs: Reference[] = [];
  const own = await admin
    .from('video_hooks')
    .select('hook_text,hook_type,view_count,creator_key,video_url')
    .eq('product_id', productId)
    .eq('status', 'ok')
    .order('view_count', { ascending: false })
    .limit(3);
  if (own.error) throw new Error(`product hooks read failed: ${own.error.message}`);
  for (const r of (own.data as any[]) || [])
    refs.push({ text: r.hook_text, type: asType(r.hook_type), views: r.view_count == null ? null : Number(r.view_count), creator: r.creator_key, video_url: r.video_url, scope: 'product' });
  if (niche) {
    const { rows } = await readHookRows(admin, niche);
    for (const r of rankHookRows(rows).slice(0, 8))
      refs.push({ text: r.hook_text, type: asType(r.hook_type), views: r.view_count == null ? null : Number(r.view_count), creator: r.creator_key, video_url: r.video_url, scope: 'category' });
  }
  return refs;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'method_not_allowed' });
  }
  res.setHeader('Cache-Control', 'no-store');

  let admin: SupabaseClient;
  try {
    admin = getAdminClient();
  } catch {
    return res.status(503).json({ error: 'unavailable' });
  }

  const tier = await resolveTier(req, admin);
  if (tier !== 'paid') return res.status(403).json({ error: 'pro_required', message: 'The script writer is part of Pro.' });

  const { data: auth } = await admin.auth.getUser(bearer(req));
  const userId = auth?.user?.id;
  if (!userId) return res.status(401).json({ error: 'unauthorized' });

  if (userRateLimited(userId, Date.now())) {
    res.setHeader('Retry-After', '60');
    return res.status(429).json({ error: 'rate_limited', message: 'Slow down a little. Try again in a minute.' });
  }

  const body: any = typeof req.body === 'string' ? safeJson(req.body) : req.body || {};
  const productId = String(body.product_id || '');
  if (!/^\d{5,25}$/.test(productId)) return res.status(400).json({ error: 'bad_product_id' });
  const length = (LENGTHS as readonly number[]).includes(Number(body.length)) ? (Number(body.length) as Length) : 30;
  const angle = typeof body.angle === 'string' && body.angle.trim() ? body.angle.trim().slice(0, MAX_ANGLE) : null;

  try {
    const cap = dailyCap();
    const since = new Date(Date.now() - 86_400_000).toISOString();
    const used = await admin.from('script_generations').select('id', { count: 'exact', head: true }).eq('user_id', userId).gte('created_at', since);
    if (used.error) throw new Error(`usage read failed: ${used.error.message}`);
    if ((used.count ?? 0) >= cap) {
      return res.status(429).json({ error: 'daily_cap', message: `You have used today's ${cap} scripts. It resets on a rolling 24 hours.`, cap });
    }

    const pr = await admin
      .from('products')
      .select('product_id,title,niche_slug,niche_label,sale_price,original_price,discount_percent,sold_count,rating,review_count,price_unavailable')
      .eq('product_id', productId)
      .maybeSingle();
    if (pr.error) throw new Error(`product read failed: ${pr.error.message}`);
    const p: any = pr.data;
    if (!p) return res.status(404).json({ error: 'product_not_found' });

    // price_unavailable or an absurd price is "no price", not a price to quote.
    const price = p.price_unavailable || p.sale_price == null || Number(p.sale_price) > 2000 ? null : Number(p.sale_price);
    const product: ProductFacts = {
      product_id: p.product_id,
      title: p.title,
      niche_label: p.niche_label,
      niche_slug: p.niche_slug,
      price,
      original_price: price != null && p.original_price != null && Number(p.original_price) > price && Number(p.original_price) <= price * 5 ? Number(p.original_price) : null,
      discount_percent: price != null && p.discount_percent != null ? Number(p.discount_percent) : null,
      sold_count: p.sold_count == null ? null : Number(p.sold_count),
      rating: p.rating == null ? null : Number(p.rating),
      review_count: p.review_count == null ? null : Number(p.review_count),
    };

    const references = await loadReferences(admin, productId, p.niche_slug);
    const result = await generateScript({ product, references, length, angle });

    // Best effort: a failed log write must not cost the user the script they got.
    const log = await admin.from('script_generations').insert({ user_id: userId, product_id: productId, mode: result.mode, length_seconds: length });
    if (log.error) console.warn('scripts-generate: usage log write failed:', log.error.message);

    return res.json({ ...result, product: { id: product.product_id, title: product.title }, ai_enabled: aiAvailable(), remaining_today: Math.max(0, cap - (used.count ?? 0) - 1) });
  } catch (e: any) {
    console.error('scripts-generate:', e?.message);
    return res.status(503).json({ error: 'unavailable', message: 'Could not write the script. Try again shortly.' });
  }
}

function safeJson(s: string): any {
  try {
    return JSON.parse(s);
  } catch {
    return {};
  }
}
