-- Lumina AI — generated images saved to the user's account.
--
-- Until now a generated image lived only on the device that made it
-- (/api/images returns the picture and keeps nothing). This adds:
-- - a private Storage bucket, lumina-images, where each user's pictures
--   sit under a folder named after their user id;
-- - a table, lumina_images, with one row per picture (prompt, shape,
--   style, where the file is). Deleting keeps a small marker
--   (deleted = true) so other devices learn about it.
-- The apps read and write their own rows and files directly with the
-- user's session; RLS and the Storage policies limit every statement to
-- the signed-in user's own images. Nothing is public.
--
-- Run once in Supabase → SQL Editor. Safe to run again.

create table if not exists public.lumina_images (
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id         text not null check (char_length(id) between 1 and 100),
  prompt     text not null default '' check (char_length(prompt) <= 2000),
  aspect     text not null default '1:1' check (char_length(aspect) <= 10),
  style      text not null default 'none' check (char_length(style) <= 20),
  seed       bigint,
  width      integer not null default 1024,
  height     integer not null default 1024,
  path       text not null check (char_length(path) <= 300),  -- object name in lumina-images
  created_at bigint not null,                                  -- making device's clock, ms
  deleted    boolean not null default false,
  synced_at  timestamptz not null default now(),
  primary key (user_id, id)
);
create index if not exists lumina_images_pull on public.lumina_images (user_id, synced_at);

create or replace function public.lumina_images_touch()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.synced_at := clock_timestamp();
  return new;
end;
$$;

drop trigger if exists lumina_images_touch on public.lumina_images;
create trigger lumina_images_touch
  before insert or update on public.lumina_images
  for each row execute function public.lumina_images_touch();

alter table public.lumina_images enable row level security;

drop policy if exists "own images: read" on public.lumina_images;
create policy "own images: read" on public.lumina_images
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "own images: add" on public.lumina_images;
create policy "own images: add" on public.lumina_images
  for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists "own images: change" on public.lumina_images;
create policy "own images: change" on public.lumina_images
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists "own images: remove" on public.lumina_images;
create policy "own images: remove" on public.lumina_images
  for delete to authenticated using (user_id = (select auth.uid()));

revoke all on public.lumina_images from anon;
grant select, insert, update, delete on public.lumina_images to authenticated;

-- Storage: private bucket, 10 MB per picture, images only.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('lumina-images', 'lumina-images', false, 10485760, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Each user only touches files under "<their user id>/".
drop policy if exists "lumina images: read own" on storage.objects;
create policy "lumina images: read own" on storage.objects
  for select to authenticated
  using (bucket_id = 'lumina-images' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "lumina images: add own" on storage.objects;
create policy "lumina images: add own" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'lumina-images' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "lumina images: change own" on storage.objects;
create policy "lumina images: change own" on storage.objects
  for update to authenticated
  using (bucket_id = 'lumina-images' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'lumina-images' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "lumina images: remove own" on storage.objects;
create policy "lumina images: remove own" on storage.objects
  for delete to authenticated
  using (bucket_id = 'lumina-images' and (storage.foldername(name))[1] = (select auth.uid())::text);
