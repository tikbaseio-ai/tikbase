-- Fetch strategy Option A: tier state, snapshot source, video view history.
--
-- NOT YET APPLIED (written 2026-12-05; applied date goes here once it is run).
-- Apply by hand over the pooler:
--
--   psql "$SUPABASE_DB_POOLER_URL" -v ON_ERROR_STOP=1 \
--     -f migrations/manual/2026-12-05-fetch-strategy-tiers.sql
--
-- Idempotent: every statement is IF NOT EXISTS or guarded, so a second run
-- changes nothing. Run it without wrapping it in a transaction (the two
-- CONCURRENTLY indexes cannot run inside one). If an index build is
-- interrupted, drop the INVALID index it leaves and run the file again.
--
-- The pipeline does not need this to run. pipeline/fetch-io.js probes for each
-- column and table once per run and carries on without whatever is missing:
--   - no tier columns      -> tiers follow rank alone, no demotion hysteresis,
--                             nothing persisted
--   - no snapshots.source  -> readings are not labelled, and a T1 product is
--                             read even if a free search reading landed today
--   - no video_view_snapshots -> no view history is kept
-- Applying it turns each of those on at the next run.
--
-- Additive only. Nothing here rewrites an existing row: the new product columns
-- are nullable, and product_snapshots.source is a constant default, which
-- Postgres 11+ stores in the catalog without a table rewrite.

-- 1. Tier state, one row per product (spec section 3.3 hysteresis).
alter table public.products add column if not exists fetch_tier       text;
alter table public.products add column if not exists tier_since       date;
alter table public.products add column if not exists tier_below_runs  smallint not null default 0;
alter table public.products add column if not exists last_demoted_at  date;
-- The day the state was last evaluated. A second run on the same day must not
-- count as another consecutive run below the cutoff.
alter table public.products add column if not exists tier_checked_on  date;

do $$
begin
  alter table public.products
    add constraint products_fetch_tier_check check (fetch_tier in ('T1', 'T2', 'T3', 'T4'));
exception when duplicate_object then
  null;
end
$$;

-- 2. Where a reading came from. 'detail' is the product-detail call (and every
-- row written before this column existed); 'search' is a free shop-search hit;
-- 'shop_products' is reserved for the seller-batch read, which is not built.
alter table public.product_snapshots add column if not exists source text default 'detail';

do $$
begin
  alter table public.product_snapshots
    add constraint product_snapshots_source_check
    check (source in ('detail', 'search', 'shop_products')) not valid;
exception when duplicate_object then
  null;
end
$$;

-- 3. Video view history: one row per video per day it was seen with a count.
-- Window views can then be measured as a delta instead of "lifetime views of
-- videos posted in the window". Service role only, like video_hooks and
-- kalodata_cache: RLS on, no policies, no grants to the public roles.
create table if not exists public.video_view_snapshots (
  video_id       text   not null,
  snapshot_date  date   not null,
  view_count     bigint not null check (view_count >= 0),
  primary key (video_id, snapshot_date)
);

alter table public.video_view_snapshots enable row level security;
revoke all on table public.video_view_snapshots from anon, authenticated, public;
grant all on table public.video_view_snapshots to service_role;

-- 4. Indexes.
-- The scheduler's candidate read pages the last 60 days of snapshots in
-- (snapshot_date, product_id) order, one index range scan per page.
create index concurrently if not exists product_snapshots_date_product_idx
  on public.product_snapshots (snapshot_date, product_id);

-- Tier membership counts and the head-product pick.
create index concurrently if not exists products_fetch_tier_idx
  on public.products (fetch_tier)
  where sold_count > 0 and price_unavailable is not true;

-- Reading a day's view history, and pruning old days.
create index if not exists video_view_snapshots_date_idx
  on public.video_view_snapshots (snapshot_date);

-- 5. Verify. Expect after the first tiered run: T1 about 1,000, T2 about 2,000
-- (more with the new-product floor), T3 about 13,500, T4 the rest.
select
  count(*) filter (where fetch_tier = 'T1') as t1,
  count(*) filter (where fetch_tier = 'T2') as t2,
  count(*) filter (where fetch_tier = 'T3') as t3,
  count(*) filter (where fetch_tier = 'T4') as t4,
  count(*) filter (where fetch_tier is null and sold_count > 0) as untiered
from public.products;
