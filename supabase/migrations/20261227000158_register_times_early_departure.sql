-- =====================================================================
-- Update 158: register times.
--  • A lecturer only sets the class's start and end time on top of the register: every learner
--    marked present attended until the end. Lecturers can no longer type times per learner.
--  • Leaving early is only through the Early Departure form (CNS-F04) that Management or Admin
--    sign with the learner. Its date and "time leaving" go on that day's register by themselves:
--      – a class that day that started before the leaving time: the learner left at that time;
--      – a class that day that starts at or after the leaving time: "Excused – left early".
--    The hours on the learner's profile follow these times.
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- =====================================================================

-- The early departure of a learner on a day (the earliest time, if more than one form).
create or replace function public.early_departure_time(_student_id uuid, _day date)
returns time
language sql
stable
security definer
set search_path = public
as $$
  select min((f.details ->> 'leave_time')::time)
    from public.signed_forms f
   where f.student_id = _student_id and f.kind = 'early_departure'
     and f.details ->> 'leave_date' = to_char(_day, 'YYYY-MM-DD')
     and coalesce(f.details ->> 'leave_time', '') ~ '^\d{1,2}:\d{2}';
$$;

-- Runs before the hours are worked out (trigger names run in alphabetical order).
create or replace function public.attendance_early_departure_rules()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  cs record;
  t time;
begin
  -- Lecturers: no times per learner (Management / Admin may still correct them).
  if auth.uid() is not null and not public.is_staff_admin(auth.uid()) then
    if tg_op = 'INSERT' then
      new.arrival_time := null; new.departure_time := null;
    else
      new.arrival_time := old.arrival_time; new.departure_time := old.departure_time;
    end if;
  end if;
  -- An early departure form for that day.
  select s.session_date, s.start_time, s.end_time into cs from public.class_sessions s where s.id = new.session_id;
  if cs.session_date is not null then
    t := public.early_departure_time(new.student_id, cs.session_date);
    if t is not null then
      if cs.start_time >= t then
        if new.status in ('present', 'late') then
          new.status := 'excused';
          new.arrival_time := null; new.departure_time := null;
          new.notes := coalesce(nullif(new.notes, '') || ' · ', '') || 'Left early at ' || to_char(t, 'HH24:MI') || ' (early departure form)';
        end if;
      elsif new.status in ('present', 'late') and t < cs.end_time and (new.departure_time is null or new.departure_time > t) then
        new.departure_time := t;
      end if;
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists attendance_early_departure_rules on public.attendance;
create trigger attendance_early_departure_rules before insert or update on public.attendance
  for each row execute function public.attendance_early_departure_rules();

-- A new early departure form: put it on the registers already taken that day.
create or replace function public.early_departure_to_registers()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.kind = 'early_departure' and new.details ? 'leave_date' then
    begin
      update public.attendance a set updated_at = now()
        from public.class_sessions cs
       where cs.id = a.session_id and a.student_id = new.student_id
         and to_char(cs.session_date, 'YYYY-MM-DD') = new.details ->> 'leave_date';
    exception when others then null;
    end;
  end if;
  return null;
end;
$$;
drop trigger if exists early_departure_to_registers on public.signed_forms;
create trigger early_departure_to_registers after insert on public.signed_forms
  for each row execute function public.early_departure_to_registers();

notify pgrst, 'reload schema';
