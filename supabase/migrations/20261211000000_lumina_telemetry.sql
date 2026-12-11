-- Lumina AI — error tracking and signup analytics, kept in Supabase.
--
-- Two tables and one admin-only report:
--   lumina_errors   server and browser errors, one row per distinct error
--                   per day with a count. Anyone may insert (the browser
--                   reports errors before sign-in too), nobody may read:
--                   a trigger rewrites every insert (scrubs the text, sets
--                   user_id from the caller's token, folds repeats into a
--                   count, caps new rows at 60 a minute, keeps 30 days).
--   lumina_events   one row per user per milestone: signup, first_message,
--                   first_answer (ok = whether it worked), first_good_answer.
--                   signup and first_message are written by triggers here;
--                   the chat backend writes the two answer rows with the
--                   user's own token. Users can read and add only their own.
--   lumina_admin_stats(days)  signups per day, activation, day-1 and day-7
--                   return, and top errors, for users whose app_metadata
--                   has "admin": true. Used by admin.html.
--
-- Daily activity comes from the existing lumina_usage table (one row per
-- user per day they sent a message), so nothing new is recorded per message.
--
-- Privacy: no chat text is stored. Error text is cut to 300 characters
-- and emails, tokens, long numbers, long quoted strings and URL query
-- strings are removed before it is saved.
--
-- Make someone an admin (they see the dashboard on their next page load):
--   update auth.users
--      set raw_app_meta_data = raw_app_meta_data || '{"admin":true}'
--    where email = 'you@example.com';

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
  source text not null default 'browser' check (source in ('server', 'browser')),
  kind text not null default 'error',
  message text not null default '',
  place text not null default '',
  page text not null default '',
  version text not null default '',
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
-- no select/update/delete policies: only lumina_admin_stats() reads it

create or replace function public.lumina_errors_before_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  today date := (now() at time zone 'utc')::date;
begin
  /* "source" is self-reported: anyone can send source 'server'. It is a
     label for reading the dashboard, not a security boundary. */
  new.source := case when new.source = 'server' then 'server' else 'browser' end;
  new.kind := left(regexp_replace(coalesce(new.kind, ''), '[^A-Za-z0-9_.:-]', '', 'g'), 40);
  if new.kind = '' then new.kind := 'error'; end if;
  new.message := public.lumina_scrub(new.message, 300);
  new.place := public.lumina_scrub(new.place, 200);
  new.page := public.lumina_scrub(regexp_replace(coalesce(new.page, ''), '[?#].*$', ''), 120);
  new.version := left(regexp_replace(coalesce(new.version, ''), '[^A-Za-z0-9._-]', '', 'g'), 20);
  new.user_id := auth.uid();
  new.day := today;
  new.count := 1;
  new.first_at := now();
  new.last_at := now();
  new.fingerprint := md5(new.source || '|' || new.kind || '|' || new.message || '|' || new.place);

  /* the same error again today: count it on the existing row */
  update public.lumina_errors
     set count = count + 1, last_at = now(), user_id = coalesce(new.user_id, user_id)
   where fingerprint = new.fingerprint and day = today;
  if found then return null; end if;

  /* flood guard: at most 60 new rows a minute, whoever sends them */
  if (select count(*) from public.lumina_errors where first_at > now() - interval '1 minute') >= 60 then
    return null;
  end if;

  /* keep 30 days */
  if random() < 0.02 then
    delete from public.lumina_errors where day < today - 30;
  end if;
  return new;
end;
$$;

drop trigger if exists lumina_errors_before_insert on public.lumina_errors;
create trigger lumina_errors_before_insert
  before insert on public.lumina_errors
  for each row execute function public.lumina_errors_before_insert();

-- ------------------------------------------------------------------- events

create table if not exists public.lumina_events (
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (name in ('signup', 'first_message', 'first_answer', 'first_good_answer')),
  at timestamptz not null default now(),
  ok boolean,
  primary key (user_id, name)
);

create index if not exists lumina_events_name_at on public.lumina_events (name, at);

alter table public.lumina_events enable row level security;

drop policy if exists "read own events" on public.lumina_events;
create policy "read own events" on public.lumina_events
  for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "add own answer events" on public.lumina_events;
create policy "add own answer events" on public.lumina_events
  for insert to authenticated
  with check (user_id = (select auth.uid()) and name in ('first_answer', 'first_good_answer'));

/* rows sent through the API get the server's clock, not the caller's */
create or replace function public.lumina_events_before_insert()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('anon', 'authenticated') then
    new.at := now();
    if new.name = 'first_good_answer' then new.ok := true; end if;
  end if;
  return new;
end;
$$;

drop trigger if exists lumina_events_before_insert on public.lumina_events;
create trigger lumina_events_before_insert
  before insert on public.lumina_events
  for each row execute function public.lumina_events_before_insert();

/* signup: written when the auth user is created. Never lets a failure
   here block a signup. */
create or replace function public.lumina_on_signup()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    insert into public.lumina_events (user_id, name, at)
    values (new.id, 'signup', coalesce(new.created_at, now()))
    on conflict do nothing;
  exception when others then
    null;
  end;
  return new;
end;
$$;

drop trigger if exists lumina_on_signup on auth.users;
create trigger lumina_on_signup
  after insert on auth.users
  for each row execute function public.lumina_on_signup();

/* first message: the first lumina_usage row a user ever gets. A new row
   only appears on a user's first message of a day, so this runs at most
   once a day per user. Never lets a failure here block a message. */
create or replace function public.lumina_on_usage()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    insert into public.lumina_events (user_id, name, at)
    values (new.user_id, 'first_message', now())
    on conflict do nothing;
  exception when others then
    null;
  end;
  return new;
end;
$$;

drop trigger if exists lumina_on_usage on public.lumina_usage;
create trigger lumina_on_usage
  after insert on public.lumina_usage
  for each row execute function public.lumina_on_usage();

/* history: signups from auth.users, first messages from lumina_usage.
   First answers can't be recovered, so activation starts from today. */
insert into public.lumina_events (user_id, name, at)
select id, 'signup', created_at from auth.users
on conflict do nothing;

insert into public.lumina_events (user_id, name, at)
select user_id, 'first_message', (min(day)::timestamp at time zone 'utc')
  from public.lumina_usage
 group by user_id
on conflict do nothing;

revoke all on function public.lumina_errors_before_insert() from public, anon, authenticated;
revoke all on function public.lumina_events_before_insert() from public, anon, authenticated;
revoke all on function public.lumina_on_signup() from public, anon, authenticated;
revoke all on function public.lumina_on_usage() from public, anon, authenticated;

-- -------------------------------------------------------------- admin report

create or replace function public.lumina_admin_stats(p_days integer default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  days integer := greatest(1, least(coalesce(p_days, 30), 180));
  today date := (now() at time zone 'utc')::date;
  since date;
  tracking_since timestamptz;
  result jsonb;
begin
  if not exists (
    select 1 from auth.users
     where id = auth.uid()
       and coalesce(raw_app_meta_data ->> 'admin', '') = 'true'
  ) then
    raise exception 'admins only' using errcode = '42501';
  end if;
  since := today - (days - 1);
  select min(at) into tracking_since from public.lumina_events where name = 'first_answer';

  with
  cohort as (
    select e.user_id, e.at as signed_up_at, (e.at at time zone 'utc')::date as d
      from public.lumina_events e
     where e.name = 'signup' and (e.at at time zone 'utc')::date >= since
  ),
  flags as (
    select c.*,
      exists (select 1 from public.lumina_events x where x.user_id = c.user_id and x.name = 'first_message') as messaged,
      (select x.ok from public.lumina_events x where x.user_id = c.user_id and x.name = 'first_answer') as first_ok,
      exists (select 1 from public.lumina_events x where x.user_id = c.user_id and x.name = 'first_good_answer') as activated,
      exists (select 1 from public.lumina_usage u where u.user_id = c.user_id and u.day = c.d + 1) as back_d1,
      exists (select 1 from public.lumina_usage u where u.user_id = c.user_id and u.day between c.d + 7 and c.d + 13) as back_d7,
      /* answers are recorded from the first one the backend reports; people
         whose first message came before that have no answer row and are
         left out of activation (10 minutes' slack for a slow first answer) */
      tracking_since is not null and not exists (
        select 1 from public.lumina_events x
         where x.user_id = c.user_id and x.name = 'first_message' and x.at < tracking_since - interval '10 minutes'
      ) as tracked
    from cohort c
  ),
  daily as (
    select g.day::date as day,
      (select count(*) from cohort c where c.d = g.day) as signups,
      (select count(*) from public.lumina_usage u where u.day = g.day) as active,
      (select count(*) from flags f where f.d = g.day and f.tracked and f.activated) as activated
    from generate_series(since, today, interval '1 day') g(day)
  ),
  errs as (
    select fingerprint, min(source) as source, min(kind) as kind, min(message) as message, min(place) as place,
           max(page) as page, max(version) as version, sum(count) as count, count(*) as days, max(last_at) as last_at
      from public.lumina_errors
     where day >= today - 6
     group by fingerprint
     order by sum(count) desc, max(last_at) desc
     limit 20
  )
  select jsonb_build_object(
    'days', days,
    'since', since,
    'today', today,
    'tracking_since', tracking_since,
    'total_users', (select count(*) from public.lumina_events where name = 'signup'),
    'signups', (select count(*) from flags),
    'first_message', (select count(*) from flags where messaged),
    'activation', jsonb_build_object(
      'eligible', (select count(*) from flags where tracked),
      'first_answer_ok', (select count(*) from flags where tracked and first_ok),
      'activated', (select count(*) from flags where tracked and activated)),
    'day1', jsonb_build_object(
      'eligible', (select count(*) from flags where d <= today - 1),
      'returned', (select count(*) from flags where d <= today - 1 and back_d1)),
    'day7', jsonb_build_object(
      'eligible', (select count(*) from flags where d <= today - 7),
      'returned', (select count(*) from flags where d <= today - 7 and back_d7)),
    'daily', coalesce((select jsonb_agg(to_jsonb(daily) order by day desc) from daily), '[]'::jsonb),
    'errors', coalesce((select jsonb_agg(to_jsonb(errs) - 'fingerprint' order by count desc, last_at desc) from errs), '[]'::jsonb),
    'errors_today', (select coalesce(sum(count), 0) from public.lumina_errors where day = today)
  ) into result;
  return result;
end;
$$;

revoke all on function public.lumina_admin_stats(integer) from public, anon;
grant execute on function public.lumina_admin_stats(integer) to authenticated;
