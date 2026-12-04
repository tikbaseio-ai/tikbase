/**
 * The two Scripts handlers driven end to end with the network replaced: tier
 * gate, free slice, per-user limits, honest failures. No database, no model.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import hooksHandler from '../api/scripts-hooks.ts';
import generateHandler from '../api/scripts-generate.ts';
import { resetUserRateLimits } from '../api/_lib/user-rate-limit.ts';

function fakeRes() {
  return {
    statusCode: 200,
    headers: {} as Record<string, string>,
    body: undefined as any,
    setHeader(n: string, v: string | number) { this.headers[n.toLowerCase()] = String(v); return this; },
    status(c: number) { this.statusCode = c; return this; },
    json(b: any) { this.body = b; return this; },
  };
}

const hookRows = Array.from({ length: 8 }, (_, i) => ({
  video_id: `70000000000000000${i}`,
  product_id: '1732000000000000001',
  hook_text: `distinct spoken hook ${i} for the gym`,
  hook_end_seconds: 2.4,
  hook_type: 'question',
  template: null,
  view_count: 900000 - i * 10000,
  like_count: 30000,
  outlier_ratio: 2,
  creator_key: `creator${i}`,
  author_name: `Creator ${i}`,
  video_url: `https://www.tiktok.com/@creator${i}/video/70000000000000000${i}`,
  posted_at: '2026-11-20T00:00:00Z',
  duration_seconds: 30,
  fetched_at: '2026-12-04T09:00:00Z',
  products: { title: 'GlowPro Cordless Vacuum, 2 in 1', niche_slug: 'gym-fitness', sale_price: 49.99, sold_count: 12400 },
}));

type World = { paid: boolean; usedToday: number; failHooks?: boolean; inserts: any[] };

function install(t: { after: (fn: () => void) => void }, w: World) {
  const saved = { fetch: globalThis.fetch, url: process.env.SUPABASE_URL, key: process.env.SUPABASE_SERVICE_ROLE_KEY, ai: process.env.SCRIPTS_AI_ENABLED };
  process.env.SUPABASE_URL = 'http://supabase.invalid';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  delete process.env.SCRIPTS_AI_ENABLED;
  const json = (b: unknown, init: ResponseInit = {}) => new Response(JSON.stringify(b), { headers: { 'content-type': 'application/json', ...(init.headers || {}) }, ...init });
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = String(input?.url ?? input);
    const method = String(init?.method ?? input?.method ?? 'GET').toUpperCase();
    if (url.includes('/auth/v1/user')) return json({ id: '11111111-1111-4111-8111-111111111111', aud: 'authenticated' });
    if (url.includes('/auth/v1/admin/users/')) return json({ id: '11111111-1111-4111-8111-111111111111', app_metadata: w.paid ? { subscription: { status: 'active' } } : {} });
    if (url.includes('/rest/v1/video_hooks')) {
      if (w.failHooks) return json({ message: 'boom' }, { status: 500 });
      return json(url.includes('product_id=eq.') ? hookRows.slice(0, 2) : hookRows);
    }
    if (url.includes('/rest/v1/script_generations')) {
      if (method === 'POST') { w.inserts.push(JSON.parse(init.body)); return new Response(null, { status: 201 }); }
      return new Response(null, { status: 200, headers: { 'content-range': `*/${w.usedToday}` } });
    }
    if (url.includes('/rest/v1/products')) {
      return json({ product_id: '1732000000000000001', title: 'GlowPro Cordless Vacuum, 2 in 1', niche_slug: 'gym-fitness', niche_label: 'Gym & Fitness', sale_price: 49.99, original_price: 89.99, discount_percent: 44, sold_count: 12400, rating: 4.6, review_count: 830, price_unavailable: false });
    }
    throw new Error(`unexpected fetch ${method} ${url}`);
  }) as typeof fetch;
  resetUserRateLimits();
  t.after(() => {
    globalThis.fetch = saved.fetch;
    for (const [k, v] of [['SUPABASE_URL', saved.url], ['SUPABASE_SERVICE_ROLE_KEY', saved.key], ['SCRIPTS_AI_ENABLED', saved.ai]] as const) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  });
}

const get = (query: Record<string, string> = {}, token?: string) => ({ method: 'GET', query, headers: token ? { authorization: `Bearer ${token}` } : {} }) as any;
const post = (body: any, token?: string) => ({ method: 'POST', body, query: {}, headers: token ? { authorization: `Bearer ${token}` } : {} }) as any;

test('hooks: free caller gets 3 hooks and the count behind the gate', async (t) => {
  install(t, { paid: false, usedToday: 0, inserts: [] });
  const res = fakeRes();
  await hooksHandler(get({ niche: 'gym-fitness', type: 'question', page: '3' }), res as any);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.isPaid, false);
  assert.equal(res.body.hooks.length, 3);
  assert.equal(res.body.total, 8);
  assert.equal(res.body.type_counts, null);
});

test('hooks: paid caller gets the library with type counts', async (t) => {
  install(t, { paid: true, usedToday: 0, inserts: [] });
  const res = fakeRes();
  await hooksHandler(get({ niche: 'gym-fitness', limit: '5' }, 'tok-paid'), res as any);
  assert.equal(res.body.isPaid, true);
  assert.equal(res.body.hooks.length, 5);
  assert.equal(res.body.type_counts.question, 8);
});

test('hooks: unknown niche is 400, a failed read is 503 and not an empty library', async (t) => {
  install(t, { paid: false, usedToday: 0, failHooks: true, inserts: [] });
  const bad = fakeRes();
  await hooksHandler(get({ niche: 'nope' }), bad as any);
  assert.equal(bad.statusCode, 400);
  const down = fakeRes();
  await hooksHandler(get({ niche: 'pet-products' }), down as any);
  assert.equal(down.statusCode, 503);
  assert.equal(down.body.hooks, undefined);
});

test('generate: free and anonymous callers get 403 pro_required', async (t) => {
  install(t, { paid: false, usedToday: 0, inserts: [] });
  for (const token of [undefined, 'tok-free']) {
    const res = fakeRes();
    await generateHandler(post({ product_id: '1732000000000000001' }, token), res as any);
    assert.equal(res.statusCode, 403);
    assert.equal(res.body.error, 'pro_required');
  }
});

test('generate: paid caller gets a template script grounded in the product, and the use is logged', async (t) => {
  const w: World = { paid: true, usedToday: 3, inserts: [] };
  install(t, w);
  const res = fakeRes();
  await generateHandler(post({ product_id: '1732000000000000001', length: 30 }, 'tok-paid'), res as any);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.mode, 'template');
  assert.equal(res.body.ai_enabled, false);
  assert.equal(res.body.hooks.length, 5);
  assert.match(res.body.hooks[0].text, /GlowPro Cordless Vacuum/);
  assert.ok(res.body.grounding.references.length >= 2);
  assert.equal(res.body.remaining_today, 26);
  assert.deepEqual(w.inserts, [{ user_id: '11111111-1111-4111-8111-111111111111', product_id: '1732000000000000001', mode: 'template', length_seconds: 30 }]);
});

test('generate: daily cap answers 429 and writes nothing', async (t) => {
  const w: World = { paid: true, usedToday: 30, inserts: [] };
  install(t, w);
  const res = fakeRes();
  await generateHandler(post({ product_id: '1732000000000000001' }, 'tok-paid'), res as any);
  assert.equal(res.statusCode, 429);
  assert.equal(res.body.error, 'daily_cap');
  assert.equal(w.inserts.length, 0);
});

test('generate: per-user burst limit answers 429 after 6 a minute', async (t) => {
  install(t, { paid: true, usedToday: 0, inserts: [] });
  let last = 0;
  for (let i = 0; i < 7; i++) {
    const res = fakeRes();
    await generateHandler(post({ product_id: '1732000000000000001' }, 'tok-paid'), res as any);
    last = res.statusCode;
  }
  assert.equal(last, 429);
});

test('generate: bad input is 400, wrong method is 405', async (t) => {
  install(t, { paid: true, usedToday: 0, inserts: [] });
  const bad = fakeRes();
  await generateHandler(post({ product_id: 'abc' }, 'tok-paid'), bad as any);
  assert.equal(bad.statusCode, 400);
  const m = fakeRes();
  await generateHandler(get({}, 'tok-paid'), m as any);
  assert.equal(m.statusCode, 405);
});
