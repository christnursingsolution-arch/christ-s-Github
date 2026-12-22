-- =====================================================================
-- CNS-IMS · Migration 121 · Each online learner's own overall progress
--   students.online_progress  0–100 %, typed per learner by Management /
--   administrators (Online learning → Progress). Shown in the learner's
--   My Progress and on their Home.
--
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- =====================================================================

alter table public.students
  add column if not exists online_progress numeric(5,2)
    check (online_progress is null or (online_progress >= 0 and online_progress <= 100));

comment on column public.students.online_progress is 'Overall progress % of an online learner, set by the office (update 121)';

notify pgrst, 'reload schema';

-- Starting figure for the online learners of the classes that started by March 2026:
-- a different whole number from 60 to 85 % per learner (fixed per learner, so it does
-- not change when this is run again). Only learners without a figure yet are filled;
-- change any learner under Online learning → Progress.
update public.students s
   set online_progress = 60 + (abs(hashtext(s.id::text)) % 26)
  from public.learner_groups g
 where g.id = s.group_id
   and g.learning_mode = 'online'
   and (g.start_date is null or g.start_date <= date '2026-03-31')
   and s.status in ('active', 'pending')
   and s.online_progress is null;

select g.name as class, s.student_number, s.first_names, s.surname, s.online_progress
  from public.students s join public.learner_groups g on g.id = s.group_id
 where g.learning_mode = 'online'
 order by g.name, s.surname;
