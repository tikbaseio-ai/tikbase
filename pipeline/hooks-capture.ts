/**
 * hooks-capture.ts
 *
 * Fills `video_hooks`: for each niche, takes the strongest recent videos in
 * product_videos, reads each public TikTok video page, pulls the spoken
 * auto-caption, keeps the first ~3 seconds as the hook, and tags it by fixed
 * rules (api/_lib/hook-extract.ts).
 *
 * NO ScrapeCreators calls and no credits: the public video page embeds the
 * caption link (same page api/_lib/tiktok-page.ts already reads for images).
 * Throttled to one page every 2 seconds. A blocked IP shows up as a rising
 * "unavailable" share; the run aborts when the first 15 pages all fail so a
 * bad runner does not write a wall of misses.
 *
 * Usage:
 *   tsx --env-file=.env pipeline/hooks-capture.ts                          # all niches, 40 each
 *   tsx --env-file=.env pipeline/hooks-capture.ts --niche=gym-fitness --per=40
 *   tsx --env-file=.env pipeline/hooks-capture.ts --dry-run                # fetch and print, write nothing
 *
 * Needs the video_hooks table (migrations/manual/2026-12-04-video-hooks.sql).
 */
import { createClient } from '@supabase/supabase-js';
import {
  classifyHook,
  extractHook,
  parseVideoFacts,
  parseVtt,
  templateFor,
} from '../api/_lib/hook-extract.js';
import { videoIdFromUrl } from '../api/_lib/tiktok-page.js';

const NICHES = [
  'beauty-skincare', 'gym-fitness', 'health-wellness', 'mens-wear', 'womens-wear',
  'tech-gadgets', 'pet-products', 'home-kitchen', 'food-beverage', 'shoes-footwear',
  'accessories-jewelry', 'baby-kids', 'toys-games', 'fragrance', 'makeup',
  'supplements', 'mens-grooming', 'haircare', 'collectibles',
];
const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const THROTTLE_MS = 2000;
const RETRY_MISSES_AFTER_DAYS = 14;

const flag = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) || '';
const dryRun = process.argv.includes('--dry-run');
const onlyNiche = NICHES.includes(flag('niche')) ? flag('niche') : null;
const perNiche = Number(flag('per')) || 40;

const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error('Missing required env vars: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY');
  process.exit(1);
}
const supabase = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Cand = {
  video_url: string;
  video_id: string;
  product_id: string;
  view_count: number;
  like_count: number | null;
  creator_key: string | null;
  author_name: string | null;
  posted: Date | null;
  outlier: number | null;
};

// Selection happens in SQL (migrations/manual/2026-12-04-hook-capture-candidates.sql):
// the same query as a PostgREST embed over product_videos hit the REST statement
// timeout. It already skips videos captured, or missed within the retry window.
async function candidates(niche: string): Promise<Cand[]> {
  const { data, error } = await supabase.rpc('hook_capture_candidates', {
    p_niche: niche,
    p_limit: perNiche,
    p_retry_days: RETRY_MISSES_AFTER_DAYS,
  });
  if (error) throw new Error(`candidates ${niche}: ${error.message}`);
  return ((data as any[]) || []).map((r) => ({
    video_url: r.video_url,
    video_id: r.video_id || videoIdFromUrl(r.video_url),
    product_id: r.product_id,
    view_count: Number(r.view_count) || 0,
    like_count: r.like_count == null ? null : Number(r.like_count),
    creator_key: r.creator_key,
    author_name: r.author_name,
    posted: r.posted ? new Date(r.posted) : null,
    outlier: r.outlier == null ? null : Number(r.outlier),
  }));
}

let attempted = 0;
let failedEarly = 0;

async function fetchPage(videoId: string): Promise<string | null> {
  try {
    const res = await fetch(`https://www.tiktok.com/@t/video/${videoId}`, {
      headers: { 'user-agent': UA, accept: 'text/html', 'accept-language': 'en-US,en;q=0.9' },
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

async function captureOne(c: Cand) {
  const base = {
    video_id: c.video_id,
    product_id: c.product_id,
    creator_key: c.creator_key,
    author_name: c.author_name,
    video_url: c.video_url,
    posted_at: c.posted ? c.posted.toISOString() : null,
    fetched_at: new Date().toISOString(),
  };
  attempted++;
  const html = await fetchPage(c.video_id);
  const facts = html ? parseVideoFacts(html) : null;
  if (!facts) {
    if (attempted <= 15) failedEarly++;
    return { ...base, status: 'unavailable' as const };
  }
  if (!facts.captions) return { ...base, status: 'no_captions' as const, view_count: facts.views, like_count: facts.likes };
  let vtt: string | null = null;
  try {
    const r = await fetch(facts.captions.url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(12_000) });
    if (r.ok) vtt = await r.text();
  } catch { /* fall through to no_captions */ }
  const hook = vtt ? extractHook(parseVtt(vtt)) : null;
  const views = facts.views ?? c.view_count;
  if (!hook) return { ...base, status: 'no_captions' as const, view_count: views, like_count: facts.likes };
  const type = classifyHook(hook.text);
  return {
    ...base,
    status: 'ok' as const,
    hook_text: hook.text,
    hook_end_seconds: hook.endSeconds,
    hook_type: type,
    template: templateFor(hook.text, type),
    caption_source: facts.captions.source,
    duration_seconds: facts.durationSeconds,
    view_count: views,
    like_count: facts.likes,
    comment_count: facts.comments,
    share_count: facts.shares,
    outlier_ratio: c.outlier,
    tag_version: 'rules-2',
  };
}

async function main() {
  const niches = onlyNiche ? [onlyNiche] : NICHES;
  const tally = { ok: 0, no_captions: 0, unavailable: 0 };
  for (const niche of niches) {
    const todo = await candidates(niche);
    console.log(`${niche}: ${todo.length} new candidates`);
    for (const c of todo) {
      const row = await captureOne(c);
      tally[row.status]++;
      if (dryRun) console.log(JSON.stringify(row));
      else {
        const { error } = await supabase.from('video_hooks').upsert(row, { onConflict: 'video_id' });
        if (error) throw new Error(`upsert ${c.video_id}: ${error.message}`);
      }
      if (attempted === 15 && failedEarly === 15) {
        console.error('First 15 pages all failed: this IP looks blocked. Aborting without more writes.');
        process.exit(2);
      }
      await sleep(THROTTLE_MS);
    }
  }
  console.log(`done ok=${tally.ok} no_captions=${tally.no_captions} unavailable=${tally.unavailable}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
