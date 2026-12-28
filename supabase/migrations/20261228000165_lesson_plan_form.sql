-- =====================================================================
-- Update 165: lesson plans are filled in on the system (the academy's lesson plan layout):
-- subject, topic, learning outcomes per day, knowledge module, teaching methods and resources.
-- Stored with the lesson plan (staff_submissions, category lesson_plan) – same review and bell.
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- =====================================================================
alter table public.staff_submissions add column if not exists plan jsonb;
notify pgrst, 'reload schema';
