-- Lumina AI — chat projects saved to the user's account (js/projects.js).
--
-- Each row is one project, exactly as the app keeps it: name, the
-- instructions sent with every chat in the project, and the text of the
-- project's files (no binary files; the app caps a project at about
-- 250,000 characters of file text). Which chats belong to a project is
-- stored on the chat itself (conversation.projectId in
-- lumina_conversations), so this table needs nothing about chats.
--
-- Same rules as lumina_conversations: the app reads and writes its own
-- rows with the user's session; RLS limits every statement to the
-- signed-in user's rows. The newest edit wins (updated_at, editing
-- device's clock in ms); deletes keep a small marker (data = null).
--
-- Until this runs, projects work and stay on each device.
-- Run once in Supabase → SQL Editor. Safe to run again.

create table if not exists public.lumina_projects (
  user_id    uuid not null references auth.users (id) on delete cascade,
  id         text not null check (char_length(id) between 1 and 100),
  data       jsonb,                                  -- null once deleted
  updated_at bigint not null,                        -- editing device's clock, ms
  deleted    boolean not null default false,
  synced_at  timestamptz not null default now(),     -- server clock: what changed since
  primary key (user_id, id),
  constraint lumina_projects_size check (data is null or pg_column_size(data) < 2000000)
);
create index if not exists lumina_projects_pull on public.lumina_projects (user_id, synced_at);

create or replace function public.lumina_projects_touch()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.updated_at < old.updated_at then
    return null;  -- an older edit: keep what's stored
  end if;
  if new.deleted then new.data := null; end if;
  new.synced_at := clock_timestamp();
  return new;
end;
$$;

drop trigger if exists lumina_projects_touch on public.lumina_projects;
create trigger lumina_projects_touch
  before insert or update on public.lumina_projects
  for each row execute function public.lumina_projects_touch();

alter table public.lumina_projects enable row level security;

drop policy if exists "own projects: read" on public.lumina_projects;
create policy "own projects: read" on public.lumina_projects
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "own projects: add" on public.lumina_projects;
create policy "own projects: add" on public.lumina_projects
  for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists "own projects: change" on public.lumina_projects;
create policy "own projects: change" on public.lumina_projects
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists "own projects: remove" on public.lumina_projects;
create policy "own projects: remove" on public.lumina_projects
  for delete to authenticated using (user_id = (select auth.uid()));

revoke all on public.lumina_projects from anon;
grant select, insert, update, delete on public.lumina_projects to authenticated;
