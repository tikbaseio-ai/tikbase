-- Per-bucket calibration ratios for the sales estimate (api/_lib/estimator-calibration.ts).
-- Written nightly by pipeline/fit-estimator-calibration.ts. Holds ratios only: no reference
-- rows, no product ids. Read by the service role only (RLS on, no policies).
create table if not exists public.estimator_calibration (
  key         text primary key,
  window_days integer not null,
  basis_band  text not null check (basis_band in ('avg_short','avg_long','modeled')),
  category    text,
  price_band  text,
  ratio       numeric not null check (ratio > 0 and ratio <= 10),
  n           integer not null,
  min_raw     numeric not null,
  fit_date    date not null,
  fitted_at   timestamptz not null default now()
);
alter table public.estimator_calibration enable row level security;
