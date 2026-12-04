-- Lumina AI — connectors: per-connector "Allow actions".
-- Off: Lumina only offers a custom MCP server's tools that the server
-- marks read-only (readOnlyHint). On: every tool it offers.
-- Run once in Supabase → SQL Editor. Safe to run again.
alter table public.lumina_connectors add column if not exists allow_actions boolean not null default false;
