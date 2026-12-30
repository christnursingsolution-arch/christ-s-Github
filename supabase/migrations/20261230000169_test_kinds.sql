-- =====================================================================
-- Update 169: KIND OF TEST on assessments (class test, quiz, assignment, oral, project,
-- case study, exam, practical, workplace …) so facilitators can capture the marks of every
-- test they gave. Marks go onto each learner's profile and learner report as before.
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- =====================================================================
alter table public.assessments add column if not exists category text;
alter table public.assessments drop constraint if exists assessments_category_check;
alter table public.assessments add constraint assessments_category_check check (category is null or category in
  ('class_test', 'quiz', 'assignment', 'oral', 'project', 'case_study', 'presentation', 'exam', 'practical', 'workplace', 'other'));
notify pgrst, 'reload schema';
