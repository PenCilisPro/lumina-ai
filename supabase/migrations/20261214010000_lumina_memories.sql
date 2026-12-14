-- Lumina AI — memory across chats.
--
-- Each row is one short fact Lumina keeps about the signed-in user (their
-- name, work, how they like replies). The chat server reads and writes
-- these rows with the user's own session (server/memory.js), and
-- Settings → Memory (js/memory-settings.js) lets the user see, edit and
-- delete them. RLS limits every statement to the user's own rows.
--
-- Whether memory is on lives in the user's auth metadata
-- (user_metadata.lumina_memory = false turns it off), so it follows the
-- account to every device and the server enforces it.
--
-- Until this runs, memory stays off and hidden: the server skips it and
-- the Memory settings page doesn't show.
--
-- Run once in Supabase → SQL Editor. Safe to run again.

create table if not exists public.lumina_memories (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  content    text not null check (char_length(btrim(content)) between 1 and 300),
  source     text not null default 'user' check (source in ('user', 'auto')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists lumina_memories_user on public.lumina_memories (user_id, created_at);

-- At most 200 memories per user, so the prompt and the table stay small.
create or replace function public.lumina_memories_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if (select count(*) from public.lumina_memories m where m.user_id = new.user_id) >= 200 then
      raise exception 'memory full: delete some memories first' using errcode = 'P0001';
    end if;
  else
    new.user_id := old.user_id;      -- a row can't move to another user
    new.created_at := old.created_at;
  end if;
  new.content := btrim(new.content);
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists lumina_memories_guard on public.lumina_memories;
create trigger lumina_memories_guard
  before insert or update on public.lumina_memories
  for each row execute function public.lumina_memories_guard();

alter table public.lumina_memories enable row level security;

drop policy if exists "own memories: read" on public.lumina_memories;
create policy "own memories: read" on public.lumina_memories
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "own memories: add" on public.lumina_memories;
create policy "own memories: add" on public.lumina_memories
  for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists "own memories: change" on public.lumina_memories;
create policy "own memories: change" on public.lumina_memories
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists "own memories: remove" on public.lumina_memories;
create policy "own memories: remove" on public.lumina_memories
  for delete to authenticated using (user_id = (select auth.uid()));

revoke all on public.lumina_memories from anon;
grant select, insert, update, delete on public.lumina_memories to authenticated;
