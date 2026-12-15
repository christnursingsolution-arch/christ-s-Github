-- 095: Day report and class list for every staff portal (Management, administrators,
-- facilitators and other staff) – never learners.
-- Other staff only get names, student numbers and attendance marks: no ID numbers,
-- addresses or other personal details (POPIA).

create or replace function public.attendance_may_view(_group_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null and (
    public.is_staff_admin(auth.uid())
    or public.has_role(auth.uid(), 'staff')
    or (public.has_role(auth.uid(), 'facilitator') and (
      exists (select 1 from public.learner_groups g where g.id = _group_id and g.facilitator_id = auth.uid())
      or exists (select 1 from public.group_modules gm where gm.group_id = _group_id and gm.facilitator_id = auth.uid())
    ))
  );
$$;

-- Classes this person may see in the reports.
create or replace function public.attendance_report_groups()
returns table (id uuid, name text, qualification_id uuid, course text, facilitator_id uuid, facilitator text, is_active boolean)
language sql
stable
security definer
set search_path = public
as $$
  select g.id, g.name, g.qualification_id, q.title, g.facilitator_id, p.full_name, g.is_active
  from public.learner_groups g
  left join public.qualifications q on q.id = g.qualification_id
  left join public.profiles p on p.id = g.facilitator_id
  where public.attendance_may_view(g.id)
  order by g.is_active desc, g.name;
$$;

-- Learners in a class (main course or second course), alphabetical.
create or replace function public.attendance_class_list(_group_id uuid)
returns table (id uuid, first_names text, surname text, student_number text, status text)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.attendance_may_view(_group_id) then
    raise exception 'You may not see this class list.';
  end if;
  return query
    select s.id, s.first_names, s.surname, s.student_number, s.status::text
    from public.students s
    where s.status::text in ('active', 'pending')
      and (s.group_id = _group_id
        or exists (select 1 from public.student_courses c where c.student_id = s.id and c.group_id = _group_id and c.status = 'active'))
    order by lower(s.surname), lower(s.first_names);
end;
$$;

-- Every register taken on a day, per class, with each learner's marks.
create or replace function public.attendance_day(_date date, _group_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  _out jsonb := '[]'::jsonb;
  _gid uuid;
  _sessions jsonb;
  _roster jsonb;
begin
  if auth.uid() is null then raise exception 'Please sign in.'; end if;
  if _group_id is not null and not public.attendance_may_view(_group_id) then
    raise exception 'You may not see this class.';
  end if;

  for _gid in
    select distinct x.gid from (
      select _group_id as gid where _group_id is not null
      union
      select cs.group_id from public.class_sessions cs
      where cs.session_date = _date and _group_id is null and public.attendance_may_view(cs.group_id)
    ) x
  loop
    select coalesce(jsonb_agg(jsonb_build_object(
        'id', cs.id, 'group_id', cs.group_id, 'module_id', cs.module_id,
        'module', coalesce(m.code, m.title), 'start_time', cs.start_time, 'end_time', cs.end_time,
        'status', cs.status, 'delivery', cs.delivery,
        'attendance', coalesce((select jsonb_agg(jsonb_build_object('student_id', a.student_id, 'status', a.status))
                                from public.attendance a where a.session_id = cs.id), '[]'::jsonb)
      ) order by cs.start_time), '[]'::jsonb)
      into _sessions
      from public.class_sessions cs
      left join public.modules m on m.id = cs.module_id
      where cs.group_id = _gid and cs.session_date = _date and cs.status <> 'cancelled';

    -- The class, plus anyone marked that day who has since left it.
    select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'first_names', s.first_names, 'surname', s.surname,
        'student_number', s.student_number) order by lower(s.surname), lower(s.first_names)), '[]'::jsonb)
      into _roster
      from public.students s
      where (s.status::text in ('active', 'pending')
          and (s.group_id = _gid
            or exists (select 1 from public.student_courses c where c.student_id = s.id and c.group_id = _gid and c.status = 'active')))
        or exists (select 1 from public.attendance a join public.class_sessions cs on cs.id = a.session_id
                   where a.student_id = s.id and cs.group_id = _gid and cs.session_date = _date);

    _out := _out || jsonb_build_array(jsonb_build_object('group_id', _gid, 'sessions', _sessions, 'roster', _roster));
  end loop;
  return _out;
end;
$$;

revoke all on function public.attendance_may_view(uuid) from public, anon;
revoke all on function public.attendance_report_groups() from public, anon;
revoke all on function public.attendance_class_list(uuid) from public, anon;
revoke all on function public.attendance_day(date, uuid) from public, anon;
grant execute on function public.attendance_may_view(uuid) to authenticated;
grant execute on function public.attendance_report_groups() to authenticated;
grant execute on function public.attendance_class_list(uuid) to authenticated;
grant execute on function public.attendance_day(date, uuid) to authenticated;
