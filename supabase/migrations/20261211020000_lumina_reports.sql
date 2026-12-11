-- Lumina AI — reported replies.
--
-- When someone reports a reply in Lumina Bot (long-press a message →
-- Report), the app POSTs /api/report and the backend stores it here with
-- the user's own token. Users can add reports but can't read, change or
-- delete any, their own included. You read them in Supabase → Table
-- Editor → lumina_reports, or with the service key.
--
-- Run this whole file once in Supabase → SQL Editor. It is safe to run
-- again. Until it runs, /api/report answers 503 and the app says the
-- report couldn't be sent.

create table if not exists public.lumina_reports (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  app         text not null default 'bot' check (app in ('bot', 'web', 'ios', 'desktop', 'cli')),
  reason      text not null check (reason in ('harmful', 'wrong', 'inappropriate', 'other')),
  note        text check (char_length(note) <= 1000),
  model       text check (char_length(model) <= 80),
  companion   text check (char_length(companion) <= 80),
  message     text not null check (char_length(message) between 1 and 8000),
  -- the few messages before the reported one, [{role, text}], for context
  context     jsonb not null default '[]'::jsonb check (jsonb_typeof(context) = 'array'),
  status      text not null default 'new' check (status in ('new', 'reviewed', 'actioned', 'dismissed')),
  created_at  timestamptz not null default now()
);
create index if not exists lumina_reports_new on public.lumina_reports (created_at desc) where status = 'new';
create index if not exists lumina_reports_user on public.lumina_reports (user_id);

alter table public.lumina_reports enable row level security;

drop policy if exists "lumina_reports insert own" on public.lumina_reports;
create policy "lumina_reports insert own" on public.lumina_reports
  for insert to authenticated
  with check (user_id = auth.uid() and status = 'new');

-- No select, update or delete policies: only the service key reads reports.
revoke all on public.lumina_reports from anon;
grant insert on public.lumina_reports to authenticated;
