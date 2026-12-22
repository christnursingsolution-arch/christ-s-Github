-- =====================================================================
-- CNS-IMS · Migration 127 · One person = one learner file (duplicates)
--   * duplicate_people(): learners and applications that look like the same
--     person (same ID / passport number, or same name and surname with the
--     same cellphone or email).
--   * merge_students(keep, remove): moves everything of the duplicate learner
--     (registers, payments, fees, documents, forms, marks, messages, login …)
--     to the learner kept, fills the kept learner's empty details from the
--     duplicate, then removes the duplicate.
--   * link_application(application, student): links a (provisionally accepted)
--     application to the existing learner; a second application of the same
--     person is merged into the learner's own application.
--   * merge_applications(keep, remove): two applications of the same person.
--   * From now on a learner cannot be added with an ID / passport number that
--     another learner already has, and enrolling an application finds the
--     learner even if the ID number was typed with spaces or dashes.
--   Management and administrators only.
--
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- =====================================================================

create or replace function public.id_norm(_v text)
returns text language sql immutable as $$
  select upper(regexp_replace(coalesce(_v, ''), '[\s-]', '', 'g'));
$$;

-- ---------------------------------------------------------------- block new duplicates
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
  select s.student_number, s.first_names, s.surname into _other
  from public.students s
  where s.id <> new.id and public.id_norm(s.id_number) = public.id_norm(new.id_number)
  limit 1;
  if found then
    raise exception 'A learner with ID / passport number % already exists: % % (%). One person may only have one learner file – open that learner instead.',
      new.id_number, _other.first_names, _other.surname, _other.student_number;
  end if;
  return new;
end;
$$;
drop trigger if exists students_one_per_id on public.students;
create trigger students_one_per_id before insert or update of id_number on public.students
  for each row execute function public.students_one_per_id();

-- ---------------------------------------------------------------- move references
-- Points every row that refers to _remove (in any table with a foreign key to
-- _target) to _keep. A row that would then be a double (e.g. the same register
-- twice) is dropped, because the kept record already has it.
create or replace function public.move_references(_target regclass, _keep uuid, _remove uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  fk record;
  t tid;
  n integer := 0;
begin
  perform set_config('cns.approved_action', 'on', true);
  for fk in
    select c.conrelid::regclass as rel, a.attname as col
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    where c.contype = 'f' and c.confrelid = _target and array_length(c.conkey, 1) = 1
      and c.conrelid <> _target
  loop
    for t in execute format('select ctid from %s where %I = $1', fk.rel, fk.col) using _remove loop
      begin
        execute format('update %s set %I = $1 where ctid = $2', fk.rel, fk.col) using _keep, t;
        n := n + 1;
      exception when unique_violation then
        execute format('delete from %s where ctid = $1', fk.rel) using t;
      end;
    end loop;
  end loop;
  perform set_config('cns.approved_action', '', true);
  return n;
end;
$$;
revoke all on function public.move_references(regclass, uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------- merge learners
create or replace function public.merge_students(_keep uuid, _remove uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  k public.students;
  r public.students;
  col text;
  moved integer;
  _login uuid;
begin
  if not public.is_staff_admin(auth.uid()) then raise exception 'Only Management and administrators can merge learners'; end if;
  if _keep = _remove then raise exception 'Choose two different learners'; end if;
  select * into k from public.students where id = _keep for update;
  if not found then raise exception 'The learner to keep was not found'; end if;
  select * into r from public.students where id = _remove for update;
  if not found then raise exception 'The duplicate learner was not found'; end if;

  -- Login: the kept learner takes the duplicate's login if it has none.
  _login := r.user_id;
  perform set_config('cns.approved_action', 'on', true);
  update public.students set user_id = null, id_number = null where id = r.id;
  if k.user_id is null and _login is not null then
    update public.students set user_id = _login where id = k.id;
    _login := null;   -- now used by the kept learner
  end if;

  -- Fill the kept learner's empty details from the duplicate.
  for col in
    select c.column_name from information_schema.columns c
    where c.table_schema = 'public' and c.table_name = 'students'
      and c.column_name not in ('id', 'student_number', 'user_id', 'created_at', 'updated_at', 'created_by',
                                'status', 'letter_token', 'uniform_token', 'application_id', 'online_progress',
                                'prev_attendance', 'prev_work')
  loop
    begin
      execute format('update public.students k set %1$I = d.%1$I from (select * from public.students where id = $2) d
                      where k.id = $1 and k.%1$I is null and d.%1$I is not null', col)
        using k.id, r.id;
    exception when others then null;   -- e.g. a value that must be unique
    end;
  end loop;
  update public.students set id_number = r.id_number where id = k.id and public.id_norm(id_number) = '' and r.id_number is not null;
  update public.students set application_id = r.application_id where id = k.id and application_id is null and r.application_id is not null;
  update public.students set application_id = null where id = r.id;

  -- Everything that belongs to the duplicate moves to the kept learner.
  moved := public.move_references('public.students'::regclass, k.id, r.id);

  update public.students
     set notes = concat_ws(E'\n', nullif(notes, ''),
           format('Merged with duplicate learner file %s (%s %s) on %s.', r.student_number, r.first_names, r.surname, to_char(now(), 'DD Mon YYYY')))
   where id = k.id;
  perform set_config('cns.approved_action', '', true);

  perform public.record_event('students', 'merge', 'student', k.id::text,
    trim(k.first_names || ' ' || k.surname) || ' (' || k.student_number || ')',
    format('Duplicate learner %s (%s %s) merged into this learner.', r.student_number, r.first_names, r.surname));

  -- The duplicate's own login (if the kept learner already had one) is removed by the delete clean-up.
  if _login is not null then update public.students set user_id = _login where id = r.id; end if;
  delete from public.students where id = r.id;
  return jsonb_build_object('kept', k.id, 'student_number', k.student_number, 'moved', moved);
end;
$$;
revoke all on function public.merge_students(uuid, uuid) from public, anon;
grant execute on function public.merge_students(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------- merge applications
create or replace function public.merge_applications(_keep uuid, _remove uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  k public.applications;
  r public.applications;
begin
  if not public.is_staff_admin(auth.uid()) then raise exception 'Only Management and administrators can merge applications'; end if;
  if _keep = _remove then raise exception 'Choose two different applications'; end if;
  select * into k from public.applications where id = _keep for update;
  select * into r from public.applications where id = _remove for update;
  if k.id is null or r.id is null then raise exception 'Application not found'; end if;
  perform public.move_references('public.applications'::regclass, k.id, r.id);
  update public.applications
     set review_notes = concat_ws(E'\n', nullif(review_notes, ''),
           format('Merged with duplicate application %s on %s.', r.reference_number, to_char(now(), 'DD Mon YYYY')))
   where id = k.id;
  perform public.record_event('admissions', 'merge', 'application', k.id::text,
    trim(k.first_names || ' ' || k.surname) || coalesce(' (' || k.reference_number || ')', ''),
    format('Duplicate application %s merged into this application.', r.reference_number));
  delete from public.applications where id = r.id;
  return jsonb_build_object('kept', k.id);
end;
$$;
revoke all on function public.merge_applications(uuid, uuid) from public, anon;
grant execute on function public.merge_applications(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------- link application to learner
create or replace function public.link_application(_application uuid, _student uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  a public.applications;
  s public.students;
begin
  if not public.is_staff_admin(auth.uid()) then raise exception 'Only Management and administrators can link applications'; end if;
  select * into a from public.applications where id = _application for update;
  select * into s from public.students where id = _student for update;
  if a.id is null or s.id is null then raise exception 'Application or learner not found'; end if;
  if s.application_id is not null and s.application_id <> a.id and exists (select 1 from public.applications where id = s.application_id) then
    -- The learner already has an application: merge this one into it.
    perform public.merge_applications(s.application_id, a.id);
    return jsonb_build_object('status', 'merged', 'student', s.id);
  end if;
  perform set_config('cns.approved_action', 'on', true);
  update public.students set application_id = a.id where id = s.id and application_id is null;
  update public.applications set student_id = s.id,
         status = case when status in ('rejected', 'withdrawn') then status else 'enrolled' end
   where id = a.id;
  perform set_config('cns.approved_action', '', true);
  perform public.record_event('admissions', 'link', 'application', a.id::text,
    trim(a.first_names || ' ' || a.surname) || coalesce(' (' || a.reference_number || ')', ''),
    format('Linked to existing learner %s.', s.student_number));
  return jsonb_build_object('status', 'linked', 'student', s.id);
end;
$$;
revoke all on function public.link_application(uuid, uuid) from public, anon;
grant execute on function public.link_application(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------- find duplicates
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
  )
  select distinct on (g.k, x.id) g.k, x.kind, x.id, x.name, x.ref, x.status, x.id_number, x.phone, x.email, x.course, x.has_login, x.created_at
  from groups g join keys x on x.k = g.k
  where public.is_staff_admin(auth.uid())
  order by g.k, x.id;
$$;
revoke all on function public.duplicate_people() from public, anon;
grant execute on function public.duplicate_people() to authenticated;

-- ---------------------------------------------------------------- enrolling finds the learner by ID number
create or replace function public.enrol_application(_application_id uuid, _group_id uuid default null)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  a public.applications;
  g public.learner_groups;
  s public.students;
  _student_id uuid;
  _require boolean;
  _qual uuid;
  _course text;
begin
  if not public.is_staff_admin(auth.uid()) then
    raise exception 'Only administrators can enrol applicants';
  end if;

  select * into a from public.applications where applications.id = _application_id for update;
  if not found then raise exception 'Application not found'; end if;
  if a.status = 'enrolled' then raise exception 'This applicant has already been enrolled'; end if;
  if a.status <> 'approved' then raise exception 'Approve the application before enrolling'; end if;

  select require_fee_before_enrolment into _require from public.institution_settings limit 1;
  if coalesce(_require, true) and a.registration_fee_due > public.application_amount_paid(a.id) then
    raise exception 'The registration fee has not been paid in full (R% outstanding)',
      to_char(a.registration_fee_due - public.application_amount_paid(a.id), 'FM999G990D00');
  end if;

  if _group_id is not null then
    select * into g from public.learner_groups where learner_groups.id = _group_id;
  end if;
  _qual := coalesce(g.qualification_id, a.qualification_id);

  select * into s from public.students
   where public.id_norm(students.id_number) = public.id_norm(a.id_number) and public.id_norm(a.id_number) <> ''
   order by (students.status = 'active') desc, students.created_at limit 1 for update;

  if found then
    _student_id := s.id;

    if s.status in ('active', 'pending') then
      -- Already studying: a second course is allowed only while attending.
      if s.qualification_id is not distinct from _qual
         or exists (select 1 from public.student_courses c
                    where c.student_id = s.id and c.status = 'active' and c.qualification_id is not distinct from _qual) then
        raise exception '% % (%) is already enrolled on this course', s.first_names, s.surname, s.student_number;
      end if;
      if exists (select 1 from public.student_courses c where c.student_id = s.id and c.status = 'active') then
        raise exception '% % (%) is already doing two courses. A learner may do at most two courses at a time.',
          s.first_names, s.surname, s.student_number;
      end if;
      if not public.learner_is_attending(s.id) then
        select q.title into _course from public.qualifications q where q.id = s.qualification_id;
        raise exception '% % (%) has stopped attending %. They must be deregistered (with management approval) before they can start another course.',
          s.first_names, s.surname, s.student_number, coalesce(_course, 'their current course');
      end if;

      insert into public.student_courses (student_id, qualification_id, group_id, learning_mode, status, application_id)
      values (s.id, _qual, g.id, coalesce(g.learning_mode, a.learning_mode), 'active', a.id);
    else
      -- Deregistered or finished before: keep the old course as history and
      -- start the new course on the same student file.
      insert into public.student_courses (student_id, qualification_id, group_id, learning_mode, status,
                                          application_id, started_at, ended_at, end_reason)
      values (s.id, s.qualification_id, s.group_id, s.learning_mode,
              case when s.status = 'completed' then 'completed' else 'deregistered' end,
              s.application_id, s.created_at::date, coalesce(s.deregistered_at::date, current_date),
              s.deregistration_reason);

      perform set_config('cns.approved_action', 'on', true);
      update public.students set
        qualification_id = _qual, group_id = g.id, facilitator_id = g.facilitator_id,
        learning_mode = coalesce(g.learning_mode, a.learning_mode), status = 'active',
        application_id = a.id, deregistered_at = null, deregistration_reason = null,
        email = coalesce(a.email, email), phone = coalesce(a.phone, phone)
      where id = s.id;
      perform set_config('cns.approved_action', '', true);
    end if;
  else
    insert into public.students (
      first_names, surname, id_number, date_of_birth, gender,
      nationality, home_language, population_group, disability, employment_status,
      email, phone, alternative_phone,
      address_line1, address_line2, city, province, postal_code,
      emergency_contact_name, emergency_contact_relationship, emergency_contact_phone,
      qualification_id, group_id, facilitator_id, learning_mode, status, application_id, created_by
    ) values (
      a.first_names, a.surname, a.id_number, a.date_of_birth, a.gender,
      a.nationality, a.home_language, a.population_group, a.disability, a.employment_status,
      a.email, a.phone, a.alternative_phone,
      a.address_line1, a.address_line2, a.city, a.province, a.postal_code,
      a.emergency_contact_name, a.emergency_contact_relationship, a.emergency_contact_phone,
      _qual, g.id, g.facilitator_id,
      coalesce(g.learning_mode, a.learning_mode), 'active', a.id, auth.uid()
    )
    returning students.id into _student_id;
  end if;

  update public.payments set student_id = _student_id where application_id = a.id;

  if public.application_amount_paid(a.id) > 0 then
    update public.student_documents sd
    set status = 'received', received_at = now()
    from public.document_types dt
    where sd.document_type_id = dt.id and sd.student_id = _student_id and dt.name = 'Payment proof'
      and sd.status <> 'received';
  end if;

  update public.applications
  set status = 'enrolled', student_id = _student_id, reviewed_by = auth.uid(), reviewed_at = now()
  where applications.id = _application_id;

  return _student_id;
end;
$$;

notify pgrst, 'reload schema';
