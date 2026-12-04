-- product_detail(): return the product's last measured date.
--
-- last_measured = products.last_snapshot_date (the pipeline's snapshot cursor), else
-- the newest product_snapshots.snapshot_date for the product, else null. Used by the
-- "last measured" chip on the product page. Additive: one new key in product.
-- The rest of the function is unchanged from production.

begin;

-- product_detail: same body as production (after 2026-12-04-revenue-estimate-basis), the
-- product object gains last_measured.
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
        'rating', p.rating, 'review_count', p.review_count, 'created_at', p.created_at,
        'last_measured', coalesce(p.last_snapshot_date,
          (select max(s.snapshot_date) from product_snapshots s where s.product_id = p.product_id)))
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
