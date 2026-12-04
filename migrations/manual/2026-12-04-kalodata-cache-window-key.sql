-- kalodata_cache: add window_key to the unique key, so one date can hold the
-- 30 day and the 7 day figures for the same product or creator.
--
-- APPLIED to production (project ntapskfgodvynlfyulnv) on 2026-12-04, before the
-- first 7 day rows were loaded. Safe to re-run: it only swaps the constraint.
--
-- Why. The daily import now also reads <date>-products-7d.csv and
-- <date>-creators-7d.csv. A product in both windows has the same
-- (entity_type, source_date, kalodata_id), so the old key would make the second
-- upsert overwrite the first. window_key (last_30d, last_7d) tells them apart.
-- Existing rows all have window_key last_30d, so none can violate the new key.
--
-- Readers (api/_lib/kalodata-store.ts, pipeline/kalo-calibrate.js) filter to
-- window_key = 'last_30d', so the 7 day rows never reach a page or a ratio.

begin;

alter table kalodata_cache
  drop constraint if exists kalodata_cache_entity_type_source_date_kalodata_id_key;

alter table kalodata_cache
  drop constraint if exists kalodata_cache_entity_window_date_id_key;

alter table kalodata_cache
  add constraint kalodata_cache_entity_window_date_id_key
  unique (entity_type, source_date, window_key, kalodata_id);

commit;

-- Check after apply: one unique constraint, on the four columns.
select conname, pg_get_constraintdef(oid) as def
from pg_constraint
where conrelid = 'public.kalodata_cache'::regclass and contype = 'u';
