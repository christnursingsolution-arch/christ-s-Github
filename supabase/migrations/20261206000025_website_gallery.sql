-- =====================================================================
-- CNS-IMS · Migration 025 · Website photo gallery
--   * photos at the bottom of the website (graduations, classes, events)
--   * managed in Website -> Photos
--   * starts with the two graduation photos
--
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- (Migrations 001-024 must already have been run.)
-- =====================================================================

alter table public.website_settings
  add column if not exists gallery_title text default 'Our graduates';

create table if not exists public.website_gallery (
  id          uuid primary key default gen_random_uuid(),
  image_path  text not null,
  caption     text,
  sort_order  integer not null default 0,
  published   boolean not null default true,
  created_at  timestamptz not null default now()
);

alter table public.website_gallery enable row level security;
drop policy if exists "Website gallery: everyone reads published" on public.website_gallery;
create policy "Website gallery: everyone reads published" on public.website_gallery for select to anon, authenticated
  using (published or public.is_staff_admin(auth.uid()));
drop policy if exists "Website gallery: admins manage" on public.website_gallery;
create policy "Website gallery: admins manage" on public.website_gallery for all to authenticated
  using (public.is_staff_admin(auth.uid())) with check (public.is_staff_admin(auth.uid()));
grant select on public.website_gallery to anon, authenticated;
grant insert, update, delete on public.website_gallery to authenticated;

insert into public.website_gallery (image_path, caption, sort_order)
select v.p, v.c, v.s
from (values
  ('/site/gallery-graduate-1.jpg', 'Certificate hand-over', 1),
  ('/site/gallery-graduation-2.jpg', 'Graduation ceremony', 2)
) as v(p, c, s)
where not exists (select 1 from public.website_gallery);

notify pgrst, 'reload schema';
