import { authHeader } from '@/lib/supabase';

export type HookType =
  | 'price-anchor' | 'question' | 'pov' | 'warning' | 'deal'
  | 'social-proof' | 'secret' | 'story' | 'list' | 'callout' | 'demo' | 'other';

export interface HookCard {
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
}

export interface HooksResponse {
  niche: string;
  isPaid: boolean;
  free_limit: number;
  last_updated: string | null;
  hooks: HookCard[];
  total: number;
  page: number;
  limit: number;
  type_counts: Partial<Record<HookType, number>> | null;
}

export async function fetchHooks(niche: string, type: string | null, page: number): Promise<HooksResponse> {
  const params = new URLSearchParams({ niche, page: String(page) });
  if (type) params.set('type', type);
  const res = await fetch(`/api/scripts-hooks?${params}`, { headers: await authHeader() });
  if (!res.ok) throw new Error(`hooks ${res.status}`);
  return res.json();
}

export interface Beat { time: string; label: string; voiceover: string; shot: string }
export interface ScriptResponse {
  mode: 'template' | 'ai';
  length_seconds: number;
  hooks: { text: string; type: HookType; type_label: string; why: string; based_on: string | null }[];
  script: { title: string; beats: Beat[]; cta: string };
  shot_notes: string[];
  grounding: {
    facts: string[];
    references: { text: string; type: HookType; views: number | null; creator: string | null; video_url: string | null; scope: 'product' | 'category' }[];
  };
  product: { id: string; title: string };
  remaining_today: number;
}

export class ScriptError extends Error {
  constructor(public code: 'pro_required' | 'rate_limited' | 'daily_cap' | 'not_found' | 'unavailable', message: string) {
    super(message);
  }
}

export async function generateScriptFor(productId: string, length: 15 | 30 | 45, angle: string): Promise<ScriptResponse> {
  const res = await fetch('/api/scripts-generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await authHeader()) },
    body: JSON.stringify({ product_id: productId, length, angle: angle.trim() || undefined }),
  });
  if (res.ok) return res.json();
  const body = await res.json().catch(() => ({}));
  if (res.status === 403) throw new ScriptError('pro_required', body.message || 'The script writer is part of Pro.');
  if (res.status === 429) throw new ScriptError(body.error === 'daily_cap' ? 'daily_cap' : 'rate_limited', body.message || 'Try again soon.');
  if (res.status === 404) throw new ScriptError('not_found', 'We could not find that product.');
  throw new ScriptError('unavailable', body.message || 'Could not write the script. Try again shortly.');
}

/** The product page hands the writer a title it already has, so the writer does not refetch the whole product. */
export const SCRIPT_PRODUCT_KEY = 'scripts:product';
export const scriptsPath = (productId?: string) => (productId ? `/dashboard/scripts/${encodeURIComponent(productId)}` : '/dashboard/scripts');
