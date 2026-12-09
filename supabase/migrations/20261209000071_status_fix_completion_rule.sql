-- =====================================================================
-- CNS-IMS · Update 071
-- 1. Fixes: 'invalid input value for enum student_status: "deregistered"'
--    when changing a learner's status. The deregistration guard compared
--    the learner status with the course word 'deregistered'.
-- 2. A learner (or one of their courses) can only be set to Completed
--    once the course has run for its full duration:
--      end date = the class/group end date, or otherwise
--                 start date (group start or registration date) + course duration.
--    If no duration is recorded for the course, there is no limit.
-- =====================================================================

create or replace function public.guard_deregistration()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(current_setting('cns.approved_action', true), '') = 'on' or auth.uid() is null then
    return new;
  end if;
  if tg_table_name = 'students' then
    if new.status::text = 'withdrawn' and old.status::text is distinct from 'withdrawn' then
      raise exception 'Deregistering a learner needs management approval. Use "No longer a student" or "Deregister" on the learner''s file.';
    end if;
  elsif new.status::text = 'deregistered' and old.status::text is distinct from 'deregistered' then
    raise exception 'Deregistering a learner needs management approval. Use "Deregister" on the learner''s file.';
  end if;
  return new;
end;
$$;

-- "12 months", "18 Months", "1 year", "6 weeks", "10 days" -> interval
create or replace function public.duration_to_interval(_text text)
returns interval
language plpgsql
immutable
as $$
declare
  m text[];
  n numeric;
begin
  if _text is null then return null; end if;
  m := regexp_match(lower(_text), '([0-9]+(?:[.,][0-9]+)?)\s*(?:-|to)?\s*(?:[0-9]+(?:[.,][0-9]+)?)?\s*(year|yr|month|mnth|week|wk|day)');
  if m is null then return null; end if;
  n := replace(m[1], ',', '.')::numeric;
  return case
    when m[2] in ('year', 'yr') then make_interval(months => round(n * 12)::int)
    when m[2] in ('month', 'mnth') then make_interval(months => round(n)::int)
    when m[2] in ('week', 'wk') then make_interval(days => round(n * 7)::int)
    else make_interval(days => round(n)::int)
  end;
end;
$$;

-- When may this course be marked completed? null = no limit known.
create or replace function public.course_completion_date(_qualification_id uuid, _group_id uuid, _start date)
returns date
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  g_start date;
  g_end date;
  q record;
  dur interval;
  wdur text;
begin
  if _group_id is not null then
    select start_date, end_date into g_start, g_end from public.learner_groups where id = _group_id;
    if g_end is not null then return g_end; end if;
  end if;
  if _qualification_id is null then return null; end if;
  select * into q from public.qualifications where id = _qualification_id;
  select wc.duration into wdur from public.website_courses wc
    where wc.qualification_id = _qualification_id order by wc.published desc limit 1;
  dur := coalesce(public.duration_to_interval(nullif(trim(to_jsonb(q) ->> 'duration_text'), '')),
                  public.duration_to_interval(wdur),
                  case when (to_jsonb(q) ->> 'monthly_payments') ~ '^[0-9]+$'
                       then make_interval(months => (to_jsonb(q) ->> 'monthly_payments')::int) end);
  if dur is null then return null; end if;
  return (coalesce(g_start, _start, current_date) + dur)::date;
end;
$$;

-- For the screen: when can this learner be marked completed?
create or replace function public.student_completion_date(_student_id uuid)
returns date
language sql
stable
security definer
set search_path = public
as $$
  select public.course_completion_date(s.qualification_id, s.group_id, s.registration_date)
  from public.students s where s.id = _student_id;
$$;
grant execute on function public.student_completion_date(uuid) to authenticated;

create or replace function public.guard_completion()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  _done date;
begin
  if new.status::text <> 'completed' then return new; end if;
  if tg_op = 'UPDATE' and old.status::text = 'completed' then return new; end if;
  if auth.uid() is null then return new; end if;
  if tg_table_name = 'students' then
    _done := public.course_completion_date(new.qualification_id, new.group_id, new.registration_date);
  else
    _done := public.course_completion_date(new.qualification_id, new.group_id, new.started_at);
  end if;
  if _done is not null and _done > current_date then
    raise exception 'This learner can only be marked Completed once the course has run its full duration – from % onwards.', to_char(_done, 'DD Mon YYYY')
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

drop trigger if exists students_guard_completion on public.students;
create trigger students_guard_completion before insert or update of status on public.students
  for each row execute function public.guard_completion();
drop trigger if exists student_courses_guard_completion on public.student_courses;
-- (courses: only when changed later; enrolment itself records earlier finished courses)
create trigger student_courses_guard_completion before update of status on public.student_courses
  for each row execute function public.guard_completion();
