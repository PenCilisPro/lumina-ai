-- Lumina AI — connectors (GitHub, Google Workspace, any remote MCP server).
--
-- One row per connected service. `secret` holds the access token or
-- refresh token, encrypted by the server (AES-256-GCM with the
-- LUMINA_CONNECTOR_KEY env var) before it is stored, so a database leak
-- alone doesn't expose anyone's GitHub or Google account.
--
-- Only the server touches this table, with the service-role key, after
-- checking who the caller is (server/connectors.js). RLS is on with NO
-- policies: the browser's anon/authenticated roles can't read or write a
-- single row, not even their own ciphertext.
--
-- Rows go with the user (ON DELETE CASCADE) when the account is deleted.
-- Run once in Supabase → SQL Editor. Safe to run again.

create table if not exists public.lumina_connectors (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  kind       text not null check (kind in ('github', 'google', 'mcp')),
  label      text not null check (char_length(label) between 1 and 60),
  url        text check (url is null or char_length(url) <= 500),
  account    text check (account is null or char_length(account) <= 200),  -- "octocat", "me@gmail.com"
  secret     text not null check (char_length(secret) <= 8000),            -- encrypted, base64
  created_at timestamptz not null default now()
);
create index if not exists lumina_connectors_user on public.lumina_connectors (user_id);
-- one GitHub and one Google per account; any number of custom MCP servers
create unique index if not exists lumina_connectors_one_builtin
  on public.lumina_connectors (user_id, kind) where kind in ('github', 'google');

alter table public.lumina_connectors enable row level security;
revoke all on public.lumina_connectors from anon, authenticated;
