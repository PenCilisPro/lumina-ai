-- Lumina AI — background jobs: give Lumina a goal and it keeps working on
-- it after you close the app.
--
-- A job is a goal plus the agent's working state (its message history).
-- The same pg_cron tick that runs scheduled tasks (POST /api/tasks/tick,
-- every minute) also moves each active job forward a few steps: the model
-- searches the web, reads pages and reads the user's connectors
-- (read-only), writes deliverables (a doc, a sheet or a deck) and either
-- finishes, or stops to ask the user a question. Each step spends the same
-- daily usage as chat. State is saved after every step, so a function that
-- is killed mid-way only loses that step; the lease (locked_until) lets the
-- next tick pick the job up again.
--
-- Also here:
--   * lumina_tasks.mode / quiet: a scheduled task can start a job instead of
--     a one-shot answer, and only notify when there is something worth
--     telling (a "watch": "check my inbox every morning, tell me only if a
--     client wrote").
--   * lumina_apns_tokens: iPhone push tokens, used only once APNs keys are
--     configured on the server (see server/apns.js).
--
-- Everything is written by the backend with the service key; users can
-- read their own rows (RLS) and nothing else.
-- Run this whole file once in Supabase → SQL Editor, after
-- *_lumina_tasks.sql. It is safe to run again.

-- ---------------------------------------------------------------- 1. tables

create table if not exists public.lumina_jobs (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users (id) on delete cascade,
  task_id      uuid references public.lumina_tasks (id) on delete set null,  -- started by a scheduled task
  title        text not null check (char_length(title) between 1 and 120),
  goal         text not null check (char_length(goal) between 1 and 4000),
  model        text not null check (char_length(model) between 1 and 64),
  status       text not null default 'queued'
               check (status in ('queued', 'running', 'waiting', 'done', 'failed', 'stopped')),
  quiet        boolean not null default false,  -- notify only if the result is worth telling
  question     text check (question is null or char_length(question) <= 2000),
  question_call text check (question_call is null or char_length(question_call) <= 200),
  messages     jsonb not null default '[]'::jsonb
               check (jsonb_typeof(messages) = 'array' and octet_length(messages::text) <= 600000),
  steps        integer not null default 0,
  max_steps    integer not null default 20 check (max_steps between 1 and 60),
  summary      text check (summary is null or char_length(summary) <= 4000),
  error        text check (error is null or char_length(error) <= 1000),
  next_step_at timestamptz not null default now(),
  locked_until timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  finished_at  timestamptz
);
create index if not exists lumina_jobs_active on public.lumina_jobs (next_step_at)
  where status in ('queued', 'running');
create index if not exists lumina_jobs_user on public.lumina_jobs (user_id, created_at desc);

-- What a job did, for the progress feed. The phone polls with ?after=<id>.
create table if not exists public.lumina_job_events (
  id         bigint generated always as identity primary key,
  job_id     uuid not null references public.lumina_jobs (id) on delete cascade,
  user_id    uuid not null references auth.users (id) on delete cascade,
  kind       text not null check (kind in ('start', 'step', 'tool', 'question', 'answer', 'artifact', 'note', 'done', 'error', 'stopped')),
  text       text not null default '' check (char_length(text) <= 4000),
  created_at timestamptz not null default now()
);
create index if not exists lumina_job_events_user on public.lumina_job_events (user_id, id);
create index if not exists lumina_job_events_job on public.lumina_job_events (job_id, id);

-- Finished work a job hands back: a doc (Markdown), a sheet (CSV) or a deck
-- (Markdown, slides separated by a line with only ---).
create table if not exists public.lumina_artifacts (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  job_id     uuid references public.lumina_jobs (id) on delete cascade,
  kind       text not null check (kind in ('doc', 'sheet', 'deck')),
  title      text not null check (char_length(title) between 1 and 120),
  body       text not null check (char_length(body) between 1 and 200000),
  created_at timestamptz not null default now()
);
create index if not exists lumina_artifacts_user on public.lumina_artifacts (user_id, created_at desc);
create index if not exists lumina_artifacts_job on public.lumina_artifacts (job_id);

create table if not exists public.lumina_apns_tokens (
  token      text primary key check (char_length(token) between 32 and 200),
  user_id    uuid not null references auth.users (id) on delete cascade,
  sandbox    boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists lumina_apns_tokens_user on public.lumina_apns_tokens (user_id);

-- scheduled tasks that start a job, and "only tell me if there's news"
alter table public.lumina_tasks add column if not exists mode text not null default 'answer';
alter table public.lumina_tasks add column if not exists quiet boolean not null default false;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'lumina_tasks_mode_check') then
    alter table public.lumina_tasks add constraint lumina_tasks_mode_check check (mode in ('answer', 'job'));
  end if;
end;
$$;

alter table public.lumina_jobs enable row level security;
alter table public.lumina_job_events enable row level security;
alter table public.lumina_artifacts enable row level security;
alter table public.lumina_apns_tokens enable row level security;

drop policy if exists "read own jobs" on public.lumina_jobs;
create policy "read own jobs" on public.lumina_jobs
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "read own job events" on public.lumina_job_events;
create policy "read own job events" on public.lumina_job_events
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "read own artifacts" on public.lumina_artifacts;
create policy "read own artifacts" on public.lumina_artifacts
  for select to authenticated using (user_id = (select auth.uid()));
-- lumina_apns_tokens: no policies = service key only.

create or replace function public.lumina_jobs_touch()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists lumina_jobs_touch on public.lumina_jobs;
create trigger lumina_jobs_touch
  before update on public.lumina_jobs
  for each row execute function public.lumina_jobs_touch();

-- ----------------------------------------------------------- 2. claiming
-- Takes up to `lim` jobs that are due and not leased, and leases each one
-- for `lease_s` seconds in the same statement, so two overlapping ticks
-- never work on one job at once. A job whose function died keeps its lease
-- until it runs out, then the next tick takes it again.

create or replace function public.lumina_jobs_claim(lim integer default 4, lease_s integer default 90)
returns setof public.lumina_jobs
language sql
security definer
set search_path = ''
as $$
  with due as (
    select id from public.lumina_jobs
     where status in ('queued', 'running')
       and next_step_at <= now()
       and (locked_until is null or locked_until < now())
     order by next_step_at
     limit greatest(1, least(lim, 20))
     for update skip locked
  )
  update public.lumina_jobs j
     set status = 'running',
         locked_until = now() + make_interval(secs => greatest(30, least(lease_s, 300)))
    from due
   where j.id = due.id
  returning j.*;
$$;

revoke all on function public.lumina_jobs_claim(integer, integer) from public, anon, authenticated;
grant execute on function public.lumina_jobs_claim(integer, integer) to service_role;
