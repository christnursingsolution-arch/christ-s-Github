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
