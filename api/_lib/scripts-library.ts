// Ranking and gating for the Scripts hook library. Pure, so the endpoint and the
// tests share one answer to "which hooks does this caller get".
import { HOOK_TYPES, HOOK_TYPE_LABELS, hookScore, type HookType } from './hook-extract.js';

/** Free callers see the best hooks of the category, this many. Pro sees all. */
export const FREE_HOOKS_PER_CATEGORY = 3;
export const PAGE_SIZE = 24;

export type HookRow = {
  video_id: string;
  product_id: string;
  hook_text: string;
  hook_end_seconds: number | null;
  hook_type: string;
  template: string | null;
  view_count: number | null;
  like_count: number | null;
  outlier_ratio: number | null;
  creator_key: string | null;
  author_name: string | null;
  video_url: string | null;
  posted_at: string | null;
  duration_seconds: number | null;
  fetched_at?: string | null;
  products?: {
    title: string | null;
    niche_slug: string | null;
    sale_price: number | null;
    sold_count: number | null;
  } | null;
};

export type HookCard = {
  id: string;
  text: string;
  end_seconds: number | null;
  type: HookType;
  type_label: string;
  template: string | null;
  views: number | null;
  likes: number | null;
  outlier_ratio: number | null;
  posted_at: string | null;
  creator: { key: string | null; name: string | null };
  video_url: string | null;
  product: { id: string; title: string | null; price: number | null; sold_count: number | null };
};

function asType(t: string): HookType {
  return (HOOK_TYPES as readonly string[]).includes(t) ? (t as HookType) : 'other';
}

function normalise(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9 ]+/g, '').replace(/\s+/g, ' ').trim();
}

/**
 * Best first. The same hook line used on several videos counts once (the
 * strongest copy), because a library that shows one line five times is five
 * rows of the same advice.
 */
export function rankHookRows(rows: HookRow[], now: number = Date.now()): HookRow[] {
  const scored = rows
    .filter((r) => r.hook_text && r.hook_text.trim())
    .map((r) => ({
      r,
      s: hookScore({
        views: Number(r.view_count) || 0,
        postedAt: r.posted_at ? new Date(r.posted_at) : null,
        likes: r.like_count == null ? null : Number(r.like_count),
        outlierRatio: r.outlier_ratio == null ? null : Number(r.outlier_ratio),
        now,
      }),
    }))
    .sort((a, b) => b.s - a.s || String(a.r.video_id).localeCompare(String(b.r.video_id)));
  const seen = new Set<string>();
  const out: HookRow[] = [];
  for (const { r } of scored) {
    const k = normalise(r.hook_text);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(r);
  }
  return out;
}

export function toCard(r: HookRow): HookCard {
  const type = asType(r.hook_type);
  return {
    id: r.video_id,
    text: r.hook_text,
    end_seconds: r.hook_end_seconds == null ? null : Number(r.hook_end_seconds),
    type,
    type_label: HOOK_TYPE_LABELS[type],
    template: r.template,
    views: r.view_count == null ? null : Number(r.view_count),
    likes: r.like_count == null ? null : Number(r.like_count),
    outlier_ratio: r.outlier_ratio == null ? null : Number(r.outlier_ratio),
    posted_at: r.posted_at,
    creator: { key: r.creator_key, name: r.author_name },
    video_url: r.video_url,
    product: {
      id: r.product_id,
      title: r.products?.title ?? null,
      price: r.products?.sale_price == null ? null : Number(r.products.sale_price),
      sold_count: r.products?.sold_count == null ? null : Number(r.products.sold_count),
    },
  };
}

export type Slice = {
  hooks: HookCard[];
  /** Hooks that match, before paging. For a free caller this is the whole category, so the upsell can say how many are behind the gate. */
  total: number;
  page: number;
  limit: number;
  type_counts: Partial<Record<HookType, number>> | null;
};

/**
 * Cut the free slice FIRST, then apply nothing else to it: a free caller's
 * ?type= or ?page= must not widen or reorder what they get (same rule as
 * rankForCaller in top-products). Pro filters by type, then pages.
 */
export function sliceForCaller(
  ranked: HookRow[],
  opts: { isPaid: boolean; type?: string | null; page?: number; limit?: number },
): Slice {
  if (!opts.isPaid) {
    return {
      hooks: ranked.slice(0, FREE_HOOKS_PER_CATEGORY).map(toCard),
      total: ranked.length,
      page: 1,
      limit: FREE_HOOKS_PER_CATEGORY,
      type_counts: null,
    };
  }
  const counts: Partial<Record<HookType, number>> = {};
  for (const r of ranked) {
    const t = asType(r.hook_type);
    counts[t] = (counts[t] || 0) + 1;
  }
  const wanted = opts.type && (HOOK_TYPES as readonly string[]).includes(opts.type) ? opts.type : null;
  const filtered = wanted ? ranked.filter((r) => asType(r.hook_type) === wanted) : ranked;
  const limit = Math.min(Math.max(Math.floor(opts.limit || PAGE_SIZE), 1), 50);
  const page = Math.max(Math.floor(opts.page || 1), 1);
  return {
    hooks: filtered.slice((page - 1) * limit, page * limit).map(toCard),
    total: filtered.length,
    page,
    limit,
    type_counts: counts,
  };
}
