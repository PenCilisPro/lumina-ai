-- Lumina AI — scheduled tasks (run in the background, like Claude's).
--
-- A task is a prompt plus a schedule. Every minute pg_cron asks the
-- backend (POST /api/tasks/tick) to run whatever is due; the backend runs
-- the prompt, stores the answer in lumina_task_runs and sends a push
-- notification to the user's devices.
--
-- Run this whole file once in Supabase → SQL Editor. It is safe to run
-- again. Before running it, check SITE_URL in section 6 below.
--
-- Everything here is read and written by the backend with the service
-- key; users never touch these tables directly (RLS on, read-only
-- policies for their own rows). Secrets the backend needs (the tick
-- secret, the Web Push keys) live in lumina_settings, which no user can
-- read, so no extra environment variables are needed in Vercel.

-- ---------------------------------------------------------------- 1. tables

create table if not exists public.lumina_tasks (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  title       text not null check (char_length(title) between 1 and 80),
  prompt      text not null check (char_length(prompt) between 1 and 4000),
  model       text not null,
  web_search  boolean not null default false,
  schedule    text not null check (schedule in ('once', 'hourly', 'daily', 'weekdays', 'weekly')),
  at_time     time not null default '09:00',      -- local time of day (hourly: only the minute counts)
  weekday     smallint check (weekday between 0 and 6), -- weekly: 0 = Sunday … 6 = Saturday
  run_at      timestamptz,                         -- once: when to run
  tz          text not null default 'UTC',         -- IANA zone the times are in
  enabled     boolean not null default true,
  next_run_at timestamptz,
  last_run_at timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists lumina_tasks_due on public.lumina_tasks (next_run_at) where enabled;
create index if not exists lumina_tasks_user on public.lumina_tasks (user_id);

create table if not exists public.lumina_task_runs (
  id          uuid primary key default gen_random_uuid(),
  task_id     uuid not null references public.lumina_tasks (id) on delete cascade,
  user_id     uuid not null references auth.users (id) on delete cascade,
  started_at  timestamptz not null default now(),
  finished_at timestamptz,
  status      text not null default 'running' check (status in ('running', 'ok', 'error')),
  output      text,
  error       text,
  seen        boolean not null default false
);
create index if not exists lumina_task_runs_user on public.lumina_task_runs (user_id, started_at desc);
create index if not exists lumina_task_runs_task on public.lumina_task_runs (task_id, started_at desc);

create table if not exists public.lumina_push_subs (
  endpoint   text primary key,
  user_id    uuid not null references auth.users (id) on delete cascade,
  p256dh     text not null,
  auth       text not null,
  created_at timestamptz not null default now()
);
create index if not exists lumina_push_subs_user on public.lumina_push_subs (user_id);

create table if not exists public.lumina_settings (
  key   text primary key,
  value text not null
);

alter table public.lumina_tasks enable row level security;
alter table public.lumina_task_runs enable row level security;
alter table public.lumina_push_subs enable row level security;
alter table public.lumina_settings enable row level security;

drop policy if exists "read own tasks" on public.lumina_tasks;
create policy "read own tasks" on public.lumina_tasks
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "read own task runs" on public.lumina_task_runs;
create policy "read own task runs" on public.lumina_task_runs
  for select to authenticated using (user_id = (select auth.uid()));
-- lumina_push_subs and lumina_settings: no policies = service key only.

-- ------------------------------------------------------- 2. next run time
-- The next time a schedule fires strictly after `after`, in the task's own
-- time zone (so "daily at 08:00" stays 08:00 across DST changes).

create or replace function public.lumina_task_next(
  p_schedule text, p_at time, p_weekday smallint, p_tz text, p_after timestamptz
) returns timestamptz
language plpgsql
stable
set search_path = ''
as $$
declare
  loc timestamp := p_after at time zone p_tz;  -- wall clock in the task's zone
  cand timestamp;
  i int;
begin
  if p_schedule = 'hourly' then
    cand := date_trunc('hour', loc) + make_interval(mins => extract(minute from p_at)::int);
    if cand <= loc then cand := cand + interval '1 hour'; end if;
    return cand at time zone p_tz;
  end if;
  if p_schedule in ('daily', 'weekdays', 'weekly') then
    for i in 0..7 loop
      cand := date_trunc('day', loc) + make_interval(days => i) + p_at;
      if cand > loc
         and (p_schedule = 'daily'
              or (p_schedule = 'weekdays' and extract(isodow from cand) between 1 and 5)
              or (p_schedule = 'weekly' and extract(dow from cand) = coalesce(p_weekday, 1)))
      then
        return cand at time zone p_tz;
      end if;
    end loop;
  end if;
  return null;  -- 'once' is driven by run_at
end;
$$;

-- Keeps next_run_at right whenever a task is created, edited, paused or
-- resumed. Runs (which move next_run_at themselves) don't touch the
-- schedule fields, so they pass straight through.
create or replace function public.lumina_tasks_touch()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  if not new.enabled then
    new.next_run_at := null;
  elsif tg_op = 'INSERT'
     or (new.schedule, new.at_time, new.weekday, new.tz, new.run_at, new.enabled)
        is distinct from (old.schedule, old.at_time, old.weekday, old.tz, old.run_at, old.enabled)
  then
    new.next_run_at := case
      when new.schedule = 'once' then new.run_at
      else public.lumina_task_next(new.schedule, new.at_time, new.weekday, new.tz, now())
    end;
  end if;
  return new;
end;
$$;

drop trigger if exists lumina_tasks_touch on public.lumina_tasks;
create trigger lumina_tasks_touch
  before insert or update on public.lumina_tasks
  for each row execute function public.lumina_tasks_touch();

-- ----------------------------------------------------------- 3. claiming
-- Takes up to `lim` due tasks and moves each one's next_run_at forward in
-- the same statement, so two overlapping ticks can never run a task twice.
-- A one-off task is switched off once claimed.

create or replace function public.lumina_tasks_claim(lim integer default 6)
returns setof public.lumina_tasks
language sql
security definer
set search_path = ''
as $$
  with due as (
    select id from public.lumina_tasks
     where enabled and next_run_at <= now()
     order by next_run_at
     limit greatest(1, least(lim, 25))
     for update skip locked
  )
  update public.lumina_tasks t
     set last_run_at = now(),
         enabled = (t.schedule <> 'once'),
         next_run_at = case when t.schedule = 'once' then null
                            else public.lumina_task_next(t.schedule, t.at_time, t.weekday, t.tz, now()) end
    from due
   where t.id = due.id
  returning t.*;
$$;

revoke all on function public.lumina_tasks_claim(integer) from public, anon, authenticated;
grant execute on function public.lumina_tasks_claim(integer) to service_role;

-- ----------------------------------------------- 4. usage for background runs
-- Same budget as chat (lumina_usage_hit), but for a given user: background
-- runs have no user session. Only the backend (service key) may call it.

create or replace function public.lumina_usage_hit_for(uid uuid, cost integer default 1)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  amount integer := greatest(1, least(coalesce(cost, 1), 20));
  total integer;
begin
  insert into public.lumina_usage (user_id, day, messages)
  values (uid, (now() at time zone 'utc')::date, amount)
  on conflict (user_id, day)
  do update set messages = public.lumina_usage.messages + amount
  returning messages into total;
  return total;
end;
$$;

revoke all on function public.lumina_usage_hit_for(uuid, integer) from public, anon, authenticated;
grant execute on function public.lumina_usage_hit_for(uuid, integer) to service_role;

-- -------------------------------------------------------- 5. tick secret
-- A random secret pg_cron sends with each tick; the backend reads it from
-- here to check the caller. It never leaves the database.

insert into public.lumina_settings (key, value)
values ('tick_secret', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''))
on conflict (key) do nothing;

-- ------------------------------------------------------------ 6. schedule
-- Every minute, tell the backend to run due tasks. SITE_URL must be your
-- production address (no trailing slash).

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

do $$
declare
  site_url constant text := 'https://lumina-ai-sooty-nine.vercel.app';  -- SITE_URL
begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'lumina-tasks-tick';
  perform cron.schedule(
    'lumina-tasks-tick',
    '* * * * *',
    format($cmd$
      select net.http_post(
        url := %L,
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'X-Lumina-Tick', (select value from public.lumina_settings where key = 'tick_secret')
        ),
        body := '{}'::jsonb,
        timeout_milliseconds := 60000
      );
    $cmd$, site_url || '/api/tasks/tick')
  );
end;
$$;
