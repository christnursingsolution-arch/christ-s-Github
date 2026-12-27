-- =====================================================================
-- Update 145: add a second course to a learner's own file (Student file → Courses → "Add a second course"),
-- and say who pays for it: the learner, or the ACADEMY (bursary – the academy funds this course).
-- A learner may do at most two courses at the same time (main course + 1).
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- =====================================================================
alter table public.student_courses add column if not exists academy_funded boolean not null default false;
alter table public.student_courses add column if not exists funding_note text;

create or replace function public.add_student_course(
  _student_id uuid, _qualification_id uuid, _group_id uuid default null,
  _learning_mode text default null, _academy_funded boolean default false, _note text default null)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  s   public.students;
  g   public.learner_groups;
  _id uuid;
begin
  if not public.is_staff_admin(auth.uid()) then
    raise exception 'Only administrators can add a course';
  end if;
  select * into s from public.students where id = _student_id;
  if s.id is null then raise exception 'Learner not found'; end if;
  if s.status::text not in ('active', 'pending') then
    raise exception 'This learner is not registered at the moment – a course can only be added to a current learner.';
  end if;
  if _qualification_id is null then raise exception 'Choose the course.'; end if;
  if s.qualification_id = _qualification_id then
    raise exception 'The learner is already doing this course – choose a different course.';
  end if;
  if exists (select 1 from public.student_courses c where c.student_id = _student_id and c.status = 'active') then
    raise exception 'This learner already has a second course. A learner may do at most two courses at the same time.';
  end if;
  if _group_id is not null then
    select * into g from public.learner_groups where id = _group_id;
    if g.id is null then raise exception 'Class not found'; end if;
  end if;
  insert into public.student_courses (student_id, qualification_id, group_id, learning_mode, status, academy_funded, funding_note)
  values (_student_id, _qualification_id, _group_id,
          coalesce(nullif(_learning_mode, '')::public.learning_mode, g.learning_mode, s.learning_mode),
          'active', coalesce(_academy_funded, false), nullif(trim(coalesce(_note, '')), ''))
  returning id into _id;
  return _id;
end;
$$;
revoke all on function public.add_student_course(uuid, uuid, uuid, text, boolean, text) from public, anon;
grant execute on function public.add_student_course(uuid, uuid, uuid, text, boolean, text) to authenticated;

notify pgrst, 'reload schema';
