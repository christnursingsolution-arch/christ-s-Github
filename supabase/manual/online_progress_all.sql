-- ONE-STEP: online learners' progress (updates 117, 120 and 121 together). Safe to run more than once.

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

-- =====================================================================
-- CNS-IMS · Migration 120 · Online classes: dates and overall standing
--   * prev_standing: Management's overall standing for an online class
--     (excellent / good / satisfactory), shown in the learner's My Progress.
--   * The online classes that started in February 2026 (or have no dates
--     yet) get: start 1 Feb 2026, end 28 Feb 2027, standing "good".
--     Classes that start later (new groups) are not touched.
--
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- =====================================================================

alter table public.learner_groups
  add column if not exists prev_standing text
    check (prev_standing is null or prev_standing in ('excellent', 'good', 'satisfactory'));

comment on column public.learner_groups.prev_standing is 'Overall standing of an online class, set by Management (update 120)';

update public.learner_groups
   set start_date = coalesce(start_date, date '2026-02-01'),
       end_date   = date '2027-02-28',
       prev_standing = coalesce(prev_standing, 'good')
 where learning_mode = 'online'
   and is_active
   and (start_date is null or start_date <= date '2026-03-31');

-- Show what was changed.
select name, start_date, end_date, prev_standing
  from public.learner_groups
 where learning_mode = 'online'
 order by name;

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
