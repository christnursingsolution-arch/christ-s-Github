-- =====================================================================
-- CNS-IMS · Migration 027 · Website layout choice
--   classic = green top with the photo next to the heading (the design)
--   photo   = big photo across the whole top, heading on the photo
--   light   = light and airy: white/mint top, rounded photo
-- Choose it in Website -> Home page & contact -> Website layout.
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- =====================================================================

alter table public.website_settings
  add column if not exists layout text not null default 'classic' check (layout in ('classic', 'photo', 'light'));

notify pgrst, 'reload schema';
