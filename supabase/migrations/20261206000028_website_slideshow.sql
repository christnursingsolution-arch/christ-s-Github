-- =====================================================================
-- CNS-IMS · Migration 028 · Slideshow at the top of the website
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- (Migration 027 must already have been run.)
-- The main picture shows first; the photos in hero_slides follow,
-- fading from one to the next.
-- =====================================================================

do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'website_settings' and column_name = 'hero_slides'
  ) then
    alter table public.website_settings
      add column hero_slides text[] not null default '{}',
      add column hero_slide_seconds int not null default 5 check (hero_slide_seconds between 3 and 15);
    -- Start the slideshow with photos that came with the design.
    update public.website_settings set hero_slides = array[
      '/site/clinical-nursing-skills.jpg',
      '/site/gallery-graduates-2.jpg',
      '/site/home-based-care-worker.jpg'
    ];
  end if;
end $$;

alter table public.website_settings drop constraint if exists website_settings_hero_slides_max;
alter table public.website_settings
  add constraint website_settings_hero_slides_max check (coalesce(array_length(hero_slides, 1), 0) <= 12);

notify pgrst, 'reload schema';
