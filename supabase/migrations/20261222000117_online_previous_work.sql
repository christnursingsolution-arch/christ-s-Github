-- =====================================================================
-- CNS-IMS · Migration 117 · Online classes: work done before the new portal
--   Management types, per online class, the assessments already handed in
--   and the class average from the previous system. The learner's
--   "My Progress" adds these to the work handed in on the new portal.
--
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- =====================================================================

alter table public.learner_groups
  add column if not exists prev_tasks_done  integer      check (prev_tasks_done is null or prev_tasks_done >= 0),
  add column if not exists prev_tasks_total integer      check (prev_tasks_total is null or prev_tasks_total >= 0),
  add column if not exists prev_average     numeric(5,2) check (prev_average is null or (prev_average >= 0 and prev_average <= 100));

comment on column public.learner_groups.prev_tasks_done  is 'Assessments handed in on the previous system (update 117)';
comment on column public.learner_groups.prev_tasks_total is 'Assessments set on the previous system (update 117)';
comment on column public.learner_groups.prev_average     is 'Class average % on the previous system (update 117)';

notify pgrst, 'reload schema';
