-- =====================================================================
-- Update 154: in the Facilitator Portal a facilitator sees ONLY the learners
-- Management / Admin allocated to them:
--   • the learner's file has them as "Facilitator", or
--   • the learner is in a class (or second-course class) where they are the class facilitator
--     or teach one of that class's modules.
-- Teaching a course (Staff → courses) no longer shows every learner on that course.
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- =====================================================================

-- A class is "theirs" only when Management / Admin put them on that class.
create or replace function public.teaches_group(_user_id uuid, _group_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.learner_groups g where g.id = _group_id and g.facilitator_id = _user_id)
      or exists (select 1 from public.group_modules gm where gm.group_id = _group_id and gm.facilitator_id = _user_id);
$$;

create or replace function public.facilitates_student(_user_id uuid, _student_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.students s
    where s.id = _student_id
      and (s.facilitator_id = _user_id
           or (s.group_id is not null and public.teaches_group(_user_id, s.group_id)))
  ) or exists (
    select 1 from public.student_courses c
    where c.student_id = _student_id and c.status = 'active'
      and c.group_id is not null and public.teaches_group(_user_id, c.group_id)
  );
$$;

-- Messages: a facilitator and a learner see each other only when the learner is allocated to them.
create or replace function public.teaches_learner_login(_a uuid, _b uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.students s
    where s.user_id = _b and s.status in ('active', 'pending')
      and public.facilitates_student(_a, s.id));
$$;

-- Birthdays: a facilitator (who is not also admin / staff) sees only their own learners' birthdays.
create or replace function public.upcoming_birthdays(_days int default 30)
returns table (
  kind        text,
  person_id   uuid,
  first_names text,
  surname     text,
  birthday    date,
  days_away   int,
  detail      text
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  today date := (now() at time zone 'Africa/Johannesburg')::date;
  n int := least(greatest(coalesce(_days, 30), 0), 366);
  everyone boolean;
begin
  if auth.uid() is null or not (
       public.is_staff_admin(auth.uid())
       or public.has_role(auth.uid(), 'facilitator')
       or public.has_role(auth.uid(), 'staff')) then
    raise exception 'Not allowed';
  end if;
  everyone := public.is_staff_admin(auth.uid()) or public.has_role(auth.uid(), 'staff');

  return query
  with people as (
    select 'learner'::text as kind, s.id, s.first_names, s.surname,
           coalesce(s.date_of_birth, public.birth_date_from_id(s.id_number)) as dob,
           coalesce(g.name, q.title) as detail
      from public.students s
      left join public.learner_groups g on g.id = s.group_id
      left join public.qualifications q on q.id = s.qualification_id
     where s.status in ('pending', 'active')
       and (everyone or public.facilitates_student(auth.uid(), s.id))
    union all
    select 'staff', m.id, m.first_names, m.surname,
           coalesce(m.date_of_birth, public.birth_date_from_id(m.id_number)),
           m.job_title
      from public.staff_members m
     where m.is_active
  )
  select p.kind, p.id, p.first_names, p.surname, b.nb, (b.nb - today)::int, p.detail
    from people p
    cross join lateral (select public.next_birthday(p.dob, today) as nb) b
   where p.dob is not null and b.nb <= today + n
   order by b.nb, p.surname, p.first_names;
end;
$$;
revoke all on function public.upcoming_birthdays(int) from public;
grant execute on function public.upcoming_birthdays(int) to authenticated;

notify pgrst, 'reload schema';
