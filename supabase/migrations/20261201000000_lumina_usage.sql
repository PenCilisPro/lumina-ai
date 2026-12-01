-- Lumina AI — daily message counter used by the backend's usage limits.
--
-- The backend (server/shared.js) calls these two functions with the
-- signed-in user's own access token:
--   lumina_usage_hit()  counts one message for today (UTC) and returns the new total
--   lumina_usage_get()  returns today's total without counting
-- Users can only ever add to their own count: there is no insert/update/
-- delete policy on the table, and the functions act on auth.uid() only.
-- Calling lumina_usage_hit() directly just spends your own quota.
--
-- The plan itself is NOT stored here. It is auth.users.raw_app_meta_data
-- ->> 'plan' ("free" | "pro" | "max" | "ultra"), which users cannot edit.
-- Set it from SQL, e.g.:
--   update auth.users
--      set raw_app_meta_data = raw_app_meta_data || '{"plan":"pro"}'
--    where email = 'someone@example.com';

create table if not exists public.lumina_usage (
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null default (now() at time zone 'utc')::date,
  messages integer not null default 0,
  primary key (user_id, day)
);

alter table public.lumina_usage enable row level security;

drop policy if exists "read own usage" on public.lumina_usage;
create policy "read own usage" on public.lumina_usage
  for select to authenticated
  using (user_id = (select auth.uid()));

create or replace function public.lumina_usage_hit()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  total integer;
begin
  if uid is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;
  insert into public.lumina_usage (user_id, day, messages)
  values (uid, (now() at time zone 'utc')::date, 1)
  on conflict (user_id, day)
  do update set messages = public.lumina_usage.messages + 1
  returning messages into total;
  return total;
end;
$$;

create or replace function public.lumina_usage_get()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select messages from public.lumina_usage
     where user_id = auth.uid()
       and day = (now() at time zone 'utc')::date
  ), 0);
$$;

revoke all on function public.lumina_usage_hit() from public, anon;
revoke all on function public.lumina_usage_get() from public, anon;
grant execute on function public.lumina_usage_hit() to authenticated;
grant execute on function public.lumina_usage_get() to authenticated;
