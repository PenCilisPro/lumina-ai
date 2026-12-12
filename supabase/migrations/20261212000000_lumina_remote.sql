-- Lumina AI — Lumina Code in the background on your own computer.
--
-- The Lumina desktop app (tray mode) or `lumina serve` registers the
-- computer as a device. Lumina on the web, iPhone or Lumina Bot sends it
-- work: a task names one of the folders the computer allowed and says what
-- to do. The computer runs Lumina Code there and writes what happens as
-- events; questions that need a yes (commands, edits) are answered from the
-- phone or the web.
--
-- Everything is read and written with the signed-in user's own token, so
-- Row Level Security is the whole access rule: every row belongs to one
-- user, and a user can only see or write their own devices, tasks and
-- events. A task can only go to one of the user's own devices, and an
-- event only to one of the user's own tasks.
--
-- Run this whole file once in Supabase → SQL Editor. It is safe to run again.

-- ---------------------------------------------------------------- 1. tables

create table if not exists public.lumina_devices (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name       text not null check (char_length(name) between 1 and 80),
  kind       text not null check (kind in ('desktop', 'cli')),
  platform   text not null default '' check (char_length(platform) <= 20),
  -- [{ "id": "…", "name": "…", "path": "…" }]; the computer keeps the real
  -- list and only ever runs in a folder from its own copy
  folders    jsonb not null default '[]'::jsonb
             check (jsonb_typeof(folders) = 'array' and octet_length(folders::text) <= 16384),
  accepting  boolean not null default true,
  last_seen  timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index if not exists lumina_devices_user on public.lumina_devices (user_id, last_seen desc);

create table if not exists public.lumina_remote_tasks (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  device_id  uuid not null references public.lumina_devices (id) on delete cascade,
  parent_id  uuid references public.lumina_remote_tasks (id) on delete set null,  -- a follow-up continues this task
  folder_id  text not null check (char_length(folder_id) between 1 and 64),
  prompt     text not null check (char_length(prompt) between 1 and 20000),
  model      text not null default 'lumina-code' check (char_length(model) between 1 and 64),
  mode       text not null default 'ask' check (mode in ('ask', 'edits')),
  status     text not null default 'queued'
             check (status in ('queued', 'running', 'waiting', 'done', 'failed', 'stopped')),
  title      text not null default '' check (char_length(title) <= 120),
  error      text not null default '' check (char_length(error) <= 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists lumina_remote_tasks_device on public.lumina_remote_tasks (device_id, status, created_at);
create index if not exists lumina_remote_tasks_user on public.lumina_remote_tasks (user_id, created_at desc);

create table if not exists public.lumina_remote_events (
  id         bigint generated always as identity primary key,
  task_id    uuid not null references public.lumina_remote_tasks (id) on delete cascade,
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  -- computer → phone: text, tool, ask, status · phone → computer: answer, message, stop
  kind       text not null check (kind in ('text', 'tool', 'ask', 'answer', 'message', 'stop', 'status')),
  data       jsonb not null default '{}'::jsonb check (octet_length(data::text) <= 65536),
  created_at timestamptz not null default now()
);
create index if not exists lumina_remote_events_task on public.lumina_remote_events (task_id, id);

-- ---------------------------------------------------------------- 2. rules

-- a new task always starts queued, whatever the sender wrote
create or replace function public.lumina_remote_task_new() returns trigger
language plpgsql set search_path = public as $$
begin
  new.status := 'queued';
  new.error := '';
  new.created_at := now();
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists lumina_remote_task_new on public.lumina_remote_tasks;
create trigger lumina_remote_task_new before insert on public.lumina_remote_tasks
  for each row execute function public.lumina_remote_task_new();

-- who a row belongs to, where it is sent and what it continues can't change later
create or replace function public.lumina_remote_task_keep() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.user_id <> old.user_id or new.device_id <> old.device_id or new.folder_id <> old.folder_id
     or new.prompt <> old.prompt or new.parent_id is distinct from old.parent_id then
    raise exception 'only status, title and error can change on a remote task';
  end if;
  return new;
end $$;
drop trigger if exists lumina_remote_task_keep on public.lumina_remote_tasks;
create trigger lumina_remote_task_keep before update on public.lumina_remote_tasks
  for each row execute function public.lumina_remote_task_keep();

create or replace function public.lumina_device_keep() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.user_id <> old.user_id then raise exception 'a device can''t change owner'; end if;
  return new;
end $$;
drop trigger if exists lumina_device_keep on public.lumina_devices;
create trigger lumina_device_keep before update on public.lumina_devices
  for each row execute function public.lumina_device_keep();

alter table public.lumina_devices       enable row level security;
alter table public.lumina_remote_tasks  enable row level security;
alter table public.lumina_remote_events enable row level security;

drop policy if exists "own devices" on public.lumina_devices;
create policy "own devices" on public.lumina_devices
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "own tasks: read" on public.lumina_remote_tasks;
create policy "own tasks: read" on public.lumina_remote_tasks
  for select to authenticated using (user_id = auth.uid());

drop policy if exists "own tasks: send to own device" on public.lumina_remote_tasks;
create policy "own tasks: send to own device" on public.lumina_remote_tasks
  for insert to authenticated
  with check (
    lumina_remote_tasks.user_id = auth.uid()
    and exists (select 1 from public.lumina_devices d
                where d.id = lumina_remote_tasks.device_id and d.user_id = auth.uid() and d.accepting)
    and (lumina_remote_tasks.parent_id is null
         or exists (select 1 from public.lumina_remote_tasks p
                    where p.id = lumina_remote_tasks.parent_id and p.user_id = auth.uid()
                      and p.device_id = lumina_remote_tasks.device_id))
  );

drop policy if exists "own tasks: update" on public.lumina_remote_tasks;
create policy "own tasks: update" on public.lumina_remote_tasks
  for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "own tasks: delete" on public.lumina_remote_tasks;
create policy "own tasks: delete" on public.lumina_remote_tasks
  for delete to authenticated using (user_id = auth.uid());

drop policy if exists "own events: read" on public.lumina_remote_events;
create policy "own events: read" on public.lumina_remote_events
  for select to authenticated using (user_id = auth.uid());

drop policy if exists "own events: add to own task" on public.lumina_remote_events;
create policy "own events: add to own task" on public.lumina_remote_events
  for insert to authenticated
  with check (
    lumina_remote_events.user_id = auth.uid()
    and exists (select 1 from public.lumina_remote_tasks t
                where t.id = lumina_remote_events.task_id and t.user_id = auth.uid())
  );

-- events are a record: no updates; deleting your own is fine
drop policy if exists "own events: delete" on public.lumina_remote_events;
create policy "own events: delete" on public.lumina_remote_events
  for delete to authenticated using (user_id = auth.uid());

grant select, insert, update, delete on public.lumina_devices       to authenticated;
grant select, insert, update, delete on public.lumina_remote_tasks  to authenticated;
grant select, insert, delete         on public.lumina_remote_events to authenticated;
revoke all on public.lumina_devices, public.lumina_remote_tasks, public.lumina_remote_events from anon;

-- ---------------------------------------------------------------- 3. the computer's poll

-- one round trip every few seconds: mark the device online, return new work.
-- security invoker: it runs under the caller's own RLS.
create or replace function public.lumina_device_poll(p_device uuid)
returns setof public.lumina_remote_tasks
language plpgsql security invoker set search_path = public as $$
begin
  update public.lumina_devices set last_seen = now() where id = p_device and user_id = auth.uid();
  return query
    select * from public.lumina_remote_tasks
    where device_id = p_device and user_id = auth.uid() and status = 'queued'
    order by created_at
    limit 5;
end $$;
revoke all on function public.lumina_device_poll(uuid) from public, anon;
grant execute on function public.lumina_device_poll(uuid) to authenticated;

-- ---------------------------------------------------------------- 4. housekeeping

-- tasks and their events older than 30 days are removed when a device polls
-- at most once an hour (no pg_cron needed)
create or replace function public.lumina_remote_tidy() returns void
language sql security invoker set search_path = public as $$
  delete from public.lumina_remote_tasks
  where user_id = auth.uid() and updated_at < now() - interval '30 days';
$$;
revoke all on function public.lumina_remote_tidy() from public, anon;
grant execute on function public.lumina_remote_tidy() to authenticated;
