// Ranking for Top Videos. Pure, so the same order comes out of the nightly
// precompute and the live fallback in api/top-videos.ts.
//
// Primary key: views per day = views / max(ageDays, 2). A raw-views sort
// rewards whichever video has had longest to pile up views, so a 90-day-old
// 3M-view video outranked yesterday's 2M-view one that is moving far faster.
// ageDays is the age of the VIDEO (now minus its snowflake post date), not the
// page timeframe: a 30-day window holds videos of every age within it, and
// dividing by 30 would flatter the newest ones. The floor of 2 days stops a
// video posted a few hours ago from dividing by ~0 and topping the list on a
// handful of early views.
//
// Tie-break 1: engagement rate = (likes + comments + shares) / views, using
// whichever of those fields are numeric on the row. product_videos stores
// view_count only today, so in practice this is null and ties fall to tie-break
// 2, raw view_count. Tie-break 3 is the video url, so the order is total and
// deterministic between runs.

const DAY_MS = 86400000;
export const MIN_AGE_DAYS = 2;

export function ageDays(postDate: Date, now: number): number {
  return Math.max(0, (now - postDate.getTime()) / DAY_MS);
}

export function viewsPerDay(views: number, age: number): number {
  return (views || 0) / Math.max(age, MIN_AGE_DAYS);
}

export function engagementRate(v: Record<string, any>): number | null {
  const views = Number(v.view_count);
  if (!(views > 0)) return null;
  let sum = 0;
  let seen = false;
  for (const k of ['like_count', 'comment_count', 'share_count']) {
    const x = v[k];
    if (typeof x === 'number' && Number.isFinite(x) && x >= 0) {
      sum += x;
      seen = true;
    }
  }
  return seen ? sum / views : null;
}

export interface RankedVideo {
  view_count: number;
  video_url?: string;
  viewsPerDay: number;
  engagementRate: number | null;
}

export function compareVideos(a: RankedVideo, b: RankedVideo): number {
  if (b.viewsPerDay !== a.viewsPerDay) return b.viewsPerDay - a.viewsPerDay;
  const ea = a.engagementRate ?? -1;
  const eb = b.engagementRate ?? -1;
  if (eb !== ea) return eb - ea;
  if ((b.view_count || 0) !== (a.view_count || 0)) return (b.view_count || 0) - (a.view_count || 0);
  return String(a.video_url ?? '').localeCompare(String(b.video_url ?? ''));
}

export function rankVideos<T extends RankedVideo>(rows: T[]): T[] {
  return [...rows].sort(compareVideos);
}
