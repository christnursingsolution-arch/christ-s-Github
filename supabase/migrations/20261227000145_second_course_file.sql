-- =====================================================================
-- Update 145: the same person may have a second learner file for a DIFFERENT course
-- (e.g. a learner on a bursary doing two courses at once). The same course twice is
-- still refused. Mark the second file as "Academy bursary" when the academy pays.
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- =====================================================================

-- One file per person PER COURSE (was: one file per person).
alter table public.students drop constraint if exists students_id_number_key;
create unique index if not exists students_one_file_per_course
  on public.students (public.id_norm(id_number), qualification_id)
  where public.id_norm(id_number) <> '' and qualification_id is not null;

create or replace function public.students_one_per_id()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  _other record;
begin
  if public.id_norm(new.id_number) = '' then return new; end if;
  select s.student_number, s.first_names, s.surname, q.title into _other
  from public.students s left join public.qualifications q on q.id = s.qualification_id
  where s.id <> new.id and public.id_norm(s.id_number) = public.id_norm(new.id_number)
    and (s.qualification_id is not distinct from new.qualification_id or new.qualification_id is null)
  limit 1;
  if found then
    raise exception 'A learner with ID / passport number % already has a file for this course: % % (%, %). A second file is only possible for a DIFFERENT course – choose the other course, or open that learner instead.',
      new.id_number, _other.first_names, _other.surname, _other.student_number, coalesce(_other.title, 'no course');
  end if;
  return new;
end;
$$;
drop trigger if exists students_one_per_id on public.students;
create trigger students_one_per_id before insert or update of id_number, qualification_id on public.students
  for each row execute function public.students_one_per_id();

create or replace function public.duplicate_people()
returns table (grp text, kind text, id uuid, name text, ref text, status text, id_number text,
               phone text, email text, course text, has_login boolean, created_at timestamptz)
language sql
stable
security definer
set search_path = public
as $$
  with people as (
    select 'learner'::text as kind, s.id, trim(s.first_names || ' ' || s.surname) as name, s.student_number as ref,
           s.status::text as status, s.id_number, s.phone, s.email, q.title as course, s.user_id is not null as has_login, s.created_at,
           public.id_norm(s.id_number) as idn, lower(trim(s.first_names || ' ' || s.surname)) as nm,
           regexp_replace(coalesce(s.phone, ''), '\D', '', 'g') as ph, lower(trim(coalesce(s.email, ''))) as em,
           s.application_id as linked_app
    from public.students s left join public.qualifications q on q.id = s.qualification_id
    union all
    select 'application', a.id, trim(a.first_names || ' ' || a.surname), a.reference_number,
           a.status::text, a.id_number, a.phone, a.email, q.title, false, a.created_at,
           public.id_norm(a.id_number), lower(trim(a.first_names || ' ' || a.surname)),
           regexp_replace(coalesce(a.phone, ''), '\D', '', 'g'), lower(trim(coalesce(a.email, ''))), null
    from public.applications a left join public.qualifications q on q.id = a.qualification_id
    where a.student_id is null and a.status::text not in ('rejected', 'withdrawn')
      and not exists (select 1 from public.students s where s.application_id = a.id)
  ),
  keys as (
    select p.*, 'id:' || p.idn as k from people p where p.idn <> ''
    union all
    select p.*, 'np:' || p.nm || '|' || p.ph from people p where length(p.ph) >= 9
    union all
    select p.*, 'ne:' || p.nm || '|' || p.em from people p where p.em like '%@%'
  ),
  groups as (
    select k from keys group by k
    having count(distinct id) > 1
       -- The same person on purpose with one learner file per course (update 145) is not a duplicate.
       and not (bool_and(kind = 'learner') and count(distinct coalesce(course, '')) = count(distinct id))
  )
  select distinct on (g.k, x.id) g.k, x.kind, x.id, x.name, x.ref, x.status, x.id_number, x.phone, x.email, x.course, x.has_login, x.created_at
  from groups g join keys x on x.k = g.k
  where public.is_staff_admin(auth.uid())
  order by g.k, x.id;
$$;
revoke all on function public.duplicate_people() from public, anon;
grant execute on function public.duplicate_people() to authenticated;

notify pgrst, 'reload schema';
