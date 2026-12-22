-- =====================================================================
-- CNS-IMS · Migration 124 · Hours bars follow the register's class type
--   The learner's knowledge / practical / workplace hours now count:
--     * the module chosen on the register (as before);
--     * "Both – knowledge & practical": half of the hours to knowledge and
--       half to practical (the second, practical module);
--     * a register with no module but a class type (knowledge or practical):
--       the hours go to that type.
--   Needs update 119 (class type on the register).
--
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- =====================================================================

create or replace view public.learner_hours with (security_invoker = true) as
with parts as (
  select a.student_id, a.status, a.hours,
         case
           when cs.session_type = 'both' and cs.second_module_id is not null then 0.5
           when cs.session_type = 'both' then 0.5
           else 1 end as share,
         coalesce(m.module_type::text,
                  case cs.session_type when 'practical' then 'practical' when 'knowledge' then 'knowledge' when 'both' then 'knowledge' end) as kind,
         true as main
  from public.attendance a
  join public.class_sessions cs on cs.id = a.session_id
  left join public.modules m on m.id = cs.module_id
  union all
  -- the practical half of a "both" class
  select a.student_id, a.status, a.hours, 0.5,
         coalesce(m2.module_type::text, 'practical'), false
  from public.attendance a
  join public.class_sessions cs on cs.id = a.session_id
  left join public.modules m2 on m2.id = cs.second_module_id
  where cs.session_type = 'both'
)
select
  student_id,
  coalesce(sum(hours * share) filter (where kind = 'knowledge'), 0)        as knowledge_hours,
  coalesce(sum(hours * share) filter (where kind = 'practical'), 0)        as practical_hours,
  coalesce(sum(hours * share) filter (where kind = 'work_experience'), 0)  as work_experience_hours,
  coalesce(sum(hours * share) filter (where kind is null), 0)              as unassigned_hours,
  coalesce(sum(hours) filter (where main), 0)                              as total_hours,
  count(*) filter (where main)                                             as sessions_recorded,
  count(*) filter (where main and status in ('present', 'late'))           as sessions_attended,
  count(*) filter (where main and status = 'absent')                       as sessions_absent
from parts
group by student_id;

grant select on public.learner_hours to authenticated;
