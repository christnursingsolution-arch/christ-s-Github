-- =====================================================================
-- Update 167: a facilitator's birthday list shows ONLY the learners in their own classes
-- (no staff birthdays, no other classes). Management, Admin and Staff see everyone as before.
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- =====================================================================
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
     where m.is_active and everyone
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
