-- Lumina AI — share links for chats.
--
-- A share is a read-only snapshot of one chat, taken when the owner
-- presses Share. Later messages are never added to it. The app
-- (server/shares.js) cleans the messages first: only the text of user
-- and assistant turns is kept; photos, files, reasoning and error
-- details are left out.
--
-- Who can see what:
-- - The owner reads, adds and deletes their own shares (RLS). Deleting a
--   row is how a link is turned off; it is gone at once.
-- - Anyone, signed in or not, can read ONE share by its id through
--   lumina_share_get(id). They can't list shares or read the table. The
--   id is 22 random characters (128 bits), so links can't be guessed.
--
-- Run once in Supabase → SQL Editor. Safe to run again. Until it is run
-- the Share button stays hidden and /s/<id> pages say the link is off.

create table if not exists public.lumina_shares (
  id              text primary key check (id ~ '^[A-Za-z0-9_-]{22,64}$'),
  user_id         uuid not null default auth.uid() references auth.users (id) on delete cascade,
  conversation_id text not null check (char_length(conversation_id) between 1 and 100),
  title           text not null default '' check (char_length(title) <= 200),
  model           text not null default '' check (char_length(model) <= 80),
  messages        jsonb not null,
  message_count   integer not null default 0,
  created_at      timestamptz not null default now(),
  constraint lumina_shares_size check (pg_column_size(messages) < 1500000)
);
create index if not exists lumina_shares_owner on public.lumina_shares (user_id, created_at desc);

-- At most 500 links per account, so one account can't fill the table.
create or replace function public.lumina_shares_limit()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (select count(*) from public.lumina_shares where user_id = new.user_id) >= 500 then
    raise exception 'share limit reached' using errcode = 'P0001', hint = 'lumina_share_limit';
  end if;
  return new;
end;
$$;

drop trigger if exists lumina_shares_limit on public.lumina_shares;
create trigger lumina_shares_limit
  before insert on public.lumina_shares
  for each row execute function public.lumina_shares_limit();

alter table public.lumina_shares enable row level security;

drop policy if exists "own shares: read" on public.lumina_shares;
create policy "own shares: read" on public.lumina_shares
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "own shares: add" on public.lumina_shares;
create policy "own shares: add" on public.lumina_shares
  for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists "own shares: remove" on public.lumina_shares;
create policy "own shares: remove" on public.lumina_shares
  for delete to authenticated using (user_id = (select auth.uid()));

revoke all on public.lumina_shares from anon, public;
grant select, insert, delete on public.lumina_shares to authenticated;

-- The one public door: a single share by id, without the owner's id.
create or replace function public.lumina_share_get(share_id text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', s.id,
    'title', s.title,
    'model', s.model,
    'messages', s.messages,
    'created_at', s.created_at
  )
  from public.lumina_shares s
  where s.id = share_id
    and share_id ~ '^[A-Za-z0-9_-]{22,64}$';
$$;

revoke all on function public.lumina_share_get(text) from public;
grant execute on function public.lumina_share_get(text) to anon, authenticated;
