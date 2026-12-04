// Scripts: the hook library. Real spoken hooks (the first ~3 seconds) from top
// TikTok Shop videos, by category, each tied to the product it sold.
//
// Reads video_hooks (filled by pipeline/hooks-capture.ts). Free callers get the
// best FREE_HOOKS_PER_CATEGORY hooks of a category, Pro gets the library with
// type filters and paging. Tier comes from the bearer token only.
//
// A failed read is a 503, never an empty library.

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { resolveTier } from './_lib/resolve-tier.js';
import { getAdminClient, readHookRows, SCRIPT_NICHES } from './_lib/hook-store.js';
import { FREE_HOOKS_PER_CATEGORY, rankHookRows, sliceForCaller } from './_lib/scripts-library.js';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'method_not_allowed' });
  }
  const niche = String(req.query.niche || 'all');
  if (!SCRIPT_NICHES.has(niche)) return res.status(400).json({ error: 'unknown_niche' });

  let admin;
  try {
    admin = getAdminClient();
  } catch {
    return res.status(503).json({ error: 'unavailable' });
  }

  const tier = await resolveTier(req, admin);
  const isPaid = tier === 'paid';
  try {
    const { rows, updated } = await readHookRows(admin, niche);
    const ranked = rankHookRows(rows);
    const slice = sliceForCaller(ranked, {
      isPaid,
      type: typeof req.query.type === 'string' ? req.query.type : null,
      page: Number(req.query.page) || 1,
      limit: Number(req.query.limit) || undefined,
    });
    res.setHeader('Cache-Control', 'private, max-age=60');
    return res.json({
      niche,
      isPaid,
      free_limit: FREE_HOOKS_PER_CATEGORY,
      last_updated: updated,
      ...slice,
      // Views are measured counts from the video page; sales are the product's
      // lifetime sold count. Neither is a per-video sales figure.
      basis: { views: 'measured', sold_count: 'measured, lifetime' },
    });
  } catch (e: any) {
    console.error('scripts-hooks:', e?.message);
    return res.status(503).json({ error: 'unavailable', message: 'Could not load hooks. Try again shortly.' });
  }
}
