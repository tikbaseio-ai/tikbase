-- Deduplicate product_videos and stop duplicates coming back.
--
-- Why. 11,491 rows were extra copies of a (product_id, video id) pair. They came
-- from keyword and discover_videos rows inserted with video_id NULL (13,476 such
-- rows; nothing has inserted one since 2026-11-16), which the partial unique index
-- uq_product_videos_product_video (WHERE video_id IS NOT NULL) cannot see.
--
-- Steps (one transaction):
--   1. Key every row by coalesce(video_id, id parsed from video_url).
--   2. In each (product_id, key) group keep one row: has video_id first, then the
--      most complete (creator_key, posted_at, cover, author, like_count), then the
--      highest view_count, then the newest. Back every other row up to
--      product_videos_backup_20261204 (full rows, RLS on), then delete them.
--   3. Backfill video_id from the URL on every remaining NULL row that has one.
--      (61 keyword rows have no /video/<id> in the URL and stay NULL.)
--   5. The partial unique index becomes a full unique index on the same two columns
--      (uq_product_videos_product_video_full), a valid ON CONFLICT upsert key.
--   4. A BEFORE INSERT/UPDATE trigger fills video_id from video_url when it is
--      NULL, so the existing unique key (product_id, video_id) now covers every
--      row with a parseable URL, and a duplicate insert fails instead of landing.
--
-- Restore: insert into product_videos select * from product_videos_backup_20261204;
-- (drop the trigger first if the video_id values should stay as saved).
-- Rankings and creator counts read product_videos, so the next precompute run
-- picks up the corrected counts.

begin;

create table if not exists product_videos_backup_20261204 (like product_videos including defaults);
alter table product_videos_backup_20261204 enable row level security;
-- no policies: service_role only

create temp table _pv_losers on commit drop as
select id from (
  select id,
         row_number() over (
           partition by product_id, vid
           order by (video_id is not null) desc,
                    ((creator_key is not null)::int + (posted_at is not null)::int
                     + (cover_image_url is not null)::int + (author_name is not null)::int
                     + (like_count is not null)::int) desc,
                    view_count desc nulls last,
                    created_at desc nulls last,
                    id
         ) as rn
  from (
    select *, coalesce(video_id, substring(video_url from 'video/(\d+)')) as vid
    from product_videos
  ) k
  where vid is not null
) r
where rn > 1;

insert into product_videos_backup_20261204
select pv.* from product_videos pv
join _pv_losers l using (id)
where not exists (select 1 from product_videos_backup_20261204 b where b.id = pv.id);

delete from product_videos pv using _pv_losers l where pv.id = l.id;

update product_videos
set video_id = substring(video_url from 'video/(\d+)')
where video_id is null and video_url ~ 'video/\d+';

create or replace function product_videos_fill_video_id() returns trigger
language plpgsql as $$
begin
  if new.video_id is null and new.video_url is not null then
    new.video_id := substring(new.video_url from 'video/(\d+)');
  end if;
  return new;
end;
$$;

drop trigger if exists trg_product_videos_fill_video_id on product_videos;
create trigger trg_product_videos_fill_video_id
  before insert or update of video_url, video_id on product_videos
  for each row execute function product_videos_fill_video_id();

-- 5. Replace the partial unique index with a full one on the same columns. NULL
--    video_id values are still distinct, but ON CONFLICT (product_id, video_id)
--    can now target it, so writers may upsert on this key.
create unique index if not exists uq_product_videos_product_video_full
  on product_videos (product_id, video_id);
drop index if exists uq_product_videos_product_video;

commit;

-- Check after apply: no (product_id, video_id) pair twice; null video_id only on
-- the unparseable rows.
--   select count(*) from (select 1 from product_videos where video_id is not null
--     group by product_id, video_id having count(*) > 1) x;   -- 0
--   select count(*) from product_videos where video_id is null;  -- about 61
