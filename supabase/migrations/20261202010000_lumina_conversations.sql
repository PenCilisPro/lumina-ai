-- Lumina AI — chats saved to the user's account (synced across devices).
--
-- Each row is one conversation, exactly as the app keeps it (title,
-- model, messages, pinned, small image thumbnails; full-size photos stay
-- on the device that sent them). The app (js/sync.js) reads and writes
-- its own rows directly with the user's session; RLS limits every
-- statement to the signed-in user's rows.
--
-- Conflicts: the newest edit wins. updated_at is the editing device's
-- clock (ms); a write carrying an older updated_at than the stored row is
-- dropped, so a device coming back online can't overwrite newer edits.
-- Deleting a chat keeps a small "deleted" marker (data = null) so other
-- devices learn about the delete.
--
-- Run once in Supabase → SQL Editor. Safe to run again.

create table if not exists public.lumina_conversations (
  user_id    uuid not null references auth.users (id) on delete cascade,
  id         text not null check (char_length(id) between 1 and 100),
  data       jsonb,                                  -- null once deleted
  updated_at bigint not null,                        -- editing device's clock, ms
  deleted    boolean not null default false,
  synced_at  timestamptz not null default now(),     -- server clock: what changed since
  primary key (user_id, id),
  constraint lumina_conversations_size check (data is null or pg_column_size(data) < 3000000)
);
create index if not exists lumina_conversations_pull on public.lumina_conversations (user_id, synced_at);

create or replace function public.lumina_conversations_touch()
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

drop trigger if exists lumina_conversations_touch on public.lumina_conversations;
create trigger lumina_conversations_touch
  before insert or update on public.lumina_conversations
  for each row execute function public.lumina_conversations_touch();

alter table public.lumina_conversations enable row level security;

drop policy if exists "own chats: read" on public.lumina_conversations;
create policy "own chats: read" on public.lumina_conversations
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "own chats: add" on public.lumina_conversations;
create policy "own chats: add" on public.lumina_conversations
  for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists "own chats: change" on public.lumina_conversations;
create policy "own chats: change" on public.lumina_conversations
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists "own chats: remove" on public.lumina_conversations;
create policy "own chats: remove" on public.lumina_conversations
  for delete to authenticated using (user_id = (select auth.uid()));

revoke all on public.lumina_conversations from anon;
grant select, insert, update, delete on public.lumina_conversations to authenticated;
