-- S3 one-time backfill (2026-12-04): raise products.sold_count to each product's newest
-- positive snapshot count, never lowering it. Same rule the nightly refresh now applies
-- (PR #94). No ScrapeCreators calls.
-- Backup: products_backup_soldcount_20261204 (full rows before the edit). Restore with
--   update products p set sold_count = b.sold_count from products_backup_soldcount_20261204 b
--   where b.product_id = p.product_id;
begin;
create table if not exists products_backup_soldcount_20261204 (like products including defaults);
alter table products_backup_soldcount_20261204 enable row level security;

create temp table _sc on commit drop as
select p.product_id, l.s
from products p
join (select distinct on (product_id) product_id, sold_count s from product_snapshots
      where sold_count > 0 order by product_id, snapshot_date desc) l using (product_id)
where l.s > coalesce(p.sold_count, 0);

insert into products_backup_soldcount_20261204
select p.* from products p
where p.product_id in (select product_id from _sc)
  and not exists (select 1 from products_backup_soldcount_20261204 b where b.product_id = p.product_id);

update products p set sold_count = f.s from _sc f
where f.product_id = p.product_id and f.s > coalesce(p.sold_count, 0);
commit;
