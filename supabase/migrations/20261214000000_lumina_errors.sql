-- Lumina AI — error tracking, kept in your own Supabase.
--
-- One table, written by every Lumina app, readable only by the owner:
--   lumina_errors   one row per distinct error per day, with a count.
--                   source: server | web | desktop | ios | ios-bot
--                   level:  error (someone hit it) | warning (Lumina
--                           recovered, e.g. a busy model was swapped
--                           for its backup)
--                   Anyone may insert (the apps report before sign-in
--                   too); nobody may select, update or delete through
--                   the API. A trigger rewrites every insert: scrubs the
--                   text, sets user_id from the caller's token, folds
--                   repeats into a count, and caps new rows at 60 a
--                   minute and 2,000 a day so a loop can't flood it.
--                   Rows older than 30 days are removed.
--
--   lumina_errors_list(days)       grouped errors for errors.html
--   lumina_errors_resolve(fp)      "Mark fixed": deletes one group
--   lumina_is_owner()              whether the caller may see them
-- The three functions only answer accounts whose app_metadata has
-- "admin": true (the same place the plan is kept). Make yourself the
-- owner once, in the SQL editor:
--   update auth.users
--      set raw_app_meta_data = raw_app_meta_data || '{"admin":true}'
--    where email = 'you@example.com';
--
-- Privacy: no chat text, prompts or replies are stored. Messages are the
-- apps' own error text, cut to 300 characters, with emails, tokens, long
-- numbers, long quoted strings and URL query strings removed (by the
-- apps before sending, and again here).

-- ---------------------------------------------------------------- scrubbing

create or replace function public.lumina_scrub(txt text, max_len integer)
returns text
language sql
immutable
set search_path = ''
as $$
  select left(
    regexp_replace(
    regexp_replace(
    regexp_replace(
    regexp_replace(
    regexp_replace(
    regexp_replace(
      left(coalesce(txt, ''), 2000),
      '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}', '[email]', 'g'),
      'eyJ[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*', '[token]', 'g'),
      '(Bearer|bearer|sb_secret_|sb_publishable_|nvapi-)[ ]*[A-Za-z0-9._~+/=-]+', '[token]', 'g'),
      '(https?://[^[:space:]?#"'']+)[?#][^[:space:]"'']*', '\1', 'g'),
      '[0-9]{6,}', '[number]', 'g'),
      '("[^"]{24,}"|''[^'']{24,}'')', '[text]', 'g'),
    greatest(coalesce(max_len, 300), 0));
$$;

revoke all on function public.lumina_scrub(text, integer) from public, anon, authenticated;

-- ------------------------------------------------------------------- errors

create table if not exists public.lumina_errors (
  id bigint generated always as identity primary key,
  day date not null default (now() at time zone 'utc')::date,
  fingerprint text not null,
  source text not null default 'web' check (source in ('server', 'web', 'desktop', 'ios', 'ios-bot')),
  level text not null default 'error' check (level in ('error', 'warning')),
  kind text not null default 'error',
  message text not null default '',
  place text not null default '',
  page text not null default '',
  version text not null default '',
  device text not null default '',
  user_id uuid references auth.users (id) on delete set null,
  count integer not null default 1,
  first_at timestamptz not null default now(),
  last_at timestamptz not null default now(),
  unique (fingerprint, day)
);

create index if not exists lumina_errors_first_at on public.lumina_errors (first_at);

alter table public.lumina_errors enable row level security;

drop policy if exists "anyone can report an error" on public.lumina_errors;
create policy "anyone can report an error" on public.lumina_errors
  for insert to anon, authenticated
  with check (true);
-- no select/update/delete policies: only the owner functions below read it

create or replace function public.lumina_errors_before_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  today date := (now() at time zone 'utc')::date;
begin
  /* source and level are self-reported labels for reading the list,
     not a security boundary: anyone can send 'server'. */
  new.source := case when new.source in ('server', 'web', 'desktop', 'ios', 'ios-bot') then new.source else 'web' end;
  new.level := case when new.level = 'warning' then 'warning' else 'error' end;
  new.kind := left(regexp_replace(coalesce(new.kind, ''), '[^A-Za-z0-9_.:-]', '', 'g'), 40);
  if new.kind = '' then new.kind := 'error'; end if;
  new.message := public.lumina_scrub(new.message, 300);
  new.place := public.lumina_scrub(new.place, 200);
  new.page := public.lumina_scrub(regexp_replace(coalesce(new.page, ''), '[?#].*$', ''), 120);
  new.version := left(regexp_replace(coalesce(new.version, ''), '[^A-Za-z0-9._ ()-]', '', 'g'), 30);
  new.device := public.lumina_scrub(regexp_replace(coalesce(new.device, ''), '[^A-Za-z0-9._ ,()/-]', '', 'g'), 60);
  new.user_id := auth.uid();
  new.day := today;
  new.count := 1;
  new.first_at := now();
  new.last_at := now();
  new.fingerprint := md5(new.source || '|' || new.level || '|' || new.kind || '|' || new.message || '|' || new.place);

  /* the same error again today: count it on the existing row */
  update public.lumina_errors
     set count = count + 1,
         last_at = now(),
         version = case when new.version <> '' then new.version else version end,
         device = case when new.device <> '' then new.device else device end,
         user_id = coalesce(new.user_id, user_id)
   where fingerprint = new.fingerprint and day = today;
  if found then return null; end if;

  /* flood guards: at most 60 new rows a minute and 2,000 a day */
  if (select count(*) from public.lumina_errors where first_at > now() - interval '1 minute') >= 60 then
    return null;
  end if;
  if (select count(*) from public.lumina_errors where day = today) >= 2000 then
    return null;
  end if;

  /* keep 30 days */
  if random() < 0.02 then
    delete from public.lumina_errors where day < today - 30;
  end if;
  return new;
end;
$$;

revoke all on function public.lumina_errors_before_insert() from public, anon, authenticated;

drop trigger if exists lumina_errors_before_insert on public.lumina_errors;
create trigger lumina_errors_before_insert
  before insert on public.lumina_errors
  for each row execute function public.lumina_errors_before_insert();

-- ------------------------------------------------------------ owner reading

create or replace function public.lumina_is_owner()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from auth.users
     where id = auth.uid()
       and coalesce(raw_app_meta_data ->> 'admin', '') = 'true'
  );
$$;

revoke all on function public.lumina_is_owner() from public, anon;
grant execute on function public.lumina_is_owner() to authenticated;

/* Errors from the last `days` days (1..30), one entry per distinct error,
   most recent first. `daily` is the count for each of the last 7 days,
   today last, for a small trend. */
create or replace function public.lumina_errors_list(p_days integer default 7)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  days integer := greatest(1, least(coalesce(p_days, 7), 30));
  today date := (now() at time zone 'utc')::date;
  result jsonb;
begin
  if not public.lumina_is_owner() then
    raise exception 'owner only' using errcode = '42501';
  end if;

  with g as (
    select fingerprint,
           min(source) as source, min(level) as level, min(kind) as kind,
           min(message) as message, min(place) as place,
           max(page) as page,
           (array_agg(version order by last_at desc))[1] as version,
           (array_agg(device order by last_at desc))[1] as device,
           sum(count)::bigint as count,
           count(distinct user_id)::bigint as people,
           min(first_at) as first_at, max(last_at) as last_at,
           array(select coalesce(sum(e2.count), 0)::bigint
                   from generate_series(today - 6, today, interval '1 day') d(day)
                   left join public.lumina_errors e2
                     on e2.fingerprint = e.fingerprint and e2.day = d.day::date
                  group by d.day order by d.day) as daily
      from public.lumina_errors e
     where day >= today - (days - 1)
     group by fingerprint
     order by max(last_at) desc
     limit 200
  )
  select jsonb_build_object(
    'days', days,
    'today', today,
    'errors', coalesce((select jsonb_agg(to_jsonb(g) order by g.last_at desc) from g), '[]'::jsonb),
    'totals', coalesce((
      select jsonb_object_agg(source, n) from (
        select source, sum(count)::bigint as n from public.lumina_errors
         where day = today and level = 'error' group by source) t), '{}'::jsonb)
  ) into result;
  return result;
end;
$$;

revoke all on function public.lumina_errors_list(integer) from public, anon;
grant execute on function public.lumina_errors_list(integer) to authenticated;

/* "Mark fixed": removes every day's row for one error. If it happens
   again it comes back as new. Returns the number of rows removed. */
create or replace function public.lumina_errors_resolve(p_fingerprint text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  n integer;
begin
  if not public.lumina_is_owner() then
    raise exception 'owner only' using errcode = '42501';
  end if;
  delete from public.lumina_errors where fingerprint = p_fingerprint;
  get diagnostics n = row_count;
  return n;
end;
$$;

revoke all on function public.lumina_errors_resolve(text) from public, anon;
grant execute on function public.lumina_errors_resolve(text) to authenticated;
