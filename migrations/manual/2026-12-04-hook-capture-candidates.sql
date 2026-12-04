-- Scripts: candidate picker for pipeline/hooks-capture.ts. APPLIED 2026-12-04 to ntapskfgodvynlfyulnv.
--
-- Why an RPC: the same selection as a PostgREST embed (product_videos joined to
-- products, ordered by views) hit the REST statement timeout on 690k rows. In SQL
-- it filters by the niche's products first, takes one video per creator (the one
-- with the best views per day), computes each creator's median in one pass, and
-- skips videos already captured (or missed within p_retry_days).
create or replace function public.hook_capture_candidates(p_niche text, p_limit int default 40, p_retry_days int default 14)
returns table (
  video_id text, video_url text, product_id text, view_count bigint, like_count bigint,
  creator_key text, author_name text, posted timestamptz, outlier numeric
)
language sql stable
as $$
  with base as (
    select pv.video_id, pv.video_url, pv.product_id, pv.view_count, pv.like_count,
           pv.creator_key, pv.author_name, coalesce(pv.posted_at, pv.post_ts) as posted
    from public.products p
    join public.product_videos pv on pv.product_id = p.product_id
    where p.niche_slug = p_niche
      and pv.video_id is not null and pv.creator_key is not null
      and pv.post_ts > now() - interval '365 days'
      and pv.view_count >= 5000
  ),
  med as (
    select v.creator_key, percentile_cont(0.5) within group (order by v.view_count) as m, count(*) as c
    from public.product_videos v
    where v.creator_key in (select b.creator_key from base b)
    group by 1
  ),
  scored as (
    select b.*,
           case when med.c >= 3 and med.m > 0 then round((b.view_count / med.m)::numeric, 2) end as outlier,
           b.view_count / greatest(2, extract(epoch from now() - b.posted) / 86400) as vpd
    from base b left join med on med.creator_key = b.creator_key
  ),
  one as (
    select distinct on (s.creator_key) s.* from scored s order by s.creator_key, s.vpd desc
  )
  select o.video_id, o.video_url, o.product_id, o.view_count, o.like_count,
         o.creator_key, o.author_name, o.posted, o.outlier
  from one o
  where not exists (
    select 1 from public.video_hooks h
    where h.video_id = o.video_id
      and (h.status = 'ok' or h.fetched_at > now() - make_interval(days => p_retry_days))
  )
  order by o.vpd desc
  limit p_limit
$$;
revoke all on function public.hook_capture_candidates(text, int, int) from public, anon, authenticated;
