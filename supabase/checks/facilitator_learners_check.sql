-- CHECK ONLY (changes nothing): why does a facilitator see no learners?
-- One row per facilitator and class. Read the "reason" column.
with fac as (
  select p.id, coalesce(nullif(trim(p.full_name), ''), p.email) as facilitator
    from public.profiles p join public.user_roles r on r.user_id = p.id and r.role = 'facilitator'
),
link as (
  select f.id as fid, g.id as gid, 'class facilitator' as how
    from fac f join public.learner_groups g on g.facilitator_id = f.id
  union
  select f.id, gm.group_id, 'teaches a module'
    from fac f join public.group_modules gm on gm.facilitator_id = f.id
)
select f.facilitator,
       coalesce(g.name, '— no class —') as class,
       string_agg(distinct l.how, ', ') as allocated_as,
       coalesce(g.not_started, false) as class_marked_not_started,
       (select count(*) from public.students s where s.group_id = g.id and s.status in ('active','pending')) as learners_in_class,
       (select count(*) from public.students s where s.group_id = g.id and s.status in ('active','pending') and s.not_started) as learners_marked_not_started,
       (select count(*) from public.students s where s.facilitator_id = f.id and s.status in ('active','pending')) as learners_allocated_directly,
       case
         when g.id is null then 'NOT ALLOCATED to any class: Settings -> Classes & intakes -> choose her as facilitator'
         when coalesce(g.not_started, false) then 'CLASS IS MARKED "NOT STARTED" (2027): press "Class started" on the class'
         when (select count(*) from public.students s where s.group_id = g.id and s.status in ('active','pending')) = 0 then 'CLASS HAS NO LEARNERS: put the learners in this class on their file'
         when (select count(*) from public.students s where s.group_id = g.id and s.status in ('active','pending') and not s.not_started) = 0 then 'ALL LEARNERS MARKED "NOT STARTED": press "Course started" on each learner (or Class started)'
         else 'OK – she should see them'
       end as reason
  from fac f
  left join link l on l.fid = f.id
  left join public.learner_groups g on g.id = l.gid
 group by f.id, f.facilitator, g.id, g.name, g.not_started
 order by f.facilitator, class;
