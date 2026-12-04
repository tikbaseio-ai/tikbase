import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPrompt, buildTemplateScript, factLines, hookLine, pickTypes, shortName, type ProductFacts, type Reference } from '../api/_lib/script-gen.ts';
import { aiAvailable, generateScript } from '../api/_lib/script-engine.ts';

const product: ProductFacts = {
  product_id: '1732000000000000001',
  title: 'GlowPro Cordless Vacuum, 2 in 1, Strong Suction, Pet Hair, Black 2026',
  niche_label: 'Home & Kitchen',
  niche_slug: 'home-kitchen',
  price: 49.99,
  original_price: 89.99,
  discount_percent: 44,
  sold_count: 12_400,
  rating: 4.6,
  review_count: 830,
};
const refs: Reference[] = [
  { text: 'I would never pay $230 for a vacuum', type: 'price-anchor', views: 900_000, creator: 'a', video_url: 'https://www.tiktok.com/@a/video/1', scope: 'category' },
  { text: 'Why does nobody own this?', type: 'question', views: 800_000, creator: 'b', video_url: 'https://www.tiktok.com/@b/video/2', scope: 'category' },
  { text: 'Another price one', type: 'price-anchor', views: 700_000, creator: 'c', video_url: null, scope: 'category' },
];

test('shortName keeps the lead phrase of a keyword-pile title', () => {
  assert.equal(shortName(product.title), 'GlowPro Cordless Vacuum');
  assert.equal(shortName(null), 'this product');
  assert.equal(shortName('[EPAIS Official Shop] Essential Eyelash Serum, 5ml'), 'Essential Eyelash Serum');
  assert.equal(shortName('\u3010Official\u3011 Cool Mug (Pack of 2)'), 'Cool Mug');
});

test('pickTypes follows the category order, one per type, then tops up', () => {
  const s = pickTypes(refs, 5);
  assert.deepEqual(s.slice(0, 2).map((x) => x.type), ['price-anchor', 'question']);
  assert.equal(s.length, 5);
  assert.equal(new Set(s.map((x) => x.type)).size, 5);
});

test('template script states only known facts', () => {
  const r = buildTemplateScript(product, refs, 30);
  assert.equal(r.mode, 'template');
  assert.equal(r.hooks.length, 5);
  assert.match(r.hooks[0].text, /\$89\.99.*\$49\.99/);
  const all = JSON.stringify(r);
  assert.match(all, /12\.4K sold on TikTok Shop/);
  assert.ok(!/\u2014/.test(all), 'no em dashes');
  assert.equal(r.script.beats[0].label, 'Hook');
  assert.equal(r.script.beats[r.script.beats.length - 1].label, 'Call to action');
  assert.ok(r.grounding.facts.includes('44% off'));
  assert.equal(r.grounding.references.length, 3);
});

test('no price, no sold count: nothing is invented', () => {
  const bare: ProductFacts = { ...product, price: null, original_price: null, discount_percent: null, sold_count: null, rating: null, review_count: null };
  const r = buildTemplateScript(bare, [], 15);
  const all = JSON.stringify(r);
  assert.ok(!/\$\d/.test(all));
  assert.ok(!/sold on TikTok/.test(all));
  assert.deepEqual(factLines(bare), ['Category: Home & Kitchen']);
  assert.equal(hookLine('social-proof', bare).includes('people have bought'), false);
});

test('length changes the number of beats', () => {
  const n = (l: 15 | 30 | 45) => buildTemplateScript(product, refs, l).script.beats.length;
  assert.ok(n(15) < n(30) && n(30) < n(45));
});

test('prompt carries the facts, the category hooks and the no-invention rule', () => {
  const p = buildPrompt(product, refs, 30, 'for busy parents');
  assert.match(p, /44% off/);
  assert.match(p, /I would never pay \$230/);
  assert.match(p, /Never invent/);
  assert.match(p, /busy parents/);
});

test('aiAvailable needs the flag AND gateway credentials', () => {
  assert.equal(aiAvailable({}), false);
  assert.equal(aiAvailable({ SCRIPTS_AI_ENABLED: '1' }), false);
  assert.equal(aiAvailable({ AI_GATEWAY_API_KEY: 'x' }), false);
  assert.equal(aiAvailable({ SCRIPTS_AI_ENABLED: '1', AI_GATEWAY_API_KEY: 'x' }), true);
  assert.equal(aiAvailable({ SCRIPTS_AI_ENABLED: '1', VERCEL_OIDC_TOKEN: 'x' }), true);
});

const goodModel = {
  hooks: [
    { text: 'Nobody told me about this vacuum \u2014 wow', type: 'secret', why: 'Discovery.' },
    { text: 'Two in one, forty four percent off', type: 'deal', why: 'Deal.' },
    { text: 'Why is my floor so clean?', type: 'bogus', why: 'Question.' },
  ],
  title: 'Vacuum',
  beats: [
    { time: '0-3s', label: 'Hook', voiceover: 'Hook line', shot: 'Face' },
    { time: '3-20s', label: 'Demo', voiceover: 'Demo line', shot: 'Floor' },
    { time: '20-30s', label: 'CTA', voiceover: 'Tap the cart', shot: 'Product' },
  ],
  cta: 'Tap the cart',
  shot_notes: ['Natural light', 'Captions on'],
};

test('model output is validated, cleaned and labelled ai', async () => {
  const r = await generateScript({ product, references: refs, length: 30, angle: null }, { ai: true, model: async () => goodModel });
  assert.equal(r.mode, 'ai');
  assert.ok(!/\u2014/.test(JSON.stringify(r)));
  assert.equal(r.hooks[2].type, 'other');
});

test('a model error or malformed output falls back to the template', async () => {
  const boom = await generateScript({ product, references: refs, length: 30, angle: null }, { ai: true, model: async () => { throw new Error('gateway down'); } });
  assert.equal(boom.mode, 'template');
  assert.equal(boom.fell_back, true);
  const bad = await generateScript({ product, references: refs, length: 30, angle: null }, { ai: true, model: async () => ({ hooks: [] }) });
  assert.equal(bad.mode, 'template');
});

test('flag off never calls the model', async () => {
  let called = false;
  const r = await generateScript({ product, references: refs, length: 30, angle: null }, { ai: false, model: async () => { called = true; return goodModel; } });
  assert.equal(r.mode, 'template');
  assert.equal(called, false);
});
