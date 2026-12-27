-- =====================================================================
-- Update 157: learners and classes whose course has NOT STARTED yet (e.g. the 2027 intake)
-- are hidden from the Facilitator Portal: no learner files, no classes, no registers,
-- no marks, no messages. Management / Admin press "Course started" when the course begins;
-- from then on the lecturer sees them.
-- Run after 154 and 156. Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- =====================================================================
alter table public.learner_groups add column if not exists not_started boolean not null default false;
alter table public.students add column if not exists not_started boolean not null default false;

-- The 2027 intake: classes starting in 2027 or later, their learners, and learners whose
-- school fees start in 2027 or later.
update public.learner_groups g set not_started = true
 where g.not_started = false and g.start_date >= date '2027-01-01';
update public.students s set not_started = true
 where s.not_started = false
   and s.status in ('active', 'pending')
   and (s.group_id in (select g.id from public.learner_groups g where g.not_started)
        or s.id in (select p.student_id from public.student_fee_plans p where p.first_month >= date '2027-01-01'));

-- A learner placed in a class that has not started is not started either.
create or replace function public.student_follows_class_start()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.group_id is not null and (tg_op = 'INSERT' or new.group_id is distinct from old.group_id)
     and exists (select 1 from public.learner_groups g where g.id = new.group_id and g.not_started) then
    new.not_started := true;
  end if;
  return new;
end;
$$;
drop trigger if exists student_follows_class_start on public.students;
create trigger student_follows_class_start before insert or update of group_id on public.students
  for each row execute function public.student_follows_class_start();

-- "Course started" on a class: its learners are started too.
create or replace function public.class_started_learners()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if old.not_started and not new.not_started then
    update public.students s set not_started = false where s.group_id = new.id and s.not_started;
  elsif not old.not_started and new.not_started then
    update public.students s set not_started = true where s.group_id = new.id and not s.not_started and s.status in ('active', 'pending');
  end if;
  return null;
end;
$$;
drop trigger if exists class_started_learners on public.learner_groups;
create trigger class_started_learners after update of not_started on public.learner_groups
  for each row execute function public.class_started_learners();

-- Facilitators: a class that has not started is not theirs yet.
create or replace function public.teaches_group(_user_id uuid, _group_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.learner_groups g where g.id = _group_id and not g.not_started
                   and (g.facilitator_id = public.rights_uid(_user_id)
                        or exists (select 1 from public.group_modules gm where gm.group_id = g.id and gm.facilitator_id = public.rights_uid(_user_id))));
$$;

-- Facilitators: a learner whose course has not started is not theirs yet.
create or replace function public.facilitates_student(_user_id uuid, _student_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.students s
    where s.id = _student_id and not s.not_started
      and (s.facilitator_id = public.rights_uid(_user_id)
           or (s.group_id is not null and public.teaches_group(_user_id, s.group_id)))
  ) or exists (
    select 1 from public.student_courses c
    join public.students s on s.id = c.student_id and not s.not_started
    where c.student_id = _student_id and c.status = 'active'
      and c.group_id is not null and public.teaches_group(_user_id, c.group_id)
  );
$$;

-- Facilitators no longer see classes that have not started in their lists.
drop policy if exists "Groups: staff read" on public.learner_groups;
create policy "Groups: staff read" on public.learner_groups
  for select to authenticated
  using (public.is_staff_admin(auth.uid()) or (public.has_role(auth.uid(), 'facilitator') and not not_started));

-- Management / Admin: "Course started" (or back to "not started") for a class or one learner.
create or replace function public.set_course_started(_group_id uuid, _student_id uuid, _started boolean)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  cnt integer := 0;
begin
  if not public.is_staff_admin(auth.uid()) then raise exception 'Only Management or Admin can do this'; end if;
  if _group_id is not null then
    update public.learner_groups g set not_started = not _started where g.id = _group_id;
    select count(*) into cnt from public.students s where s.group_id = _group_id and s.status in ('active', 'pending');
  end if;
  if _student_id is not null then
    update public.students s set not_started = not _started where s.id = _student_id;
    cnt := cnt + 1;
  end if;
  return cnt;
end;
$$;
revoke all on function public.set_course_started(uuid, uuid, boolean) from public, anon;
grant execute on function public.set_course_started(uuid, uuid, boolean) to authenticated;

notify pgrst, 'reload schema';
