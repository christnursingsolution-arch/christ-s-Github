-- =====================================================================
-- Update 163: a class or learner with registers has STARTED – automatically.
-- Update 157 also marked learners "not started" when their fee plan starts in 2027,
-- even when they are already in class. Now:
--  • A class that has a register on or before today is started, with all its learners.
--  • A learner who is on a register on or before today is started.
--  • From now on, every register taken does this by itself (no button needed).
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- =====================================================================

-- 1. Now: classes with registers already taken.
update public.learner_groups g set not_started = false
 where g.not_started
   and exists (select 1 from public.class_sessions cs where cs.group_id = g.id and cs.session_date <= current_date);

-- Their learners (also those marked by the 2027 fee plan).
update public.students s set not_started = false
 where s.not_started
   and s.group_id is not null
   and exists (select 1 from public.class_sessions cs where cs.group_id = s.group_id and cs.session_date <= current_date);

-- Learners on a register (e.g. a second course).
update public.students s set not_started = false
 where s.not_started
   and exists (select 1 from public.attendance a join public.class_sessions cs on cs.id = a.session_id
               where a.student_id = s.id and cs.session_date <= current_date);

-- 2. From now on: a register on or before today starts the class and its learners.
create or replace function public.register_starts_class()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.group_id is not null and new.session_date <= current_date then
    update public.learner_groups g set not_started = false where g.id = new.group_id and g.not_started;
    update public.students s set not_started = false
     where s.group_id = new.group_id and s.not_started and s.status in ('active', 'pending');
  end if;
  return null;
end;
$$;
drop trigger if exists register_starts_class on public.class_sessions;
create trigger register_starts_class after insert or update of session_date on public.class_sessions
  for each row execute function public.register_starts_class();

-- A learner marked on a register has started.
create or replace function public.register_starts_learner()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.students s set not_started = false
   where s.id = new.student_id and s.not_started
     and exists (select 1 from public.class_sessions cs where cs.id = new.session_id and cs.session_date <= current_date);
  return null;
end;
$$;
drop trigger if exists register_starts_learner on public.attendance;
create trigger register_starts_learner after insert on public.attendance
  for each row execute function public.register_starts_learner();

notify pgrst, 'reload schema';
