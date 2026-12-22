-- =====================================================================
-- CNS-IMS · Migration 115 · Online learning: pictures
--   Adds the work type "picture" so Management, admin and facilitators
--   can put pictures online for a class (videos could already be
--   uploaded as a file, up to 50 MB).
--
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- =====================================================================

alter table public.online_items drop constraint if exists online_items_kind_check;
alter table public.online_items add constraint online_items_kind_check
  check (kind in ('video', 'link', 'textbook', 'notes', 'task', 'picture'));
