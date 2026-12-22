-- Lumina AI — replies that finish on the server.
--
-- Before this, a chat reply lived only in the connection between the app
-- and /api/chat: closing the app, locking the phone or losing the network
-- lost it. With this table the server writes each reply down as it is
-- made, so it carries on after the app is gone, and whichever device opens
-- the chat next picks the finished text up from here.
--
--   * The app makes the id (a random uuid) before it sends the message.
--     Sending the same id twice never makes a second reply or a second
--     charge, so an app that isn't sure its message arrived can just send
--     it again.
--   * lumina_reply_start() checks the daily limit, the number of replies
--     already running and the id in one transaction, and spends the usage.
--   * The function writing a reply holds it through run_id and beats every
--     few seconds. If it dies, the every-minute tick (/api/tasks/tick)
--     takes the reply over with a new run_id, at most twice; the old
--     function, if it was only slow, is told to stop.
--   * A reply that fails without any text gives its usage back, once.
--   * Replies are kept 14 days, or 1 day once an app has shown them. The
--     chat itself lives in lumina_conversations as before.
--
-- Written by the backend with the service key. A user can read their own
-- replies, ask to stop one, and mark them as shown. Nothing else.
--
-- Run this whole file once in Supabase → SQL Editor, after
-- *_lumina_usage*.sql, *_lumina_tasks.sql and *_lumina_conversations.sql. Safe to run again. Until it
-- is run, chat works exactly as before.

create table if not exists public.lumina_replies (
  id              uuid primary key,
  user_id         uuid not null references auth.users (id) on delete cascade,
  app             text not null default 'chat' check (app in ('chat', 'bot')),
  conversation_id text check (conversation_id is null or char_length(conversation_id) between 1 and 100),
  title           text check (title is null or char_length(title) <= 120),
  model           text not null check (char_length(model) between 1 and 64),
  status          text not null default 'running' check (status in ('running', 'done', 'failed', 'stopped')),
  content         text not null default '' check (char_length(content) <= 400000),
  reasoning       text not null default '' check (char_length(reasoning) <= 400000),
  meta            jsonb not null default '{}'::jsonb check (pg_column_size(meta) < 20000),
  error           text check (error is null or char_length(error) <= 500),
  error_code      text check (error_code is null or char_length(error_code) <= 40),
  -- what the backend needs to carry on if its function dies; cleared when
  -- the reply ends. Null when it can't be repeated (large photos, or
  -- connectors were on, so a tool may already have changed something).
  request         jsonb check (request is null or octet_length(request::text) <= 1500000),
  stop            boolean not null default false,
  cost            integer not null default 0,
  day             date not null default ((now() at time zone 'utc')::date),
  refunded        boolean not null default false,
  attempts        integer not null default 1,
  run_id          uuid not null default gen_random_uuid(),
  beat_at         timestamptz not null default now(),
  created_at      timestamptz not null default now(),
  finished_at     timestamptz,
  seen_at         timestamptz,
  notified_at     timestamptz
);
create index if not exists lumina_replies_user on public.lumina_replies (user_id, created_at desc);
create index if not exists lumina_replies_running on public.lumina_replies (beat_at) where status = 'running';
create index if not exists lumina_replies_unseen on public.lumina_replies (finished_at)
  where status <> 'running' and seen_at is null and notified_at is null;

alter table public.lumina_replies enable row level security;
drop policy if exists "read own replies" on public.lumina_replies;
create policy "read own replies" on public.lumina_replies
  for select to authenticated using (user_id = (select auth.uid()));

-- users read the reply, not the bookkeeping
revoke all on public.lumina_replies from public, anon, authenticated;
grant select (id, user_id, app, conversation_id, title, model, status, content, reasoning, meta,
              error, error_code, created_at, finished_at, seen_at)
  on public.lumina_replies to authenticated;
grant all on public.lumina_replies to service_role;

-- ---------------------------------------------------------------- start
-- -> { state: "new", run, used } | { state: "exists", status }
--    | { state: "limit", used } | { state: "busy", active }
-- Like /api/chat, a message is allowed while any budget was left before it.
-- A null p_limit means no daily limit.

create or replace function public.lumina_reply_start(
  p_id uuid, p_user uuid, p_app text, p_conversation text, p_title text, p_model text,
  p_request jsonb, p_cost integer, p_limit integer, p_max_active integer
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  amount integer := greatest(1, least(coalesce(p_cost, 1), 20));
  today date := (now() at time zone 'utc')::date;
  mine public.lumina_replies;
  active integer;
  before integer;
  run uuid := gen_random_uuid();
begin
  -- one start at a time per user, so parallel sends can't slip past a cap
  perform pg_advisory_xact_lock(hashtextextended('lumina_reply:' || p_user::text, 0));

  select * into mine from public.lumina_replies where id = p_id;
  if found then
    -- someone else's id is answered like an unknown failure, never read
    if mine.user_id <> p_user then return jsonb_build_object('state', 'exists', 'status', 'failed'); end if;
    return jsonb_build_object('state', 'exists', 'status', mine.status);
  end if;

  select count(*) into active from public.lumina_replies
   where user_id = p_user and status = 'running' and beat_at > now() - interval '10 minutes';
  if active >= greatest(1, coalesce(p_max_active, 3)) then
    return jsonb_build_object('state', 'busy', 'active', active);
  end if;

  select messages into before from public.lumina_usage where user_id = p_user and day = today for update;
  before := coalesce(before, 0);
  if p_limit is not null and before >= p_limit then
    return jsonb_build_object('state', 'limit', 'used', before);
  end if;
  insert into public.lumina_usage (user_id, day, messages) values (p_user, today, amount)
  on conflict (user_id, day) do update set messages = public.lumina_usage.messages + amount
  returning messages into before;

  insert into public.lumina_replies (id, user_id, app, conversation_id, title, model, request, cost, day, run_id)
  values (p_id, p_user, coalesce(p_app, 'chat'), p_conversation, left(p_title, 120), p_model, p_request, amount, today, run);
  return jsonb_build_object('state', 'new', 'run', run, 'used', before);
end;
$$;

-- a reply that uses connectors spends again for each extra round
create or replace function public.lumina_reply_charge(p_id uuid, p_run uuid, p_cost integer)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  amount integer := greatest(1, least(coalesce(p_cost, 1), 20));
  r public.lumina_replies;
  total integer;
begin
  update public.lumina_replies set cost = cost + amount
   where id = p_id and run_id = p_run and status = 'running' returning * into r;
  if not found then return null; end if;
  insert into public.lumina_usage (user_id, day, messages) values (r.user_id, r.day, amount)
  on conflict (user_id, day) do update set messages = public.lumina_usage.messages + amount
  returning messages into total;
  return total;
end;
$$;

-- ---------------------------------------------------------------- writing
-- Saves what has been written so far and says whether to carry on:
-- "go", "stop" (the user pressed Stop) or "lost" (deleted, or another
-- function took this reply over).
create or replace function public.lumina_reply_beat(
  p_id uuid, p_run uuid, p_content text, p_reasoning text, p_meta jsonb
) returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  stopping boolean;
begin
  update public.lumina_replies
     set beat_at = now(),
         content = left(coalesce(p_content, content), 400000),
         reasoning = left(coalesce(p_reasoning, reasoning), 400000),
         meta = coalesce(p_meta, meta)
   where id = p_id and run_id = p_run and status = 'running'
  returning stop into stopping;
  if not found then return 'lost'; end if;
  return case when stopping then 'stop' else 'go' end;
end;
$$;

-- Ends a reply. With p_refund, everything it cost goes back, once.
create or replace function public.lumina_reply_finish(
  p_id uuid, p_run uuid, p_status text, p_content text, p_reasoning text, p_meta jsonb,
  p_error text, p_code text, p_refund boolean
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.lumina_replies;
begin
  update public.lumina_replies
     set status = p_status,
         content = left(coalesce(p_content, content), 400000),
         reasoning = left(coalesce(p_reasoning, reasoning), 400000),
         meta = coalesce(p_meta, meta),
         error = left(p_error, 500), error_code = left(p_code, 40),
         refunded = coalesce(p_refund, false),
         request = null, beat_at = now(), finished_at = now()
   where id = p_id and run_id = p_run and status = 'running'
  returning * into r;
  if not found then return false; end if;
  if r.refunded then
    update public.lumina_usage set messages = greatest(0, messages - r.cost)
     where user_id = r.user_id and day = r.day;
  end if;
  return true;
end;
$$;

-- Hands a reply back to the tick, to be carried on by another function.
create or replace function public.lumina_reply_release(
  p_id uuid, p_run uuid, p_content text, p_reasoning text, p_meta jsonb
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.lumina_replies
     set content = left(coalesce(p_content, content), 400000),
         reasoning = left(coalesce(p_reasoning, reasoning), 400000),
         meta = coalesce(p_meta, meta),
         beat_at = now() - interval '1 hour'
   where id = p_id and run_id = p_run and status = 'running';
  return found;
end;
$$;

-- ---------------------------------------------------------------- the tick
-- Replies whose function stopped beating: each gets a new run_id and is
-- returned to be carried on. Two ticks never get the same one.
create or replace function public.lumina_replies_claim(lim integer default 4, stale_s integer default 45, max_attempts integer default 3)
returns setof public.lumina_replies
language sql
security definer
set search_path = ''
as $$
  with due as (
    select id from public.lumina_replies
     where status = 'running' and not stop and request is not null and attempts < max_attempts
       and beat_at < now() - make_interval(secs => greatest(20, stale_s))
     order by created_at
     limit greatest(1, least(lim, 20))
     for update skip locked
  )
  update public.lumina_replies r
     set attempts = r.attempts + 1, run_id = gen_random_uuid(), beat_at = now()
    from due
   where r.id = due.id
  returning r.*;
$$;

-- The dead ones that can't be carried on end here. With some text they are
-- kept as finished but cut off; with none they fail and are refunded.
create or replace function public.lumina_replies_expire(stale_s integer default 45, max_attempts integer default 3)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.lumina_replies;
  n integer := 0;
begin
  for r in
    select * from public.lumina_replies
     where status = 'running'
       and beat_at < now() - make_interval(secs => greatest(20, stale_s))
       and (stop or request is null or attempts >= max_attempts)
     for update skip locked
  loop
    update public.lumina_replies
       set status = case when r.stop then 'stopped' when r.content <> '' then 'done' else 'failed' end,
           meta = case when r.content <> '' and not r.stop then r.meta || '{"cut": true}'::jsonb else r.meta end,
           error = case when r.stop or r.content <> '' then null
                        else 'Lumina was interrupted before it could answer. This message didn''t use any of your limit.' end,
           error_code = case when r.stop or r.content <> '' then null else 'interrupted' end,
           refunded = (not r.stop and r.content = ''),
           request = null, finished_at = now()
     where id = r.id;
    if not r.stop and r.content = '' then
      update public.lumina_usage set messages = greatest(0, messages - r.cost)
       where user_id = r.user_id and day = r.day;
    end if;
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- Finished replies no app has shown yet, each returned once: these get a
-- notification. p_id asks about a single reply.
create or replace function public.lumina_replies_to_notify(after_s integer default 15, p_id uuid default null)
returns setof public.lumina_replies
language sql
security definer
set search_path = ''
as $$
  with due as (
    select id from public.lumina_replies
     where status in ('done', 'failed') and seen_at is null and notified_at is null
       and finished_at < now() - make_interval(secs => greatest(0, after_s))
       and finished_at > now() - interval '1 day'
       and (p_id is null or id = p_id)
     order by finished_at
     limit 50
     for update skip locked
  )
  update public.lumina_replies r set notified_at = now() from due where r.id = due.id returning r.*;
$$;

create or replace function public.lumina_replies_tidy()
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.lumina_replies
   where status <> 'running'
     and (created_at < now() - interval '14 days' or seen_at < now() - interval '1 day');
$$;

-- ---------------------------------------------------------------- the user
-- Stop: the function writing the reply sees it at its next beat (about 2 s).
-- If nothing is writing it any more, it ends right here.
create or replace function public.lumina_reply_stop(p_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.lumina_replies;
begin
  update public.lumina_replies
     set stop = true,
         status = case when beat_at < now() - interval '45 seconds' then 'stopped' else status end,
         finished_at = case when beat_at < now() - interval '45 seconds' then now() else finished_at end,
         request = case when beat_at < now() - interval '45 seconds' then null else request end,
         seen_at = now()
   where id = p_id and user_id = auth.uid() and status = 'running'
  returning * into r;
  if found then return r.status; end if;
  return (select status from public.lumina_replies where id = p_id and user_id = auth.uid());
end;
$$;

-- An app has shown these: no notification, and they can be tidied away.
create or replace function public.lumina_replies_seen(p_ids uuid[])
returns void
language sql
security definer
set search_path = ''
as $$
  update public.lumina_replies set seen_at = now()
   where id = any (p_ids[1:200]) and user_id = auth.uid() and seen_at is null and status <> 'running';
$$;

-- Deleting a chat deletes the replies kept for it too.
create or replace function public.lumina_replies_forget_chat()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.lumina_replies where user_id = new.user_id and conversation_id = new.id;
  return null;
end;
$$;
revoke all on function public.lumina_replies_forget_chat() from public, anon, authenticated;
drop trigger if exists lumina_replies_forget_chat on public.lumina_conversations;
create trigger lumina_replies_forget_chat
  after insert or update on public.lumina_conversations
  for each row when (new.deleted) execute function public.lumina_replies_forget_chat();

do $$
declare
  f text;
begin
  foreach f in array array[
    'lumina_reply_start(uuid, uuid, text, text, text, text, jsonb, integer, integer, integer)',
    'lumina_reply_charge(uuid, uuid, integer)',
    'lumina_reply_beat(uuid, uuid, text, text, jsonb)',
    'lumina_reply_finish(uuid, uuid, text, text, text, jsonb, text, text, boolean)',
    'lumina_reply_release(uuid, uuid, text, text, jsonb)',
    'lumina_replies_claim(integer, integer, integer)',
    'lumina_replies_expire(integer, integer)',
    'lumina_replies_to_notify(integer, uuid)',
    'lumina_replies_tidy()'
  ] loop
    execute 'revoke all on function public.' || f || ' from public, anon, authenticated';
    execute 'grant execute on function public.' || f || ' to service_role';
  end loop;
end;
$$;
revoke all on function public.lumina_reply_stop(uuid) from public, anon;
revoke all on function public.lumina_replies_seen(uuid[]) from public, anon;
grant execute on function public.lumina_reply_stop(uuid) to authenticated;
grant execute on function public.lumina_replies_seen(uuid[]) to authenticated;

-- ---------------------------------------------------------------- iPhone push
-- The same table as *_lumina_jobs.sql, for whichever runs first, plus the
-- app each token belongs to: both iPhone apps can now register.
create table if not exists public.lumina_apns_tokens (
  token      text primary key check (char_length(token) between 32 and 200),
  user_id    uuid not null references auth.users (id) on delete cascade,
  sandbox    boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists lumina_apns_tokens_user on public.lumina_apns_tokens (user_id);
alter table public.lumina_apns_tokens enable row level security;
alter table public.lumina_apns_tokens add column if not exists app text not null default 'bot';
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'lumina_apns_tokens_app_check') then
    alter table public.lumina_apns_tokens add constraint lumina_apns_tokens_app_check check (app in ('chat', 'bot'));
  end if;
end;
$$;
-- lumina_apns_tokens: no policies = service key only.
