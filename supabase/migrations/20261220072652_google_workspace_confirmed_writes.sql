-- Write authorization remains separate from any existing read grant in both modes.
begin;
alter table public.vivian_google_calendar_owner
  add column grant_kind text not null default 'read' check (grant_kind in ('read','write')),
  drop constraint vivian_google_calendar_owner_pkey,
  add primary key (owner_id, oauth_mode, grant_kind);
alter table public.vivian_google_gmail_owner
  add column grant_kind text not null default 'read' check (grant_kind in ('read','write')),
  drop constraint vivian_google_gmail_owner_pkey,
  add primary key (owner_id, oauth_mode, grant_kind);

-- SHA-256 receipt digests only; no draft bodies, recipients, event payloads or Google tokens.
create table public.vivian_google_workspace_approvals (
  owner_id text not null check (owner_id ~ '^[A-Za-z0-9_-]{1,128}$'),
  product text not null check (product in ('calendar','gmail')),
  oauth_mode text not null check (oauth_mode in ('testing','personal')),
  id text not null unique check (id ~ '^[A-Za-z0-9_-]{43}$'),
  flow text not null check (flow ~ '^[A-Za-z0-9_-]{43}$'),
  receipt_hash text not null check (receipt_hash ~ '^[A-Za-z0-9_-]{43}$'),
  phase text not null check (phase in ('pending','running')),
  deadline bigint not null check (deadline > 0),
  primary key (owner_id, product, oauth_mode)
);
alter table public.vivian_google_workspace_approvals enable row level security;
revoke all on table public.vivian_google_workspace_approvals from public, anon, authenticated;
grant select, insert, update, delete on table public.vivian_google_workspace_approvals to service_role;
commit;