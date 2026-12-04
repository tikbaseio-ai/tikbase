-- Scripts: candidate picker for pipeline/hooks-capture.ts. APPLIED 2026-12-04 to ntapskfgodvynlfyulnv.
--
-- Why an RPC: the same selection as a PostgREST embed (product_videos joined to
-- products, ordered by views) hit the REST statement timeout on 690k rows. In SQL
-- it filters by the niche's products first, takes one video per creator (the one
-- with the best views per day), skips videos already captured (or missed within
-- p_retry_days), and only then computes medians, for the survivors.
-- First version computed every creator's median up front: 23s on pet-products,
-- over the 8s REST timeout. This one is re-applied 2026-12-04.
create or replace function public.hook_capture_candidates(p_niche text, p_limit int default 40, p_retry_days int default 14)
returns table (
  video_id text, video_url text, product_id text, view_count bigint, like_count bigint,
  creator_key text, author_name text, posted timestamptz, outlier numeric
)
language sql stable
as $$
  with base as (
    select pv.video_id, pv.video_url, pv.product_id, pv.view_count, pv.like_count,
           pv.creator_key, pv.author_name, coalesce(pv.posted_at, pv.post_ts) as posted,
           pv.view_count / greatest(2, extract(epoch from now() - coalesce(pv.posted_at, pv.post_ts)) / 86400) as vpd
    from public.products p
    join public.product_videos pv on pv.product_id = p.product_id
    where p.niche_slug = p_niche
      and pv.video_id is not null and pv.creator_key is not null
      and pv.post_ts > now() - interval '365 days'
      and pv.view_count >= 5000
  ),
  one as (
    select distinct on (b.creator_key) b.* from base b order by b.creator_key, b.vpd desc
  ),
  fresh as (
    select o.* from one o
    where not exists (
      select 1 from public.video_hooks h
      where h.video_id = o.video_id
        and (h.status = 'ok' or h.fetched_at > now() - make_interval(days => p_retry_days))
    )
    order by o.vpd desc
    limit p_limit
  )
  -- The creator's median is computed ONLY for the p_limit survivors. Doing it for
  -- every creator in the niche scanned the whole product_videos table (23s).
  select f.video_id, f.video_url, f.product_id, f.view_count, f.like_count,
         f.creator_key, f.author_name, f.posted,
         case when med.c >= 3 and med.m > 0 then round((f.view_count / med.m)::numeric, 2) end
  from fresh f
  left join lateral (
    select count(*) as c, percentile_cont(0.5) within group (order by v.view_count) as m
    from public.product_videos v where v.creator_key = f.creator_key
  ) med on true
  order by f.vpd desc
$$;
revoke all on function public.hook_capture_candidates(text, int, int) from public, anon, authenticated;
