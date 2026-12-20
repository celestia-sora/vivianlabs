begin;
-- Only Gmail gains a sending grant. Existing read/draft rows and Calendar stay unchanged.
alter table public.vivian_google_gmail_owner
  drop constraint vivian_google_gmail_owner_grant_kind_check,
  add constraint vivian_google_gmail_owner_grant_kind_check check (grant_kind in ('read','write','send'));

-- Cross-mode concurrency and outcome ledger. No mailbox data, provider continuation,
-- original message, recipient, tokens, or raw OAuth authorization scope are stored here.
create table public.vivian_google_gmail_send_approvals (
  owner_id text primary key check (owner_id ~ '^[A-Za-z0-9_-]{1,128}$'),
  oauth_mode text not null check (oauth_mode in ('testing','personal')),
  id text not null unique check (id ~ '^[A-Za-z0-9_-]{43}$'),
  flow text not null check (flow ~ '^[A-Za-z0-9_-]{43}$'),
  receipt_hash text not null check (receipt_hash ~ '^[A-Za-z0-9_-]{43}$'),
  phase text not null check (phase in ('review','starting','google','finishing','sent','denied','blocked','uncertain')),
  deadline bigint not null check (deadline > 0)
);
alter table public.vivian_google_gmail_send_approvals enable row level security;
revoke all on table public.vivian_google_gmail_send_approvals from public, anon, authenticated;
grant select, insert, update, delete on table public.vivian_google_gmail_send_approvals to service_role;
commit;
