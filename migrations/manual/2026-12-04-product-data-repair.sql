-- Repair bad product titles, prices and niche labels.
--
-- Backup first: every row this script can change is copied to
-- products_backup_20261204 (full row, before any edit). Restore a column with
--   update products p set title = b.title from products_backup_20261204 b
--   where b.product_id = p.product_id;
--
-- What it fixes (counts from the audit queries on 2026-12-04):
--   titles  : HTML entities (&amp; &#39; &quot; &lt; &gt; &trade;) decoded, whitespace
--             runs collapsed, trimmed. Titles of 1 to 3 characters ("A", "top") are
--             left alone, there is nothing to repair them from.
--   prices  : only clearly corrupt values, nothing else is touched.
--             1. sale_price over 2000 and the latest snapshot price is in (0, 2000]:
--                use the snapshot price.
--             2. sale_price over 2000 and no usable snapshot price: set NULL
--                (shown as no price, the estimator already ignores it).
--             3. sale_price more than 3x the latest snapshot price and the snapshot
--                price is at least 1 and at most 2000: use the lower, the snapshot.
--             A stored price that is LOWER than the snapshot by more than 3x is kept.
--   niches  : niche_label rewritten to the one canonical label per niche_slug
--             ("Womens Wear", "womens wear" -> "Women's Wear"); and products filed
--             under the catch-all slug 'all' are moved to a real niche only when the
--             title clearly says which (keyword rules below), otherwise left as 'all'.
--
-- Mirrors pipeline/clean-fields.js, which keeps new rows clean from tonight.
-- Safe to re-run: the backup insert skips rows already saved, and every update only
-- touches rows that are still wrong.

begin;

create table if not exists products_backup_20261204 (like products including defaults);
alter table products_backup_20261204 enable row level security;
-- no policies: service_role only

create temp table _clean_title on commit drop as
select product_id,
       btrim(regexp_replace(
         replace(replace(replace(replace(replace(
           regexp_replace(title, '&trade;', E'\u2122', 'gi'),
           '&lt;', '<'), '&gt;', '>'), '&quot;', '"'), '&#39;', ''''), '&amp;', '&'),
         '\s+', ' ', 'g')) as new_title
from products
where title ~ '^\s|\s$|\s{2,}|[\n\t]|&(amp|lt|gt|quot|#39|trade);'
  and length(btrim(title)) >= 4;

create temp table _canon (slug text primary key, label text not null) on commit drop;
insert into _canon values
  ('gym-fitness','Gym & Fitness'), ('womens-wear','Women''s Wear'),
  ('accessories-jewelry','Accessories & Jewelry'), ('mens-wear','Men''s Wear'),
  ('tech-gadgets','Tech & Gadgets'), ('health-wellness','Health & Wellness'),
  ('pet-products','Pet Products'), ('beauty-skincare','Beauty & Skincare'),
  ('home-kitchen','Home & Kitchen'), ('toys-games','Toys & Games'),
  ('shoes-footwear','Shoes & Footwear'), ('baby-kids','Baby & Kids'),
  ('food-beverage','Food & Beverage'), ('fragrance','Fragrance & Perfume'),
  ('makeup','Makeup & Cosmetics'), ('mens-grooming','Men''s Grooming'),
  ('supplements','Supplements & Wellness'), ('haircare','Haircare'),
  ('collectibles','Collectibles & Trading Cards');

create temp table _snap on commit drop as
select distinct on (product_id) product_id, sale_price as sp
from product_snapshots
where sale_price is not null
order by product_id, snapshot_date desc;

create temp table _price_fix on commit drop as
select p.product_id,
       case
         when p.sale_price > 2000 and s.sp > 0 and s.sp <= 2000 then s.sp
         when p.sale_price > 2000 then null
         else s.sp
       end as new_price
from products p
left join _snap s using (product_id)
where p.sale_price > 2000
   or (s.sp >= 1 and s.sp <= 2000 and p.sale_price > s.sp * 3);

create temp table _niche_fix on commit drop as
select p.product_id, c.slug as new_slug, c.label as new_label
from products p
join lateral (
  select case
    when t ~ '(stanley|quencher|tumbler|\ymug\y|knife|garlic|shredder|tortilla|watermelon cutter|vegetable|sheets set|satin sheets|banner|lamp|\yvase\y|sofa|wall (art|home|decor)|wall$|side table|headboard|organizer|storage|bookshelf|dish soap|cleaning|scrubber|\ymop\y|vacuum|toilet|bathroom|tissue holder|olive tree|artificial|flower|eucalyptus|gallery wall|curtain|window|home decor|wooden home|home sign|clorox|car detailing|bamboo sheets|bedding)' then 'home-kitchen'
    when t ~ '(eyeshadow|palette|concealer|mascara|lipstick|blush)' then 'makeup'
    when t ~ '(hair (growth|essence|therapy|oil|stimulation)|castor oil|batana|stimuroller|micro-needle hair)' then 'haircare'
    when t ~ '(eye cream|night cream|cleanser|exosome|facial)' then 'beauty-skincare'
    when t ~ '(toothpaste|whitening|mouthwash|oral rinse)' then 'health-wellness'
    when t ~ '(softgels|beet root)' then 'supplements'
    when t ~ '(candy|gushiez|sour )' then 'food-beverage'
    when t ~ '(iphone|apple watch)' then 'tech-gadgets'
    when t ~ '(low top shoe|basketball shoe|sneaker)' then 'shoes-footwear'
    when t ~ '(stress ball|squishy)' then 'toys-games'
    when t ~ '(^|[^a-z])men.?s .*(pants|shorts|shirt|swim|trunks|short set)' then 'mens-wear'
    when t ~ '(backpack|luggage|duffle|handbag|\ybag\y|\ybags\y)' then 'accessories-jewelry'
    else null end as slug
  from (select lower(p.title) as t) q
) m on m.slug is not null
join _canon c on c.slug = m.slug
where p.niche_slug = 'all'
union all
select p.product_id, c.slug, c.label
from products p join _canon c on c.slug = p.niche_slug
where p.niche_slug <> 'all' and p.niche_label <> c.label;

-- Backup: every row about to change, once.
insert into products_backup_20261204
select p.* from products p
where p.product_id in (
  select product_id from _clean_title
  union select product_id from _price_fix
  union select product_id from _niche_fix
)
and not exists (select 1 from products_backup_20261204 b where b.product_id = p.product_id);

update products p set title = t.new_title
from _clean_title t
where t.product_id = p.product_id and t.new_title <> p.title and length(t.new_title) >= 4;

update products p set sale_price = f.new_price
from _price_fix f
where f.product_id = p.product_id and f.new_price is distinct from p.sale_price;

update products p set niche_slug = n.new_slug, niche_label = n.new_label
from _niche_fix n
where n.product_id = p.product_id
  and (p.niche_slug, p.niche_label) is distinct from (n.new_slug, n.new_label);

commit;
