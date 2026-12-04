-- Scripts: one row per generated script. APPLIED 2026-12-04 to ntapskfgodvynlfyulnv.
-- Backs the per-user daily cap in api/scripts-generate.ts (counted over a rolling
-- 24h, so it holds across serverless instances) and records how the writer is used.
-- No script text is stored. RLS on, no policies: service role only.
create table if not exists public.script_generations (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null,
  product_id     text not null,
  mode           text not null check (mode in ('template', 'ai')),
  length_seconds integer not null,
  created_at     timestamptz not null default now()
);
create index if not exists script_generations_user_idx on public.script_generations (user_id, created_at desc);
alter table public.script_generations enable row level security;
