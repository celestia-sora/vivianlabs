-- The scheduler stores references only. Resetting companion_state resets this metadata too.
alter table public.messages add column if not exists removed boolean not null default false;
alter table public.companion_state
  add column if not exists sleep_at timestamptz,
  add column if not exists sleep_claimed_at timestamptz,
  add column if not exists followup_days integer not null default 1 check (followup_days in (0,1,7)),
  add column if not exists followup_at timestamptz,
  add column if not exists followup_message bigint,
  add column if not exists followup_after boolean not null default false,
  add column if not exists revision_at timestamptz;

create table public.memory_undo (
  user_key text primary key references public.companion_state(user_key) on delete cascade,
  expires_at timestamptz not null, snapshot jsonb not null
);
alter table public.memory_undo enable row level security;
revoke all on public.memory_undo from public,anon,authenticated;
grant all on public.memory_undo to service_role;

create function public.vivian_sleep_claim(p_limit int) returns table(owner_key text)
language sql set search_path = public, pg_temp as $$
  with ready as (
    select user_key from companion_state
    where coalesce(last_interaction_at,updated_at) < now()-interval '1 hour'
      and coalesce(sleep_at,'-infinity') < now()-interval '20 hours'
      and coalesce(sleep_claimed_at,'-infinity') < now()-interval '10 minutes'
    order by sleep_at nulls first, user_key limit least(20,greatest(1,p_limit)) for update skip locked
  )
  update companion_state c set sleep_claimed_at=now() from ready
  where c.user_key=ready.user_key returning c.user_key
$$;

-- Claim a single greeting atomically even if several devices open the app.
create function public.vivian_followup(p_owner text,p_id bigint,p_after boolean default false) returns boolean
language plpgsql set search_path = public, pg_temp as $$
begin
  update companion_state s set followup_at=now(),followup_message=p_id,followup_after=p_after
  where user_key=p_owner and followup_days>0 and (followup_message is distinct from p_id or (p_after and not followup_after))
    and (followup_at is null or followup_at < now()-make_interval(days=>followup_days))
    and exists (select 1 from messages m join conversations c on c.id=m.conversation_id
      where c.user_key=p_owner and m.id=p_id and m.role='user' and not m.removed);
  return found;
end $$;

-- Keep the original UUID occupied so a stale offline append cannot resurrect a removed turn.
create function public.vivian_revise(p_owner text,p_find text,p_new text,p_confirm text default null)
returns jsonb language plpgsql set search_path = public, pg_temp as $$
declare
  mids bigint[]; fids bigint[]; titles uuid[]; sources text[];
  snap jsonb; signature text; result jsonb; summary_hit boolean; is_forget boolean := p_new is null;
  pattern text; replacement text; n int;
begin
  if nullif(trim(p_owner),'') is null or length(trim(p_find)) not between 2 and 160 or p_find is null
    or (not is_forget and (length(trim(p_new)) not between 1 and 160 or p_new=p_find)) then
    raise exception 'invalid scope';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_owner,42));
  perform 1 from companion_state where user_key=p_owner for update;
  -- Escape literals before regex replacement, including backreferences in the replacement.
  pattern := regexp_replace(p_find, '([\\.\[\]{}()*+?^$|])', '\\\1','g');
  replacement := replace(p_new,chr(92),chr(92)||chr(92));
  select coalesce(array_agg(id),'{}') into titles from conversations
    where user_key=p_owner and strpos(lower(title),lower(p_find))>0;
  -- A fact can name a subject indirectly referenced in its original message.
  with recursive origins(id) as (
    select id from memories where user_key=p_owner and strpos(lower(memory),lower(p_find))>0
    union
    select b.id from origins r join memories a on a.id=r.id join memories b
      on (b.id in (a.supersedes_id,a.superseded_by) or a.id in (b.supersedes_id,b.superseded_by))
      where b.user_key=p_owner and a.user_key=p_owner
  ), linked as (
    select unnest(source_message_ids) source from memories where is_forget and user_key=p_owner and id in (select id from origins)
  ), turns as (
    select m.id,m.role,m.conversation_id,m.client_message_id,
      (m.client_message_id::text in (select source from linked) or strpos(lower(m.content),lower(p_find))>0 or exists (
        select 1 from jsonb_array_elements(m.dots) d where strpos(lower(d->>'topic'),lower(p_find))>0
      )) hit
    from messages m join conversations c on c.id=m.conversation_id where c.user_key=p_owner and not m.removed
  ), grouped as (
    select *, lag(hit and role='user') over(partition by conversation_id order by id) paired from turns
  )
  select coalesce(array_agg(id),'{}'), coalesce(array_agg(client_message_id::text),'{}') into mids,sources
  from grouped where hit or (is_forget and role='assistant' and paired);
  with recursive related(id) as (
    select id from memories where user_key=p_owner and
      (strpos(lower(memory),lower(p_find))>0 or source_message_ids && sources)
    union
    select b.id from related r join memories a on a.id=r.id join memories b
      on (b.id in (a.supersedes_id,a.superseded_by) or a.id in (b.supersedes_id,b.superseded_by))
      where b.user_key=p_owner and a.user_key=p_owner
  ) select coalesce(array_agg(id),'{}') into fids from related;
  select exists(select 1 from companion_state where user_key=p_owner
    and strpos(lower(concat_ws(' ',memory_summary,conversation_summary)),lower(p_find))>0) into summary_hit;
  n := cardinality(mids)+cardinality(fids)+cardinality(titles);
  if n=0 and not summary_hit then return '{"empty":true}'; end if;
  if p_confirm is not null then
    perform 1 from conversations where user_key=p_owner order by id for update;
    perform 1 from messages where id=any(mids) order by id for update;
    perform 1 from memories where user_key=p_owner and id=any(fids) order by id for update;
  end if;
  select jsonb_build_object(
    'messages',(select jsonb_agg(jsonb_build_object('id',id,'content',content,'dots',dots) order by id)
      from messages where id=any(mids)),
    'facts',(select jsonb_agg(jsonb_build_object('id',id,'memory',memory,'superseded',superseded) order by id)
      from memories where user_key=p_owner and id=any(fids)),
    'titles',(select jsonb_agg(jsonb_build_object('id',id,'title',title) order by id)
      from conversations where user_key=p_owner and id=any(titles)),
    'summary',(select jsonb_build_array(memory_summary,conversation_summary) from companion_state where user_key=p_owner)
  ) into snap;
  signature := md5(jsonb_build_array(p_owner,p_find,p_new,snap)::text);
  result := jsonb_build_object('messages',cardinality(mids),'facts',cardinality(fids),'titles',cardinality(titles),
    'token',signature,'examples',coalesce((select jsonb_agg(x.sample) from
      (select left(content,100) sample from messages where id=any(mids) order by id desc limit 3) x),'[]'));
  if p_confirm is null then return result; end if;
  if p_confirm <> signature then return '{"stale":true}'; end if;
  insert into companion_state(user_key) values(p_owner) on conflict do nothing;
  delete from memory_undo where user_key=p_owner;
  if not is_forget then
    -- Never retain a second copy of the account summaries.
    snap := snap - 'summary';
  end if;
  update messages m set removed=is_forget,
    content=case when is_forget then '[removed]' else regexp_replace(content,pattern,replacement,'gi') end,
    dots=case when is_forget then '[]'::jsonb else (
      select coalesce(jsonb_agg(jsonb_build_object('topic',regexp_replace(d->>'topic',pattern,replacement,'gi'),
        'quote',regexp_replace(d->>'quote',pattern,replacement,'gi'))),'[]'::jsonb)
      from jsonb_array_elements(m.dots) d) end
    where id=any(mids) and exists(select 1 from conversations c where c.id=m.conversation_id and c.user_key=p_owner);
  update conversations set title=case when is_forget then '…' else left(regexp_replace(title,pattern,replacement,'gi'),80) end
    where user_key=p_owner and id=any(titles);
  if is_forget then
    delete from memories where user_key=p_owner and id=any(fids);
  else
    -- Related assertions without a literal match need review, never invent a replacement for them.
    update memories set memory=regexp_replace(memory,pattern,replacement,'gi'),
      superseded=superseded or strpos(lower(memory),lower(p_find))=0,
      embedding=null,embedding_model=null,updated_at=now()
      where user_key=p_owner and id=any(fids);
  end if;
  if not is_forget then
    snap := snap || jsonb_build_object('revision',now());
    insert into memory_undo values(p_owner,now()+interval '10 minutes',snap);
  end if;
  update companion_state set memory_summary=null,conversation_summary='',revision_at=now(),
    updated_at=now(),followup_message=null where user_key=p_owner;
  return jsonb_build_object('ok',true,'removed',case when is_forget then sources else '{}'::text[] end,
    'titles',case when is_forget then titles else '{}'::uuid[] end);
end $$;

create function public.vivian_undo(p_owner text) returns boolean
language plpgsql set search_path = public, pg_temp as $$
declare snap jsonb;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_owner,42));
  delete from memory_undo where user_key=p_owner and expires_at>now() returning snapshot into snap;
  if snap is null then return false; end if;
  -- A later edit or deletion takes precedence over the old snapshot.
  if exists (
    select 1 from jsonb_to_recordset(nullif(snap->'facts','null')) x(id bigint)
    left join memories f on f.id=x.id and f.user_key=p_owner
    where f.id is null or f.updated_at is distinct from (snap->>'revision')::timestamptz
  ) then return false; end if;
  update messages m set content=x.content,dots=x.dots
    from jsonb_to_recordset(nullif(snap->'messages','null')) x(id bigint,content text,dots jsonb)
    where m.id=x.id and exists(select 1 from conversations c where c.id=m.conversation_id and c.user_key=p_owner);
  update conversations c set title=x.title from jsonb_to_recordset(nullif(snap->'titles','null')) x(id uuid,title text)
    where c.user_key=p_owner and c.id=x.id;
  update memories f set memory=x.memory,superseded=x.superseded,embedding=null,embedding_model=null,updated_at=now()
    from jsonb_to_recordset(nullif(snap->'facts','null')) x(id bigint,memory text,superseded boolean)
    where f.user_key=p_owner and f.id=x.id;
  update companion_state set memory_summary=null,conversation_summary='',revision_at=now(),updated_at=now() where user_key=p_owner;
  return true;
end $$;

revoke all on function public.vivian_revise(text,text,text,text), public.vivian_undo(text),
 public.vivian_sleep_claim(int),public.vivian_followup(text,bigint,boolean) from public,anon,authenticated;
grant execute on function public.vivian_revise(text,text,text,text),public.vivian_undo(text),
 public.vivian_sleep_claim(int),public.vivian_followup(text,bigint,boolean) to service_role;
