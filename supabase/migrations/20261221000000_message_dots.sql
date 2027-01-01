-- NULL permits classification. An empty array is an explicit opt-out.
alter table public.messages add column if not exists dots jsonb
  check (dots is null or (jsonb_typeof(dots) = 'array' and jsonb_array_length(dots) <= 6));

alter table public.memories add column if not exists pinned boolean not null default false;
