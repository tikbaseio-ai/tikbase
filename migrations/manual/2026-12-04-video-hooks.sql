-- Scripts: one row per captured video hook.
-- APPLIED 2026-12-04 to ntapskfgodvynlfyulnv.
--
-- Holds ONLY the hook line (the first ~3s of the spoken auto-caption) and its
-- tags, never the full transcript. status keeps misses so the capture job does
-- not refetch a video with no English captions every night.
-- RLS on, no policies: read and written with the service role only, like
-- kalodata_cache.
create table if not exists public.video_hooks (
  video_id          text primary key,
  product_id        text not null references public.products(product_id) on delete cascade,
  status            text not null default 'ok' check (status in ('ok', 'no_captions', 'unavailable')),
  hook_text         text,
  hook_end_seconds  numeric,
  hook_type         text,
  template          text,
  caption_source    text,
  duration_seconds  integer,
  view_count        bigint,
  like_count        bigint,
  comment_count     bigint,
  share_count       bigint,
  outlier_ratio     numeric,
  creator_key       text,
  author_name       text,
  video_url         text,
  posted_at         timestamptz,
  tag_version       text not null default 'rules-1',
  fetched_at        timestamptz not null default now(),
  check (status <> 'ok' or (hook_text is not null and hook_type is not null))
);

create index if not exists video_hooks_product_idx on public.video_hooks (product_id) where status = 'ok';
create index if not exists video_hooks_type_idx on public.video_hooks (hook_type) where status = 'ok';
create index if not exists video_hooks_fetched_idx on public.video_hooks (fetched_at);

alter table public.video_hooks enable row level security;
