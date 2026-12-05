-- Price repair B (2026-12-04): stored price far BELOW the latest snapshot price.
--
-- Evidence: the snapshot price is TikTok's listed minimum SKU price. Seven live product pages
-- fetched Dec 4 matched the Dec 3 snapshot (12.63, 301.60, 205.40, 69.99, 300.00, and 8.26 vs 7.50
-- for a price that moved), while the stored price on the same rows read 1.40, 79.99, 30.00, 22.99,
-- 29.36 and 0.70, left over from older reads and an old shop-search parse.
--
-- Rules (no ScrapeCreators, no averaging of readings):
--   A. stored price not null, latest snapshot price in [1, 2000], and more than 3x the stored
--      price: use the snapshot price.
--   B. One product (1732293553906094315) has a null stored price and a junk latest snapshot
--      (9878.70, over 2000): use its last plausible snapshot (23.00; kalodata_cache rows say
--      22.89 to 23.75).
--   NOT touched: sub-$1 snapshots where the stored price is higher (the snapshot is the glitchy
--   reading, a live page showed 5.92 for a row stored at 4.94 with snapshot 0.49), commission_rate,
--   original_price, every other column.
--
-- Backup: products_backup_price_20261204b holds the full row before the edit. Restore with
--   update products p set sale_price = b.sale_price from products_backup_price_20261204b b
--   where b.product_id = p.product_id;
begin;

create table if not exists products_backup_price_20261204b (like products including defaults);
alter table products_backup_price_20261204b enable row level security;

create temp table _fix on commit drop as
with l as (
  select distinct on (product_id) product_id, sale_price as sp
  from product_snapshots where sale_price is not null
  order by product_id, snapshot_date desc
)
select p.product_id, l.sp as new_price
from products p join l using (product_id)
where p.sale_price is not null and l.sp between 1 and 2000 and l.sp > 3 * p.sale_price
union all
select p.product_id, 23.00
from products p
where p.product_id = '1732293553906094315' and p.sale_price is null;

insert into products_backup_price_20261204b
select p.* from products p
where p.product_id in (select product_id from _fix)
  and not exists (select 1 from products_backup_price_20261204b b where b.product_id = p.product_id);

update products p set sale_price = f.new_price
from _fix f
where f.product_id = p.product_id and p.sale_price is distinct from f.new_price;

commit;
