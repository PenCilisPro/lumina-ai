-- Lumina AI — weighted usage: bigger models spend the daily budget faster.
--
-- Replaces lumina_usage_hit() with lumina_usage_hit(cost integer default 1).
-- The backend passes the model's cost from js/plans.js (COST), e.g.
-- Flash 1, Comet 2, Aurora 3, Eclipse 5. The column is still called
-- "messages" but now holds usage units, not a message count.
--
-- Called with {} it still adds 1, so an older backend keeps working.
-- cost is clamped to 1..20: a user calling the function directly can
-- only ever spend their own quota, never lower it (no negative costs).
--
-- Existing rows are left as they are. Daily budgets in js/plans.js were
-- raised at the same time (Free 40, Pro 600, Max 3000, Ultra 9000), so a
-- count from before this migration only ever looks smaller, never larger.

drop function if exists public.lumina_usage_hit();

create or replace function public.lumina_usage_hit(cost integer default 1)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  amount integer := greatest(1, least(coalesce(cost, 1), 20));
  total integer;
begin
  if uid is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;
  insert into public.lumina_usage (user_id, day, messages)
  values (uid, (now() at time zone 'utc')::date, amount)
  on conflict (user_id, day)
  do update set messages = public.lumina_usage.messages + amount
  returning messages into total;
  return total;
end;
$$;

revoke all on function public.lumina_usage_hit(integer) from public, anon;
grant execute on function public.lumina_usage_hit(integer) to authenticated;
