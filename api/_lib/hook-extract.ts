// Pull the spoken hook (the first ~3 seconds) out of a video's auto-captions,
// tag its type by fixed rules, and blank it into a fill-in template.
//
// Pure code, no network and no model. Fixed-rule typing is deliberate: it is
// free, it is explainable ("tagged Price anchor because it names a dollar
// amount"), and the same text always gets the same tag. A model pass can
// refine it later without changing the stored shape.
//
// Only the hook line is ever kept. Full transcripts are not stored by this
// path (the Pro "study the script" panel keeps its own cache): republishing a
// whole caption track is a bigger claim than showing three seconds of it with a
// link back to the source.

export type Cue = { start: number; end: number; text: string };

export const HOOK_WINDOW_SECONDS = 3;
const MAX_HOOK_CHARS = 180;
// A cue that starts inside the window can run long (one 6s caption block). Do
// not let it drag the "first 3 seconds" out to the whole sentence.
const MAX_HOOK_END_SECONDS = 7;

function stampToSeconds(s: string): number {
  const m = /^(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})$/.exec(s.trim());
  if (!m) return NaN;
  const [, h, mi, se, ms] = m;
  return Number(h || 0) * 3600 + Number(mi) * 60 + Number(se) + Number(ms.padEnd(3, '0')) / 1000;
}

/** WebVTT to cues. Tolerates cue ids, settings after the arrow, and tags. */
export function parseVtt(vtt: string): Cue[] {
  const cues: Cue[] = [];
  const blocks = String(vtt || '').replace(/\r/g, '').split(/\n{2,}/);
  for (const block of blocks) {
    const lines = block.split('\n').filter((l) => l.trim() !== '');
    const at = lines.findIndex((l) => l.includes('-->'));
    if (at < 0) continue;
    const [a, rest] = lines[at].split('-->');
    const start = stampToSeconds(a);
    const end = stampToSeconds((rest || '').trim().split(/\s+/)[0] || '');
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    const text = lines
      .slice(at + 1)
      .join(' ')
      .replace(/<[^>]+>/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (text) cues.push({ start, end, text });
  }
  return cues.sort((x, y) => x.start - y.start);
}

export type ExtractedHook = { text: string; endSeconds: number };

/**
 * The cues that START inside the first HOOK_WINDOW_SECONDS, joined. Null when
 * the track has no speech that early (music-led openings), because an empty
 * hook is not a hook.
 */
export function extractHook(cues: Cue[], windowSeconds = HOOK_WINDOW_SECONDS): ExtractedHook | null {
  const early = cues.filter((c) => c.start < windowSeconds);
  if (early.length === 0) return null;
  let text = early.map((c) => c.text).join(' ').replace(/\s+/g, ' ').trim();
  if (text.length > MAX_HOOK_CHARS) {
    // Cut on a word boundary, never mid-word.
    text = text.slice(0, MAX_HOOK_CHARS).replace(/\s+\S*$/, '').trim() + '...';
  }
  const end = Math.min(early[early.length - 1].end, MAX_HOOK_END_SECONDS);
  if (text.replace(/[^a-z0-9]/gi, '').length < 6) return null;
  return { text, endSeconds: Math.round(end * 10) / 10 };
}

export const HOOK_TYPES = [
  'price-anchor',
  'question',
  'pov',
  'warning',
  'deal',
  'social-proof',
  'secret',
  'story',
  'list',
  'callout',
  'demo',
  'other',
] as const;
export type HookType = (typeof HOOK_TYPES)[number];

export const HOOK_TYPE_LABELS: Record<HookType, string> = {
  'price-anchor': 'Price anchor',
  question: 'Question',
  pov: 'POV',
  warning: 'Warning',
  deal: 'Deal reveal',
  'social-proof': 'Social proof',
  secret: 'Discovery',
  story: 'Story',
  list: 'Numbered list',
  callout: 'Call-out',
  demo: 'Show and tell',
  other: 'Other',
};

/** The reusable blank for each type, shown when a hook cannot be blanked itself. */
export const HOOK_FORMULAS: Record<HookType, string> = {
  'price-anchor': 'I would never pay [$X] for [product type]. But [this one] is [$Y].',
  question: 'Why does nobody talk about [product] when it [does the thing]?',
  pov: 'POV: you finally found [product] and [the problem is gone].',
  warning: "Stop buying [old way]. Here's what to get instead.",
  deal: '[Product] is [X% off] right now. Grab it before the deal ends.',
  'social-proof': '[N] people bought [product] this week, and this is why.',
  secret: 'I just found out [product] can [surprising thing].',
  story: 'I bought [product] [time ago] and I did not expect [result].',
  list: '[N] reasons [product] is worth it.',
  callout: 'If you [have the problem], you need [product].',
  demo: 'Watch what [product] does to [the problem].',
  other: '[Hook line about the result] with [product].',
};

// First match wins, so the order is the priority. A line that is both a
// question and names a price is a price anchor: the dollar figure is the part
// a copywriter would swap out.
const RULES: [HookType, RegExp][] = [
  ['pov', /^\s*pov\b/i],
  ['list', /^\s*(?:\d{1,2}|three|four|five|seven|ten)\s+(?:things|reasons|ways|tips|products|must|signs|hacks)\b/i],
  ['price-anchor', /(?:\$\s?\d|\b\d+\s?(?:dollars|bucks)\b|\bunder\s+\$?\d|\bfor (?:just|only)\s+\$?\d|\bnormally\s+(?:almost\s+)?\$?\d)/i],
  ['warning', /\b(?:stop|don'?t|do not|never|warning|before you buy|mistake|avoid|quit)\b/i],
  ['deal', /\b(?:sale|coupons?|discount|deal|% off|percent off|clearance|free shipping|marked down|on sale|price drop|what an offer|for that price|worth of products)\b|^\s*(?:you'?re getting|you'?re not just|not (?:just )?one)\b/i],
  ['social-proof', /\b(?:everyone|tiktok made me|went viral|sold out|best.?selling|bestseller|best seller|thousands|millions?|top.?rated|five stars?|reviews?|sold more than|have sold|has sold|viral)\b/i],
  ['secret', /\b(?:secret|nobody|no one|didn'?t know|found out|turns out|hack|trick|game.?changer|finally found|just discovered)\b/i],
  ['question', /\?|^\s*(?:why|what|how|who|where|when|did you|do you|have you|are you|is this|can you|would you)\b/i],
  ['callout', /^\s*(?:(?:okay|ok|hey|alright)[\s,]+)?(?:if you|if your|moms|ladies|girls|guys|anyone|calling all|this is why your|your (?:child|kid|toddler|dog|cat)|attention)\b/i],
  ['demo', /\b(?:watch|look at|let me show|show you|check this out|go like this|first thought)\b/i],
  ['story', /^\s*(?:(?:so|okay|ok|alright|oh|well|wow)[\s,.]+)?(?:i|i'm|i've|i'll|my|we|wife|husband|best advice|many people|there is this|this is literally)\b/i],
];

export function classifyHook(text: string): HookType {
  const t = String(text || '');
  for (const [type, re] of RULES) if (re.test(t)) return type;
  return 'other';
}

/**
 * Blank the swappable parts of a hook so it reads as a template: dollar
 * amounts, percentages and counts. Falls back to the type's formula when the
 * hook has nothing to blank (then "template" and "hook" would be the same).
 * Null for an untyped ("other") hook with nothing to blank: a generic
 * "[Hook line] with [product]" teaches nothing, so no template beats a hollow one.
 */
export function templateFor(text: string, type: HookType): string | null {
  let t = String(text || '').replace(/\.{3}$/, '');
  const blanked = t
    .replace(/\$\s?\d[\d,]*(?:\.\d+)?/g, '[$X]')
    .replace(/\b\d{1,3}(?:\.\d+)?\s?%/g, '[X%]')
    .replace(/\b\d[\d,]*\+?(?=\s+(?:people|reviews|sold|pieces|items|things|reasons|ways|tips|bucks|dollars)\b)/gi, '[N]');
  if (blanked !== t) return blanked;
  return type === 'other' ? null : HOOK_FORMULAS[type];
}

export type CaptionTrack = { url: string; language: string | null; source: string | null };

export type VideoPageFacts = {
  videoId: string;
  desc: string;
  durationSeconds: number | null;
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  language: string | null;
  captions: CaptionTrack | null;
};

const DATA_RE = /<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/;

function num(v: unknown): number | null {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : null;
}

/**
 * Facts out of a public video page: stats and the caption link. The link is
 * TikTok's own auto-caption (WebVTT, source "ASR"). English-only for now: the
 * hook typing rules are English, and a mistyped foreign hook is worse than none.
 */
export function parseVideoFacts(html: string): VideoPageFacts | null {
  const m = DATA_RE.exec(html);
  if (!m) return null;
  let item: any;
  try {
    item = JSON.parse(m[1])?.['__DEFAULT_SCOPE__']?.['webapp.video-detail']?.itemInfo?.itemStruct;
  } catch {
    return null;
  }
  if (!item || typeof item !== 'object' || typeof item.id !== 'string') return null;
  const stats = item.stats || {};
  const infos: any[] = Array.isArray(item.video?.subtitleInfos) ? item.video.subtitleInfos : [];
  const pick =
    infos.find((s) => /^en/i.test(String(s?.LanguageCodeName || '')) && s?.Format === 'webvtt') ||
    null;
  return {
    videoId: item.id,
    desc: typeof item.desc === 'string' ? item.desc : '',
    durationSeconds: num(item.video?.duration),
    views: num(stats.playCount),
    likes: num(stats.diggCount),
    comments: num(stats.commentCount),
    shares: num(stats.shareCount),
    language: typeof item.textLanguage === 'string' ? item.textLanguage : null,
    captions:
      pick && typeof pick.Url === 'string' && /^https:\/\//.test(pick.Url)
        ? { url: pick.Url, language: pick.LanguageCodeName ?? null, source: pick.Source ?? null }
        : null,
  };
}

export type HookScoreInput = {
  views: number;
  postedAt: Date | null;
  likes?: number | null;
  /** views / the creator's own median views. Null when unknown. */
  outlierRatio?: number | null;
  now?: number;
};

const DAY_MS = 86_400_000;

/**
 * One number to order hooks by: views per day (age floored at 2 days, as in
 * video-rank.ts) lifted by how far the video beat its creator's usual views and
 * by like rate. The multipliers are capped so one viral outlier cannot bury
 * every steady performer. Ranking is relative, the score has no unit.
 */
export function hookScore(i: HookScoreInput): number {
  const now = i.now ?? Date.now();
  const age = i.postedAt ? Math.max(2, (now - i.postedAt.getTime()) / DAY_MS) : 30;
  const perDay = (i.views || 0) / age;
  const outlier = Math.min(Math.max(i.outlierRatio ?? 1, 1), 5);
  const likeRate = i.views > 0 && i.likes != null ? Math.min(i.likes / i.views, 0.25) : 0;
  return perDay * (0.6 + 0.4 * Math.sqrt(outlier)) * (1 + 2 * likeRate);
}
