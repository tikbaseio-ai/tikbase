-- kalodata_cache: a private store for the daily Kalodata CSV pairs.
--
-- APPLIED to production (project ntapskfgodvynlfyulnv) on 2026-12-02 (UTC), with
-- 20 product and 10 creator rows loaded for 2026-12-01. The unique key was
-- widened to include window_key by 2026-12-04-kalodata-cache-window-key.sql.
-- The psql line below is how it was written to be run; kept for a rebuild.
--
--   psql "$SUPABASE_DB_POOLER_URL" -v ON_ERROR_STOP=1 \
--     -f migrations/manual/2026-12-01-kalodata-cache.sql
--
-- What it is. One row per entity per file date: the 20 products and the 10
-- visible creators in /workspace/kalodata-daily/YYYY-MM-DD-{products,creators}.csv,
-- loaded by pipeline/kalodata-import.js. Older dates are kept, so the table is
-- also a history of what Kalodata said each day.
--
-- What it is not. It is never joined into a measured table and no ranking,
-- snapshot or precompute reads it. Kalodata figures are modelled estimates
-- from a third party; the read layer (separate PR) may show one only where
-- TikBase has no figure of its own, labelled "Kalodata estimate" with the
-- source link. Public display carries the Kalodata terms-of-service risk
-- flagged in /workspace/tikbase-kalo-plan.md.
--
-- Every figure is stored twice: the text exactly as Kalodata rounded it
-- ("$11.07m", ">999.9%") and the number parsed from it. The parsed number is
-- only as precise as the rounding, so it is never an input to any sum.
--
-- Access. RLS on with no policy for anon or authenticated, and their grants
-- revoked: this is not a public data table. The API reads it with the service
-- role, the same pattern as data_freshness and creator_rankings.

begin;

create table if not exists kalodata_cache (
  id                    bigint generated always as identity primary key,
  entity_type           text        not null check (entity_type in ('product', 'creator')),
  source_date           date        not null,   -- the date in the CSV file name
  window_key            text        not null,   -- normalised, e.g. last_30d
  window_text           text,                   -- as Kalodata printed it
  rank                  integer     not null,
  kalodata_id           text        not null,   -- id taken from kalodata_url
  kalodata_url          text        not null,
  product_id            text,                   -- products.product_id when entity_type = 'product'
  name                  text,                   -- product title or creator display name
  handle                text,                   -- creator handle without the @
  price_text            text,
  price_min             numeric,
  price_max             numeric,
  revenue_text          text,
  revenue               numeric,
  units_text            text,
  units_sold            numeric,
  growth_text           text,                   -- product revenue growth, e.g. ">999.9%"
  growth                numeric,                -- fraction, 0.5 is +50%
  growth_capped         boolean     not null default false,  -- true for ">999.9%"
  commission_text       text,
  commission_rate       numeric,                -- fraction, 0.2 is 20%
  followers_text        text,
  followers             numeric,
  follower_change_text  text,                   -- creators only
  follower_change       numeric,
  category              text,
  fetched_at            timestamptz not null default now(),  -- when the importer wrote the row
  unique (entity_type, source_date, kalodata_id)
);

-- The read layer asks for the newest source_date per entity type.
create index if not exists kalodata_cache_entity_date_idx
  on kalodata_cache (entity_type, source_date desc, rank);

create index if not exists kalodata_cache_product_idx
  on kalodata_cache (product_id) where product_id is not null;

create index if not exists kalodata_cache_handle_idx
  on kalodata_cache (lower(handle)) where handle is not null;

alter table kalodata_cache enable row level security;

revoke all on table kalodata_cache from anon, authenticated, public;
grant all on table kalodata_cache to service_role;

commit;

-- Check after apply: RLS is on, there are no policies, and the table is empty.
select relrowsecurity as rls_on,
       (select count(*) from pg_policies where tablename = 'kalodata_cache') as policies,
       (select count(*) from kalodata_cache) as rows
from pg_class
where oid = 'public.kalodata_cache'::regclass;
