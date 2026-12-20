-- Owner-only OAuth vaults. Service-role ONLY, no public/browser policies.
begin;
create table public.vivian_google_calendar_owner (
  owner_id text not null check (owner_id ~ '^[A-Za-z0-9_-]{1,128}$'),
  oauth_mode text not null check (oauth_mode in ('testing','personal')),
  flow text not null unique check (flow ~ '^[A-Za-z0-9_-]{43}$'),
  version text not null check (version ~ '^[A-Za-z0-9_-]{43}$'),
  state_hash text unique check (state_hash ~ '^[A-Za-z0-9_-]{43}$'),
  browser_hash text check (browser_hash ~ '^[A-Za-z0-9_-]{43}$'),
  session_hash text check (session_hash ~ '^[A-Za-z0-9_-]{43}$'),
  phase text not null check (phase in ('pending','returned','claim','lease','refreshing')),
  deadline bigint,
  sealed text not null check (octet_length(sealed) between 1 and 32768),
  primary key (owner_id, oauth_mode),
  check (
    (phase in ('pending','returned','claim') and state_hash is not null and browser_hash is not null
      and session_hash is not null and deadline is not null and deadline > 0)
    or (phase = 'lease' and state_hash is null and browser_hash is null and session_hash is null and deadline is null)
    or (phase = 'refreshing' and state_hash is null and browser_hash is null and session_hash is null
      and deadline is not null and deadline > 0)
  )
);
create table public.vivian_google_gmail_owner (like public.vivian_google_calendar_owner including all);
alter table public.vivian_google_calendar_owner enable row level security;
alter table public.vivian_google_gmail_owner enable row level security;
revoke all on table public.vivian_google_calendar_owner, public.vivian_google_gmail_owner from public, anon, authenticated;
grant select, insert, update, delete on table public.vivian_google_calendar_owner, public.vivian_google_gmail_owner to service_role;
commit;