-- =====================================================================
-- CNS-IMS · Migration 118 · "campus" -> "institution" in form templates
--   Only the form templates' wording (signed forms already signed stay
--   exactly as they were signed).
--
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- =====================================================================

update public.form_templates
   set body = replace(replace(body, 'Campus', 'Institution'), 'campus', 'institution')
 where body ilike '%campus%';

update public.form_templates
   set title = replace(replace(title, 'Campus', 'Institution'), 'campus', 'institution')
 where title ilike '%campus%';
