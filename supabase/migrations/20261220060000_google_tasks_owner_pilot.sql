-- Dedicated OAuth storage; never expose via browser roles. One row per configured owner.
begin;
create table public.vivian_google_tasks_pilot (
  owner_id text primary key,
  txn text not null unique,
  session_hash text not null,
  browser_hash text not null,
  phase text not null check (phase in ('pending','returned','claim','lease')),
  expires_at timestamptz not null,
  box text not null check (octet_length(box) <= 16384)
);
alter table public.vivian_google_tasks_pilot enable row level security;
revoke all on table public.vivian_google_tasks_pilot from public, anon, authenticated;
grant select, insert, update, delete on table public.vivian_google_tasks_pilot to service_role;
commit;
