-- product_revenue_30d: say how each 30-day figure was made.
--
-- Adds estimate_basis (measured | averaged | calibrated | heuristic) and
-- averaged_over_days (the N in "Averaged over N days", only with 'averaged').
-- refresh_product_revenue_30d() fills them from the same 30-day payload entry that
-- supplies est_revenue (the product's largest figure across niches); has_real_delta
-- keeps its bool_or meaning. product_detail() returns both in revenue30d.
--
-- Existing rows keep NULL for both until the next precompute run refreshes the
-- table; readers treat NULL as "unknown" and fall back to has_real_delta.
-- Backward compatible: nothing reads the new columns yet except product_detail.

begin;

alter table product_revenue_30d add column if not exists estimate_basis text;
alter table product_revenue_30d add column if not exists averaged_over_days integer;
alter table product_revenue_30d drop constraint if exists product_revenue_30d_estimate_basis_check;
alter table product_revenue_30d add constraint product_revenue_30d_estimate_basis_check
  check (estimate_basis is null or estimate_basis in ('measured','averaged','calibrated','heuristic'));

create or replace function refresh_product_revenue_30d()
returns integer
language plpgsql
set search_path = public, pg_temp
as $$
declare
  n integer;
begin
  -- `where true`: supautils blocks an unqualified DELETE for the PostgREST role.
  delete from product_revenue_30d where true;
  insert into product_revenue_30d (product_id, est_revenue, has_real_delta, estimate_basis, averaged_over_days)
  select distinct on (x.product_id)
    x.product_id,
    x.est,
    bool_or(x.hrd) over (partition by x.product_id),
    case
      when x.hrd then 'measured'
      when x.basis in ('measured','averaged','calibrated','heuristic') then x.basis
      else null
    end,
    case when x.basis = 'averaged' and not x.hrd and x.days > 0 then round(x.days)::int else null end
  from (
    select
      e->>'product_id' as product_id,
      (e->'metrics'->>'estRevenue')::numeric as est,
      coalesce((e->'metrics'->>'hasRealDelta')::boolean, false) as hrd,
      e->'metrics'->>'estimateBasis' as basis,
      nullif(e->'metrics'->>'averagedOverDays', '')::numeric as days
    from rankings_cache cr
    cross join lateral jsonb_array_elements(cr.payload) e
    where cr.cache_key like 'products:%:30'
      and e->>'product_id' is not null
  ) x
  order by x.product_id, x.est desc nulls last;
  get diagnostics n = row_count;
  return n;
end;
$$;

revoke all on function refresh_product_revenue_30d() from anon, authenticated;
grant execute on function refresh_product_revenue_30d() to service_role;

-- product_detail: same body as production, revenue30d gains the two fields.
create or replace function public.product_detail(p_product_id text, p_video_limit integer default 24, p_video_offset integer default 0)
returns jsonb
language sql
stable
set search_path to 'public', 'pg_temp'
as $function$
  with v as (
    select
      pv.video_id, pv.video_url, pv.creator_key, pv.author_name,
      coalesce(pv.view_count, 0) as view_count,
      coalesce(pv.like_count, 0) as like_count,
      pv.ad_label, pv.cover_image_url, pv.post_ts
    from product_videos pv
    where pv.product_id = p_product_id
  ),
  win as (
    select d.days,
           count(v.post_ts)::int as videos,
           count(distinct v.creator_key) filter (where v.creator_key is not null)::int as creators,
           coalesce(sum(v.view_count), 0)::bigint as views,
           count(*) filter (where v.ad_label ~* 'commission')::int as commissioned
    from (values (7), (30)) as d(days)
    -- LEFT JOIN + count(v.post_ts), never count(*): an empty window would
    -- otherwise report one video for its own all-NULL row.
    left join v on v.post_ts is not null
                and v.post_ts >= now() - make_interval(days => d.days)
                and v.post_ts <= now()
    group by d.days
  )
  select jsonb_build_object(
    'product', (
      select jsonb_build_object(
        'product_id', p.product_id, 'title', p.title, 'seller_name', p.seller_name,
        'seller_id', p.seller_id,
        'seller_tiktok_url', p.seller_tiktok_url, 'product_url', p.product_url,
        'niche_slug', p.niche_slug, 'niche_label', p.niche_label,
        'sale_price', p.sale_price, 'original_price', p.original_price,
        'sold_count', p.sold_count, 'stock_quantity', p.stock_quantity,
        'rating', p.rating, 'review_count', p.review_count, 'created_at', p.created_at)
      from products p where p.product_id = p_product_id
    ),
    'windows', (select jsonb_object_agg(win.days::text, jsonb_build_object(
        'videos', win.videos, 'creators', win.creators, 'views', win.views,
        'affiliateIntensity', case when win.videos > 0
          then round(win.commissioned::numeric / win.videos, 3) else null end)) from win),
    'revenue30d', (select jsonb_build_object('estRevenue', r.est_revenue, 'hasRealDelta', r.has_real_delta,
                                              'estimateBasis', r.estimate_basis,
                                              'averagedOverDays', r.averaged_over_days)
                   from product_revenue_30d r where r.product_id = p_product_id),
    'totals', (select jsonb_build_object(
        'videos', count(*), 'creators', count(distinct creator_key) filter (where creator_key is not null),
        'views', coalesce(sum(view_count), 0)::bigint) from v),
    'videos', coalesce((
      select jsonb_agg(jsonb_build_object(
        'video_id', t.video_id, 'video_url', t.video_url, 'creator_key', t.creator_key,
        'author_name', t.author_name, 'view_count', t.view_count, 'like_count', t.like_count,
        'ad_label', t.ad_label, 'posted_at', t.post_ts,
        'commissioned', t.ad_label ~* 'commission'))
      from (
        select * from v
        order by view_count desc, video_id
        limit greatest(1, least(p_video_limit, 60))
        offset greatest(0, p_video_offset)
      ) t
    ), '[]'::jsonb)
  );
$function$;

commit;

-- Check after apply:
--   select column_name from information_schema.columns where table_name = 'product_revenue_30d';
--   select refresh_product_revenue_30d();  -- run by the next precompute, not by hand
