// Script writer: hooks, a beat-by-beat script and shot notes for ONE product,
// grounded in what TikBase holds about it and in the top hooks of its category.
//
// Two engines behind one shape:
//   template  deterministic, free, always available. Built from the product's
//             facts and the category's best-performing hook TYPES.
//   ai        a language model through Vercel AI Gateway, behind
//             SCRIPTS_AI_ENABLED. Falls back to the template on any failure.
//
// Neither may invent a claim. The facts handed to either are the only facts
// they may state (price, discount, lifetime sold count, rating). Anything else a
// real script needs, the creator's own experience, is a [bracketed placeholder].

import { z } from 'zod';
import { HOOK_TYPE_LABELS, type HookType } from './hook-extract.js';

export type ProductFacts = {
  product_id: string;
  title: string;
  niche_label: string | null;
  niche_slug: string | null;
  price: number | null;
  original_price: number | null;
  discount_percent: number | null;
  sold_count: number | null;
  rating: number | null;
  review_count: number | null;
};

export type Reference = {
  text: string;
  type: HookType;
  views: number | null;
  creator: string | null;
  video_url: string | null;
  /** 'product' = a video of this product, 'category' = a top hook of its category. */
  scope: 'product' | 'category';
};

export type Beat = { time: string; label: string; voiceover: string; shot: string };
export type HookVariant = { text: string; type: HookType; type_label: string; why: string; based_on: string | null };
export type ScriptResult = {
  mode: 'template' | 'ai';
  length_seconds: number;
  hooks: HookVariant[];
  script: { title: string; beats: Beat[]; cta: string };
  shot_notes: string[];
  grounding: { facts: string[]; references: Reference[] };
};

export const LENGTHS = [15, 30, 45] as const;
export type Length = (typeof LENGTHS)[number];

const money = (n: number) => '$' + (n % 1 === 0 ? String(n) : n.toFixed(2));
const compact = (n: number) =>
  n >= 1_000_000 ? (n / 1_000_000).toFixed(1).replace(/\.0$/, '') + 'M' : n >= 1_000 ? (n / 1_000).toFixed(1).replace(/\.0$/, '') + 'K' : String(n);

/**
 * A speakable product name. Marketplace titles are keyword piles
 * ("Brand X Cordless Vacuum, 2 in 1, Strong Suction, Pet Hair, Black 2026"):
 * keep the lead phrase, drop the rest.
 */
export function shortName(title: string | null | undefined): string {
  // Sellers prefix titles with a shop tag, "[Brand Official Shop] ...", which nobody says out loud.
  const t = String(title || '')
    .replace(/\s+/g, ' ')
    .replace(/^(?:\s*(?:\[[^\]]*\]|\u3010[^\u3011]*\u3011|\([^)]*\))\s*)+/, '')
    .replace(/^\+?\s*free gift\b[^a-z0-9]*/i, '')
    .trim();
  if (!t) return 'this product';
  const lead = t.split(/\s[|\u2013\u2014-]\s|[,|(\[]/)[0].trim();
  const words = lead.split(' ').slice(0, 6).join(' ').replace(/[\s.:;]+$/, '');
  return words.length >= 3 ? words : t.split(' ').slice(0, 5).join(' ');
}

/** The fact lines both engines may rely on, and that the UI shows as the grounding. */
export function factLines(p: ProductFacts): string[] {
  const f: string[] = [];
  if (p.price != null) f.push(`Price ${money(p.price)}`);
  if (p.original_price != null && p.price != null && p.original_price > p.price) f.push(`Was ${money(p.original_price)}`);
  if (p.discount_percent != null && p.discount_percent > 0) f.push(`${p.discount_percent}% off`);
  if (p.sold_count != null && p.sold_count > 0) f.push(`${compact(p.sold_count)} sold on TikTok Shop (lifetime)`);
  if (p.rating != null && p.rating > 0) f.push(`Rated ${p.rating.toFixed(1)}${p.review_count ? ` from ${compact(p.review_count)} reviews` : ''}`);
  if (p.niche_label) f.push(`Category: ${p.niche_label}`);
  return f;
}

// Shot guidance by category. Generic where a category has none: a wrong
// specific tip is worse than a general one.
const NICHE_SHOTS: Record<string, string> = {
  'gym-fitness': 'Film it in use: a real rep, a real set. Show the fit or the feel in motion, not on a hanger.',
  'beauty-skincare': 'Close-up on skin in natural window light. Show texture on the back of your hand, then on your face.',
  makeup: 'Bare skin first, then the product going on. Natural light, no filter on the final look.',
  haircare: 'Show hair before, the routine, then hair after in the same light.',
  'home-kitchen': 'Show the mess or the problem first, then the product fixing it in one continuous take.',
  'pet-products': 'Let the pet react on camera. Their reaction is the proof.',
  'tech-gadgets': 'Hands-on demo in one take. Show the screen or the result, then the size next to your hand.',
  'mens-wear': 'Show the fit from the front and side, then a close-up of the fabric.',
  'womens-wear': 'Try-on in natural light. Show it moving, then the fabric and the fit detail.',
  'shoes-footwear': 'Feet-level shots walking, then a close-up of the sole and the stitching.',
  'baby-kids': 'Show the product in a real moment with the child, hands and product in frame, no staging.',
  'food-beverage': 'Show the pour, the bite or the first sip. Sound matters, keep the audio clean.',
  supplements: 'Show the product and how you use it. Do not film health claims; say your own routine.',
  'toys-games': 'Film the first reaction to opening or playing, not the unboxing alone.',
  fragrance: 'Show the bottle and the spritz, then say how it wears. Keep hands steady and the label readable.',
  'accessories-jewelry': 'Macro close-up in sunlight so it sparkles, then a worn shot at normal distance.',
  'mens-grooming': 'Show the routine in the mirror and the result in the same light.',
  collectibles: 'Show the item in hand, then the detail close-up. Hold on the best angle.',
};

const GENERAL_SHOTS = [
  'Vertical 9:16, phone steady or propped. Natural light facing a window.',
  'Captions on, burned in. Many people watch muted.',
  'Cut every 2 to 4 seconds. No dead air before the first word.',
  'Say the hook in the first second and put the same words on screen.',
  'Show the product in use before you show it on its own.',
  'Tag the product so the cart link is on the video.',
];

type Slot = { type: HookType; reference: Reference | null };

/** The category's best hook types in rank order, one per type, topped up from a fixed spread. */
export function pickTypes(references: Reference[], want = 5): Slot[] {
  const out: Slot[] = [];
  const seen = new Set<HookType>();
  for (const r of references) {
    if (seen.has(r.type) || r.type === 'other') continue;
    seen.add(r.type);
    out.push({ type: r.type, reference: r });
    if (out.length === want) return out;
  }
  for (const t of ['question', 'pov', 'secret', 'social-proof', 'callout', 'warning', 'demo', 'list', 'story'] as HookType[]) {
    if (out.length === want) break;
    if (!seen.has(t)) {
      seen.add(t);
      out.push({ type: t, reference: null });
    }
  }
  return out;
}

const WHY: Record<HookType, string> = {
  'price-anchor': 'Opens on a number, so the viewer instantly judges value.',
  question: 'A question the viewer wants answered keeps them for the next sentence.',
  pov: 'Puts the viewer inside the situation, which reads as a story, not an ad.',
  warning: 'A warning reads as advice, and people stop for advice.',
  deal: 'A live deal gives a reason to act now.',
  'social-proof': 'A crowd already bought it, so the risk feels lower.',
  secret: 'A discovery framing promises something the viewer did not know.',
  story: 'A personal story is the lowest-friction way to introduce a product.',
  list: 'A numbered promise sets a clear length, so people stay to the end.',
  callout: 'Naming who it is for makes the right viewer stop.',
  demo: 'Showing the result before explaining it earns the next ten seconds.',
  other: 'A direct statement of the result.',
};

/** A hook line from the product's facts, in the style of the given type. No invented claims. */
export function hookLine(type: HookType, p: ProductFacts): string {
  const name = shortName(p.title);
  const sold = p.sold_count && p.sold_count >= 500 ? compact(p.sold_count) : null;
  switch (type) {
    case 'price-anchor':
      if (p.original_price != null && p.price != null && p.original_price > p.price)
        return `${name} was ${money(p.original_price)}. Right now it is ${money(p.price)}.`;
      return p.price != null ? `${name} for ${money(p.price)}. Yes, really.` : `Here is what ${name} costs. You will not believe it.`;
    case 'deal':
      if (p.discount_percent && p.discount_percent > 0) return `${name} is ${p.discount_percent}% off right now. Grab it before the deal ends.`;
      return p.price != null ? `${name} is ${money(p.price)} on TikTok Shop right now. Grab it before that changes.` : `Check the price on ${name} before it changes.`;
    case 'social-proof':
      return sold ? `${sold} people have bought ${name}. Here is why.` : `Everyone keeps asking me about ${name}. Here is why.`;
    case 'question':
      return `Why is nobody talking about ${name}?`;
    case 'pov':
      return `POV: you finally found ${name} and [the problem] is gone.`;
    case 'warning':
      return `Stop scrolling if [the problem this fixes] is part of your day.`;
    case 'secret':
      return `I just found out about ${name} and I cannot go back.`;
    case 'story':
      return `I bought ${name} and I did not expect [your honest result].`;
    case 'list':
      return `3 reasons ${name} is worth it, and number 2 surprised me.`;
    case 'callout':
      return `If [the problem this fixes] sounds like you, watch this.`;
    case 'demo':
      return `Watch what ${name} does in about ten seconds.`;
    default:
      return `This is ${name}, and here is what it does for me.`;
  }
}

export function buildTemplateScript(p: ProductFacts, references: Reference[], length: Length): ScriptResult {
  const name = shortName(p.title);
  const slots = pickTypes(references, 5);
  const hooks: HookVariant[] = slots.map((s) => ({
    text: hookLine(s.type, p),
    type: s.type,
    type_label: HOOK_TYPE_LABELS[s.type],
    why: s.reference
      ? `${WHY[s.type]} ${HOOK_TYPE_LABELS[s.type]} hooks lead this category.`
      : WHY[s.type],
    based_on: s.reference?.video_url ?? null,
  }));

  const proof: string[] = [];
  if (p.sold_count && p.sold_count >= 500) proof.push(`${compact(p.sold_count)} sold on TikTok Shop`);
  if (p.rating && p.rating >= 4) proof.push(`rated ${p.rating.toFixed(1)}${p.review_count ? ` from ${compact(p.review_count)} reviews` : ''}`);
  const offer =
    p.discount_percent && p.discount_percent > 0 && p.price != null
      ? `It is ${money(p.price)} right now, ${p.discount_percent}% off.`
      : p.price != null
        ? `It is ${money(p.price)} on TikTok Shop.`
        : 'The price is on the product tag.';

  const beats: Beat[] = [
    { time: '0-3s', label: 'Hook', voiceover: hooks[0]?.text ?? hookLine('question', p), shot: 'Face to camera or product in hand. Same words on screen. Cut in on the first syllable.' },
    {
      time: length === 15 ? '3-9s' : '3-12s',
      label: 'Show it',
      voiceover: `[Say what you use ${name} for and what changed.] [One specific detail only you would know.]`,
      shot: NICHE_SHOTS[p.niche_slug || ''] || 'Show it in real use, one continuous take, then a close-up of the detail you mention.',
    },
  ];
  if (length >= 30) {
    beats.push({
      time: length === 30 ? '12-22s' : '12-30s',
      label: 'Proof',
      voiceover: proof.length ? `${proof.join(', and ')}. [Add what you noticed after using it.]` : '[Say what you noticed after using it, and who it is for.]',
      shot: 'Cut to a second angle or setting. Show the number on screen if you quote one.',
    });
  }
  if (length === 45) {
    beats.push({
      time: '30-38s',
      label: 'Objection',
      voiceover: '[Name the doubt people have, then answer it from your own use.]',
      shot: 'Talk straight to camera. One cutaway of the answer.',
    });
  }
  beats.push(
    {
      time: length === 15 ? '9-12s' : length === 30 ? '22-27s' : '38-42s',
      label: 'Offer',
      voiceover: offer,
      shot: 'Point to the cart tag on the video. Keep the product in frame.',
    },
    {
      time: length === 15 ? '12-15s' : length === 30 ? '27-30s' : '42-45s',
      label: 'Call to action',
      voiceover: `Tap the orange cart to get ${name}.`,
      shot: 'End on the product, hold half a second so it loops cleanly.',
    },
  );

  return {
    mode: 'template',
    length_seconds: length,
    hooks,
    script: { title: `${name}: ${length} second script`, beats, cta: `Tap the orange cart to get ${name}.` },
    shot_notes: [NICHE_SHOTS[p.niche_slug || ''], ...GENERAL_SHOTS].filter((x): x is string => !!x),
    grounding: { facts: factLines(p), references },
  };
}

// ---- AI engine -------------------------------------------------------------

export const AiOutput = z.object({
  hooks: z
    .array(z.object({ text: z.string().min(5).max(200), type: z.string(), why: z.string().max(220) }))
    .min(3)
    .max(6),
  title: z.string().max(120),
  beats: z
    .array(z.object({ time: z.string().max(16), label: z.string().max(30), voiceover: z.string().max(420), shot: z.string().max(300) }))
    .min(3)
    .max(8),
  cta: z.string().max(160),
  shot_notes: z.array(z.string().max(220)).min(2).max(8),
});

export function buildPrompt(p: ProductFacts, references: Reference[], length: Length, angle: string | null): string {
  const refs = references
    .slice(0, 8)
    .map((r, i) => `${i + 1}. [${HOOK_TYPE_LABELS[r.type]}${r.views ? `, ${compact(r.views)} views` : ''}${r.scope === 'product' ? ', this product' : ''}] "${r.text}"`)
    .join('\n');
  return [
    'You write short-form TikTok Shop affiliate scripts. Write for a creator who will film it themselves.',
    '',
    'FACTS you may state about the product (state nothing else as fact):',
    `Name: ${shortName(p.title)}`,
    ...factLines(p).map((l) => `- ${l}`),
    '',
    'HOOKS that are working in this category right now (study the pattern, do not copy the wording):',
    refs || '(none captured yet)',
    '',
    `Task: write 5 hook variants and one ${length}-second script with timed beats and a shot note per beat.`,
    angle ? `Creator angle: ${angle.slice(0, 200)}` : '',
    '',
    'Rules:',
    `- hook "type" must be one of: ${Object.keys(HOOK_TYPE_LABELS).join(', ')}.`,
    '- Never invent results, health claims, certifications, comparisons or numbers. Where the creator must give their own experience, write it as [bracketed placeholder].',
    '- Plain spoken English. No emojis. No em dashes. Short sentences.',
    '- The first beat is the hook and lasts about 3 seconds. The last beat is a call to action to tap the cart.',
    `- Total length about ${length} seconds.`,
  ]
    .filter((l) => l !== '')
    .join('\n');
}

const NO_EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/gu;
const clean = (s: string) => s.replace(NO_EMOJI, '').replace(/[\u2013\u2014]/g, ',').replace(/\s+/g, ' ').trim();

export function fromAiOutput(o: z.infer<typeof AiOutput>, p: ProductFacts, references: Reference[], length: Length): ScriptResult {
  const known = new Set(Object.keys(HOOK_TYPE_LABELS));
  const hooks = o.hooks.map((h): HookVariant => {
    const type = (known.has(h.type) ? h.type : 'other') as HookType;
    return { text: clean(h.text), type, type_label: HOOK_TYPE_LABELS[type], why: clean(h.why), based_on: null };
  });
  return {
    mode: 'ai',
    length_seconds: length,
    hooks,
    script: {
      title: clean(o.title),
      beats: o.beats.map((b) => ({ time: clean(b.time), label: clean(b.label), voiceover: clean(b.voiceover), shot: clean(b.shot) })),
      cta: clean(o.cta),
    },
    shot_notes: o.shot_notes.map(clean),
    grounding: { facts: factLines(p), references },
  };
}
