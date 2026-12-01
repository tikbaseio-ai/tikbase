-- TikBase production RLS + search_path hardening
--
-- Applied to production on 2026-12-01 (project ntapskfgodvynlfyulnv) as
-- migration rls_hardening_2026_12_01. Additive: enables RLS with no
-- anon/authenticated policies on six public tables (service_role bypasses
-- RLS), revokes leftover table grants from anon / authenticated / PUBLIC
-- (including TRUNCATE), and sets a fixed search_path on 26 application
-- functions. None of those functions are SECURITY DEFINER. Revert SQL is
-- the inverse of this file (disable RLS, restore anon/authenticated ALL
-- on public.creators only, RESET search_path on the functions).
--
-- Why this is safe for the app
--   client/ never calls supabase.from(...). The browser client only uses the
--   anon key for auth (client/src/lib/supabaseAuth.ts). Every data path goes
--   through api/ with the service role.
--
--   psql "$SUPABASE_DB_POOLER_URL" -v ON_ERROR_STOP=1 \
--     -f migrations/manual/2026-12-01-rls-hardening.sql

begin;

alter table public.creators enable row level security;
alter table public.creator_rankings enable row level security;
alter table public.search_misses enable row level security;
alter table public.product_revenue_30d enable row level security;
alter table public.video_transcripts enable row level security;
alter table public.transcript_spend enable row level security;

revoke all on table public.creators from anon, authenticated, public;
revoke all on table public.creator_rankings from anon, authenticated, public;
revoke all on table public.search_misses from anon, authenticated, public;
revoke all on table public.product_revenue_30d from anon, authenticated, public;
revoke all on table public.video_transcripts from anon, authenticated, public;
revoke all on table public.transcript_spend from anon, authenticated, public;

-- Keep service_role able to read and write. In Supabase it bypasses RLS
-- anyway; the grants make that explicit for roles that do not bypass.
grant all on table public.creators to service_role;
grant all on table public.creator_rankings to service_role;
grant all on table public.search_misses to service_role;
grant all on table public.product_revenue_30d to service_role;
grant all on table public.video_transcripts to service_role;
grant all on table public.transcript_spend to service_role;

alter function public.backfill_video_ids_from_url(integer) set search_path = public, pg_temp;
alter function public.brand_id_for_name(text) set search_path = public, pg_temp;
alter function public.brand_products(text, integer, integer) set search_path = public, pg_temp;
alter function public.brand_profile(text) set search_path = public, pg_temp;
alter function public.creator_gmv(text, integer) set search_path = public, pg_temp;
alter function public.creator_products(text, integer, integer) set search_path = public, pg_temp;
alter function public.creator_profile(text) set search_path = public, pg_temp;
alter function public.product_affiliate_all_time(text[]) set search_path = public, pg_temp;
alter function public.product_detail(text, integer, integer) set search_path = public, pg_temp;
alter function public.product_snapshot_bounds(text[], integer[]) set search_path = public, pg_temp;
alter function public.product_sold_series(text[], integer) set search_path = public, pg_temp;
alter function public.product_top_creators(text, integer) set search_path = public, pg_temp;
alter function public.product_top_videos(text[], integer) set search_path = public, pg_temp;
alter function public.product_view_stats(integer, text[]) set search_path = public, pg_temp;
alter function public.product_window_stats(integer, text[]) set search_path = public, pg_temp;
alter function public.rankings_member_ages(text[]) set search_path = public, pg_temp;
alter function public.refresh_creator_counts(text, integer) set search_path = public, pg_temp;
alter function public.refresh_product_revenue_30d() set search_path = public, pg_temp;
alter function public.search_brands(text, integer) set search_path = public, pg_temp;
alter function public.search_brands_prefix(text, integer) set search_path = public, pg_temp;
alter function public.search_creators(text, integer) set search_path = public, pg_temp;
alter function public.search_products(text, integer) set search_path = public, pg_temp;
alter function public.transcript_note_unrefunded() set search_path = public, pg_temp;
alter function public.transcript_reconcile_spend() set search_path = public, pg_temp;
alter function public.transcript_refund() set search_path = public, pg_temp;
alter function public.transcript_try_spend(integer) set search_path = public, pg_temp;

commit;
