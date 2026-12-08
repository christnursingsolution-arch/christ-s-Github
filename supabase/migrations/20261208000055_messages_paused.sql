-- =====================================================================
-- CNS-IMS · 055 · Pause automatic messages for a learner
--
-- For existing (old) learners added to the system, whether one by one
-- or imported: while "messages paused" is on, the system sends them no
-- payment reminders, birthday wishes, timetable or uniform emails and
-- no bulk SMS. Everything else works as normal (class, attendance,
-- results, finance, reports). Switch it on again from the learner's
-- file, or for many learners at once from Student Management.
-- Every change is recorded in History.
--
-- Safe to run more than once.
-- =====================================================================

alter table public.students add column if not exists messages_paused boolean not null default false;
alter table public.students add column if not exists messages_paused_at timestamptz;
alter table public.students add column if not exists messages_paused_by uuid references auth.users (id) on delete set null;
create index if not exists students_messages_paused_idx on public.students (messages_paused) where messages_paused;

-- Who changed it and when, filled in automatically
create or replace function public.students_messages_paused_stamp()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if new.messages_paused then new.messages_paused_at := now(); new.messages_paused_by := auth.uid(); end if;
  elsif new.messages_paused is distinct from old.messages_paused then
    new.messages_paused_at := now();
    new.messages_paused_by := auth.uid();
  end if;
  return new;
end; $$;
drop trigger if exists students_messages_paused_stamp on public.students;
create trigger students_messages_paused_stamp before insert or update of messages_paused on public.students
  for each row execute function public.students_messages_paused_stamp();

-- History
create or replace function public.history_students_messages()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (tg_op = 'INSERT' and new.messages_paused) or (tg_op = 'UPDATE' and new.messages_paused is distinct from old.messages_paused) then
    perform public.record_event('registrations', 'status', 'learner', new.id::text,
      concat_ws(' ', new.first_names, new.surname) || ' (' || new.student_number || ')',
      case when new.messages_paused then 'Automatic messages paused' else 'Automatic messages switched on' end);
  end if;
  return null;
exception when others then
  return null; -- history must never stop the real work
end; $$;
drop trigger if exists students_history_messages on public.students;
create trigger students_history_messages after insert or update of messages_paused on public.students
  for each row execute function public.history_students_messages();
