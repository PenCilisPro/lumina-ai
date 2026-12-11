-- Lumina AI — give units back when a reply fails.
--
-- Before this, the backend spent a message's units with lumina_usage_hit()
-- before calling the model and kept them even when the model call failed,
-- timed out or returned nothing. Spending first is still right (it stops
-- a burst of parallel requests from all passing the limit check), so this
-- keeps the up-front charge but records it, and lets the backend hand that
-- one charge back:
--
--   lumina_usage_reserve(cost)  spends `cost` units like lumina_usage_hit()
--                               and returns { used, charge }, where charge
--                               is a random id for this one spend
--   lumina_usage_refund(charge) gives that charge back, at most once, only
--                               to the user who made it, only within 15
--                               minutes, and only on the day it was spent
--
-- The charge id is a capability: the backend gets it in the response to
-- its own call and never sends it to the browser, and there is no select
-- policy on lumina_usage_charges, so a user can't read the ids of their
-- own charges. A user calling the two functions directly can only spend
-- and then un-spend their own units, which nets to zero.
--
-- lumina_usage_hit() and lumina_usage_get() are unchanged, so an older
-- backend keeps working, and the backend falls back to lumina_usage_hit()
-- (no refunds) until this migration is applied.

create table if not exists public.lumina_usage_charges (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null,
  amount integer not null check (amount between 1 and 20),
  created_at timestamptz not null default now(),
  refunded_at timestamptz
);

create index if not exists lumina_usage_charges_user_created
  on public.lumina_usage_charges (user_id, created_at);

-- RLS on with no policies: only the security definer functions below
-- touch this table.
alter table public.lumina_usage_charges enable row level security;

create or replace function public.lumina_usage_reserve(cost integer default 1)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  amount integer := greatest(1, least(coalesce(cost, 1), 20));
  today date := (now() at time zone 'utc')::date;
  total integer;
  charge uuid;
begin
  if uid is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;
  insert into public.lumina_usage (user_id, day, messages)
  values (uid, today, amount)
  on conflict (user_id, day)
  do update set messages = public.lumina_usage.messages + amount
  returning messages into total;

  insert into public.lumina_usage_charges (user_id, day, amount)
  values (uid, today, amount)
  returning id into charge;

  -- keep the ledger small: a charge can only be refunded for 15 minutes
  delete from public.lumina_usage_charges
   where user_id = uid and created_at < now() - interval '2 days';

  return jsonb_build_object('used', total, 'charge', charge);
end;
$$;

-- Returns today's-row total after the refund, or null when nothing was
-- refunded (unknown, someone else's, already refunded or too old).
create or replace function public.lumina_usage_refund(charge uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  spent_day date;
  spent integer;
  total integer;
begin
  if uid is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;
  -- One statement claims the charge. Two refunds racing for it both try
  -- this update; the second waits for the first's row lock, then sees
  -- refunded_at set and matches nothing, so units only come back once.
  update public.lumina_usage_charges
     set refunded_at = now()
   where id = charge
     and user_id = uid
     and refunded_at is null
     and created_at > now() - interval '15 minutes'
  returning day, amount into spent_day, spent;
  if not found then
    return null;
  end if;

  update public.lumina_usage
     set messages = greatest(0, messages - spent)
   where user_id = uid and day = spent_day
  returning messages into total;
  return total;
end;
$$;

revoke all on table public.lumina_usage_charges from public, anon, authenticated;
revoke all on function public.lumina_usage_reserve(integer) from public, anon;
revoke all on function public.lumina_usage_refund(uuid) from public, anon;
grant execute on function public.lumina_usage_reserve(integer) to authenticated;
grant execute on function public.lumina_usage_refund(uuid) to authenticated;
