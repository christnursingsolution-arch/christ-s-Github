-- =====================================================================
-- CNS-IMS migration 036: two courses at a time, deregistration with
-- management approval, and protected deletion of learners.
--
--  * A learner keeps one student file (one ID number) with a main course.
--    They may take ONE extra course at the same time (two courses at most),
--    but only while they are still attending. A learner who stopped coming
--    must be deregistered before they can start another course.
--  * Deregistering or deleting a learner needs management approval: the
--    Super Administrator approves the request, or the admin types the
--    management key that the Super Administrator set.
-- Safe to run more than once.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Extra courses (the main course stays on the student file)
-- ---------------------------------------------------------------------
create table if not exists public.student_courses (
  id                uuid primary key default gen_random_uuid(),
  student_id        uuid not null references public.students (id) on delete cascade,
  qualification_id  uuid references public.qualifications (id) on delete set null,
  group_id          uuid references public.learner_groups (id) on delete set null,
  learning_mode     public.learning_mode,
  status            text not null default 'active' check (status in ('active', 'completed', 'deregistered')),
  application_id    uuid references public.applications (id) on delete set null,
  started_at        date not null default current_date,
  ended_at          date,
  end_reason        text,
  created_by        uuid references auth.users (id) on delete set null default auth.uid(),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index if not exists student_courses_student_idx on public.student_courses (student_id);
create index if not exists student_courses_group_idx on public.student_courses (group_id);
-- Only one extra course may be active (main course + 1 = two courses).
create unique index if not exists student_courses_one_active
  on public.student_courses (student_id) where status = 'active';

drop trigger if exists student_courses_updated_at on public.student_courses;
create trigger student_courses_updated_at before update on public.student_courses
  for each row execute function public.set_updated_at();

alter table public.student_courses enable row level security;
drop policy if exists "Student courses: admins read" on public.student_courses;
create policy "Student courses: admins read" on public.student_courses
  for select to authenticated using (public.is_staff_admin(auth.uid()));
drop policy if exists "Student courses: facilitators read" on public.student_courses;
create policy "Student courses: facilitators read" on public.student_courses
  for select to authenticated
  using (public.has_role(auth.uid(), 'facilitator') and public.facilitates_student(auth.uid(), student_id));
drop policy if exists "Student courses: learner reads own" on public.student_courses;
create policy "Student courses: learner reads own" on public.student_courses
  for select to authenticated
  using (exists (select 1 from public.students s where s.id = student_id and s.user_id = auth.uid()));
drop policy if exists "Student courses: admins update" on public.student_courses;
create policy "Student courses: admins update" on public.student_courses
  for update to authenticated
  using (public.is_staff_admin(auth.uid())) with check (public.is_staff_admin(auth.uid()));
drop policy if exists "Student courses: super admin delete" on public.student_courses;
-- New extra courses are only added through enrol_application.

-- Facilitators of the extra course's class may also see the learner.
create or replace function public.facilitates_student(_user_id uuid, _student_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.students s
    where s.id = _student_id
      and (s.facilitator_id = _user_id or (s.group_id is not null and public.teaches_group(_user_id, s.group_id)))
  ) or exists (
    select 1 from public.student_courses c
    where c.student_id = _student_id and c.status = 'active'
      and c.group_id is not null and public.teaches_group(_user_id, c.group_id)
  );
$$;

-- ---------------------------------------------------------------------
-- Deregistration details on the student file
-- ---------------------------------------------------------------------
-- Deleting a learner now always goes through request_student_action with
-- the management security code.
drop policy if exists "Students: super admin delete" on public.students;

alter table public.students add column if not exists deregistered_at timestamptz;
alter table public.students add column if not exists deregistration_reason text;

-- How many days without attendance before a learner counts as "stopped attending".
alter table public.institution_settings add column if not exists attendance_gap_days integer not null default 30;

-- Nobody (management included) may deregister by just changing the status:
-- it goes through request_student_action / decide_student_request, which
-- check the management security code and set cns.approved_action.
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
  if tg_table_name = 'students' and new.status = 'withdrawn' and old.status is distinct from 'withdrawn' then
    raise exception 'Deregistering a learner needs management approval. Use "Deregister" on the learner''s file.';
  end if;
  if tg_table_name = 'student_courses' and new.status = 'deregistered' and old.status is distinct from 'deregistered' then
    raise exception 'Deregistering a learner needs management approval. Use "Deregister" on the learner''s file.';
  end if;
  return new;
end;
$$;

drop trigger if exists students_guard_deregistration on public.students;
create trigger students_guard_deregistration before update of status on public.students
  for each row execute function public.guard_deregistration();
drop trigger if exists student_courses_guard_deregistration on public.student_courses;
create trigger student_courses_guard_deregistration before update of status on public.student_courses
  for each row execute function public.guard_deregistration();

-- ---------------------------------------------------------------------
-- Is the learner still attending? (attendance recently, newly enrolled,
-- or their class has not started yet)
-- ---------------------------------------------------------------------
create or replace function public.learner_is_attending(_student_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  with gap as (
    select coalesce((select attendance_gap_days from public.institution_settings limit 1), 30) as days
  )
  select
    exists (
      select 1 from public.attendance a
      join public.class_sessions cs on cs.id = a.session_id
      where a.student_id = _student_id and a.status in ('present', 'late')
        and cs.session_date >= current_date - (select days from gap)
    )
    or exists (
      select 1 from public.students s
      left join public.learner_groups g on g.id = s.group_id
      where s.id = _student_id
        and (s.created_at >= now() - make_interval(days => (select days from gap))
             or g.start_date >= current_date - (select days from gap))
    );
$$;

-- ---------------------------------------------------------------------
-- Enrolment: a learner who is already on the system
-- ---------------------------------------------------------------------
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

  select * into s from public.students where students.id_number = a.id_number for update;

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

revoke execute on function public.enrol_application(uuid, uuid) from public, anon;
grant execute on function public.enrol_application(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Management key (stored hashed, never readable from the app)
-- ---------------------------------------------------------------------
create table if not exists public.management_key (
  id               integer primary key default 1 check (id = 1),
  key_hash         text not null,
  salt             text not null,
  failed_attempts  integer not null default 0,
  locked_until     timestamptz,
  set_by           uuid references auth.users (id) on delete set null,
  set_at           timestamptz not null default now()
);
alter table public.management_key enable row level security;
-- No policies: only the functions below can touch it.

drop function if exists public.set_management_key(text);
-- Changing the code needs the current code. Forgotten code: run
--   delete from public.management_key;
-- in the Supabase SQL editor, then set a new one.
-- Returns 'ok', 'wrong', 'locked'.
create or replace function public.set_management_key(_key text, _current_key text default null)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  _salt text := gen_random_uuid()::text;
  _check text;
begin
  if not public.has_role(auth.uid(), 'super_admin') then
    raise exception 'Only the Super Administrator can set the management security code';
  end if;
  if _key is null or length(_key) < 6 then
    raise exception 'The management security code must be at least 6 characters';
  end if;
  _check := public.check_management_key(_current_key);
  if _check in ('wrong', 'locked') then return _check; end if;
  insert into public.management_key (id, key_hash, salt, set_by, set_at)
  values (1, encode(sha256(convert_to(_salt || _key, 'UTF8')), 'hex'), _salt, auth.uid(), now())
  on conflict (id) do update set key_hash = excluded.key_hash, salt = excluded.salt,
    failed_attempts = 0, locked_until = null, set_by = excluded.set_by, set_at = now();
  return 'ok';
end;
$$;
revoke execute on function public.set_management_key(text, text) from public, anon;
grant execute on function public.set_management_key(text, text) to authenticated;

create or replace function public.management_key_info()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select case when public.is_staff_admin(auth.uid()) then
    jsonb_build_object(
      'is_set', exists (select 1 from public.management_key),
      'set_at', (select set_at from public.management_key),
      'locked_until', (select locked_until from public.management_key where locked_until > now()))
  end;
$$;
revoke execute on function public.management_key_info() from public, anon;
grant execute on function public.management_key_info() to authenticated;

-- Returns 'ok', 'wrong', 'locked' or 'not_set'. Five wrong tries lock the
-- key for 15 minutes.
create or replace function public.check_management_key(_key text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  k public.management_key;
begin
  select * into k from public.management_key where id = 1 for update;
  if not found then return 'not_set'; end if;
  if k.locked_until is not null and k.locked_until > now() then return 'locked'; end if;
  if encode(sha256(convert_to(k.salt || coalesce(_key, ''), 'UTF8')), 'hex') = k.key_hash then
    update public.management_key set failed_attempts = 0, locked_until = null where id = 1;
    return 'ok';
  end if;
  update public.management_key set
    failed_attempts = case when k.failed_attempts + 1 >= 5 then 0 else k.failed_attempts + 1 end,
    locked_until = case when k.failed_attempts + 1 >= 5 then now() + interval '15 minutes' else null end
  where id = 1;
  return case when k.failed_attempts + 1 >= 5 then 'locked' else 'wrong' end;
end;
$$;
revoke execute on function public.check_management_key(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Requests for deregistration / deletion
-- ---------------------------------------------------------------------
create table if not exists public.student_requests (
  id              uuid primary key default gen_random_uuid(),
  student_id      uuid references public.students (id) on delete set null,
  student_label   text not null,
  course_id       uuid references public.student_courses (id) on delete set null, -- null = main course
  course_label    text,
  action          text not null check (action in ('deregister', 'delete')),
  reason          text not null,
  status          text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  approved_with   text check (approved_with in ('management', 'key')),
  requested_by    uuid references auth.users (id) on delete set null default auth.uid(),
  requested_at    timestamptz not null default now(),
  decided_by      uuid references auth.users (id) on delete set null,
  decided_at      timestamptz,
  decision_note   text
);
create index if not exists student_requests_status_idx on public.student_requests (status, requested_at desc);
create index if not exists student_requests_student_idx on public.student_requests (student_id);

alter table public.student_requests enable row level security;
drop policy if exists "Student requests: admins read" on public.student_requests;
create policy "Student requests: admins read" on public.student_requests
  for select to authenticated using (public.is_staff_admin(auth.uid()));
-- Written only through the functions below.

-- Carries out an approved request.
create or replace function public.apply_student_request(_request_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.student_requests;
  s public.students;
  x public.student_courses;
begin
  select * into r from public.student_requests where id = _request_id;
  select * into s from public.students where id = r.student_id for update;
  if not found then raise exception 'The learner no longer exists'; end if;

  perform set_config('cns.approved_action', 'on', true);

  if r.action = 'delete' then
    delete from public.students where id = s.id;
  elsif r.course_id is not null then
    -- Deregister from the extra course only.
    update public.student_courses
    set status = 'deregistered', ended_at = current_date, end_reason = r.reason
    where id = r.course_id and student_id = s.id and status = 'active';
    if not found then raise exception 'That course is no longer active for this learner'; end if;
  else
    select * into x from public.student_courses where student_id = s.id and status = 'active' limit 1;
    if found then
      -- Deregister from the main course; the extra course becomes the main
      -- course and the old main course is kept as history.
      update public.student_courses set
        qualification_id = s.qualification_id, group_id = s.group_id, learning_mode = s.learning_mode,
        application_id = s.application_id, started_at = s.created_at::date,
        status = 'deregistered', ended_at = current_date, end_reason = r.reason
      where id = x.id;
      update public.students set
        qualification_id = x.qualification_id, group_id = x.group_id,
        facilitator_id = (select facilitator_id from public.learner_groups where id = x.group_id),
        learning_mode = coalesce(x.learning_mode, s.learning_mode), application_id = x.application_id
      where id = s.id;
    else
      update public.students set status = 'withdrawn', deregistered_at = now(), deregistration_reason = r.reason
      where id = s.id;
    end if;
  end if;

  perform set_config('cns.approved_action', '', true);
end;
$$;
revoke execute on function public.apply_student_request(uuid) from public, anon, authenticated;

-- An administrator asks to deregister or delete a learner. With the
-- management key (or when the Super Administrator asks) it happens at once;
-- otherwise it waits for management approval.
-- Returns { status: 'done' | 'pending' | 'wrong_key' | 'locked' | 'no_key_set', request_id }.
create or replace function public.request_student_action(
  _student_id uuid, _action text, _reason text, _course_id uuid default null, _key text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  s public.students;
  _check text;
  _id uuid;
  _course text;
  _with text;
begin
  if not public.is_staff_admin(auth.uid()) then
    raise exception 'Only administrators can do this';
  end if;
  if _action not in ('deregister', 'delete') then raise exception 'Unknown action'; end if;
  if coalesce(trim(_reason), '') = '' then raise exception 'Please give a reason'; end if;

  select * into s from public.students where id = _student_id;
  if not found then raise exception 'Learner not found'; end if;

  if _action = 'deregister' then
    if _course_id is not null then
      select q.title into _course from public.student_courses c
        left join public.qualifications q on q.id = c.qualification_id
        where c.id = _course_id and c.student_id = s.id and c.status = 'active';
      if not found then raise exception 'That course is not active for this learner'; end if;
    else
      if s.status not in ('active', 'pending') then raise exception 'This learner is not currently registered'; end if;
      select q.title into _course from public.qualifications q where q.id = s.qualification_id;
    end if;
  end if;

  if exists (select 1 from public.student_requests where student_id = s.id and status = 'pending'
             and action = _action and course_id is not distinct from _course_id) then
    raise exception 'There is already a request waiting for management approval for this learner';
  end if;

  -- The management security code is always needed to act at once; without
  -- it an administrator's request waits for management.
  if coalesce(_key, '') <> '' then
    _check := public.check_management_key(_key);
    if _check = 'not_set' then return jsonb_build_object('status', 'no_key_set'); end if;
    if _check = 'locked' then return jsonb_build_object('status', 'locked'); end if;
    if _check = 'wrong' then return jsonb_build_object('status', 'wrong_key'); end if;
    _with := case when public.has_role(auth.uid(), 'super_admin') then 'management' else 'key' end;
  elsif public.has_role(auth.uid(), 'super_admin') then
    return jsonb_build_object('status', 'key_required');
  end if;

  insert into public.student_requests (student_id, student_label, course_id, course_label, action, reason,
                                       status, approved_with, decided_by, decided_at)
  values (s.id, concat_ws(' ', s.first_names, s.surname) || ' (' || s.student_number || ')',
          _course_id, _course, _action, trim(_reason),
          case when _with is null then 'pending' else 'approved' end, _with,
          case when _with is null then null else auth.uid() end,
          case when _with is null then null else now() end)
  returning id into _id;

  if _with is null then
    return jsonb_build_object('status', 'pending', 'request_id', _id);
  end if;
  perform public.apply_student_request(_id);
  return jsonb_build_object('status', 'done', 'request_id', _id);
end;
$$;
revoke execute on function public.request_student_action(uuid, text, text, uuid, text) from public, anon;
grant execute on function public.request_student_action(uuid, text, text, uuid, text) to authenticated;

-- Management approves or rejects a waiting request. The admin who asked
-- may cancel their own request.
drop function if exists public.decide_student_request(uuid, text, text);
-- Returns { status: 'done' | 'wrong_key' | 'locked' | 'no_key_set' | 'key_required' }.
create or replace function public.decide_student_request(_request_id uuid, _decision text, _note text default null, _key text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.student_requests;
  _check text;
begin
  select * into r from public.student_requests where id = _request_id for update;
  if not found then raise exception 'Request not found'; end if;
  if r.status <> 'pending' then raise exception 'This request has already been handled'; end if;

  if _decision = 'cancel' then
    if r.requested_by is distinct from auth.uid() and not public.has_role(auth.uid(), 'super_admin') then
      raise exception 'Only the person who asked can cancel this request';
    end if;
    update public.student_requests set status = 'cancelled', decided_by = auth.uid(), decided_at = now(),
      decision_note = _note where id = r.id;
    return jsonb_build_object('status', 'done');
  end if;

  if not public.has_role(auth.uid(), 'super_admin') then
    raise exception 'Only management (the Super Administrator) can approve or reject this request';
  end if;
  if _decision not in ('approve', 'reject') then raise exception 'Unknown decision'; end if;
  if coalesce(_key, '') = '' then return jsonb_build_object('status', 'key_required'); end if;
  _check := public.check_management_key(_key);
  if _check = 'not_set' then return jsonb_build_object('status', 'no_key_set'); end if;
  if _check = 'locked' then return jsonb_build_object('status', 'locked'); end if;
  if _check = 'wrong' then return jsonb_build_object('status', 'wrong_key'); end if;

  update public.student_requests set
    status = case when _decision = 'approve' then 'approved' else 'rejected' end,
    approved_with = case when _decision = 'approve' then 'management' end,
    decided_by = auth.uid(), decided_at = now(), decision_note = nullif(trim(coalesce(_note, '')), '')
  where id = r.id;

  if _decision = 'approve' then
    perform public.apply_student_request(r.id);
  end if;
  return jsonb_build_object('status', 'done');
end;
$$;
revoke execute on function public.decide_student_request(uuid, text, text, text) from public, anon;
grant execute on function public.decide_student_request(uuid, text, text, text) to authenticated;

-- =====================================================================
-- Payments need management approval. An administrator must attach proof
-- of payment (POP); the payment only counts once management approves it
-- (or the admin types the management key). PayFast payments are confirmed
-- by PayFast itself and are recorded automatically as before.
-- =====================================================================
alter table public.payments add column if not exists pop_path text;
alter table public.payments add column if not exists approved_by uuid references auth.users (id) on delete set null;

-- Proof-of-payment files: payment-proofs/<request id>/<file>
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('payment-proofs', 'payment-proofs', false, 5242880,
        array['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic'])
on conflict (id) do nothing;

drop policy if exists "Payment proofs: admins upload" on storage.objects;
create policy "Payment proofs: admins upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'payment-proofs' and public.is_staff_admin(auth.uid()));
drop policy if exists "Payment proofs: admins read" on storage.objects;
create policy "Payment proofs: admins read" on storage.objects for select to authenticated
  using (bucket_id = 'payment-proofs' and public.is_staff_admin(auth.uid()));
drop policy if exists "Payment proofs: management delete" on storage.objects;
create policy "Payment proofs: management delete" on storage.objects for delete to authenticated
  using (bucket_id = 'payment-proofs' and public.has_role(auth.uid(), 'super_admin'));

-- Nobody can add, change or delete payments directly any more.
drop policy if exists "Payments: admins manage" on public.payments;
drop policy if exists "Payments: admins read" on public.payments;
create policy "Payments: admins read" on public.payments
  for select to authenticated using (public.is_staff_admin(auth.uid()));
drop policy if exists "Payments: management insert" on public.payments;
drop policy if exists "Payments: management update" on public.payments;
drop policy if exists "Payments: management delete" on public.payments;
-- Payments are added only through submit_payment / decide_payment_request
-- and removed only through delete_payment (all need the security code).

create table if not exists public.payment_requests (
  id              uuid primary key default gen_random_uuid(),
  application_id  uuid references public.applications (id) on delete set null,
  student_id      uuid references public.students (id) on delete set null,
  payer_label     text,
  category        public.payment_category not null default 'registration_fee',
  amount          numeric(10, 2) not null check (amount > 0),
  payment_date    date not null default current_date,
  method          public.payment_method not null default 'eft',
  reference       text,
  notes           text,
  pop_path        text,
  status          text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  approved_with   text check (approved_with in ('management', 'key')),
  payment_id      uuid references public.payments (id) on delete set null,
  requested_by    uuid references auth.users (id) on delete set null default auth.uid(),
  requested_at    timestamptz not null default now(),
  decided_by      uuid references auth.users (id) on delete set null,
  decided_at      timestamptz,
  decision_note   text,
  check (application_id is not null or student_id is not null)
);
create index if not exists payment_requests_status_idx on public.payment_requests (status, requested_at desc);
create index if not exists payment_requests_application_idx on public.payment_requests (application_id);
create index if not exists payment_requests_student_idx on public.payment_requests (student_id);

alter table public.payment_requests enable row level security;
drop policy if exists "Payment requests: admins read" on public.payment_requests;
create policy "Payment requests: admins read" on public.payment_requests
  for select to authenticated using (public.is_staff_admin(auth.uid()));
-- Written only through submit_payment / decide_payment_request.

create or replace function public.record_payment_from_request(_request_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.payment_requests;
  _pid uuid;
begin
  select * into r from public.payment_requests where id = _request_id;
  insert into public.payments (application_id, student_id, category, amount, payment_date, method,
                               reference, notes, pop_path, recorded_by, approved_by)
  values (r.application_id,
          coalesce(r.student_id, (select student_id from public.applications where id = r.application_id)),
          r.category, r.amount, r.payment_date, r.method, r.reference, r.notes, r.pop_path,
          r.requested_by, auth.uid())
  returning id into _pid;
  update public.payment_requests set payment_id = _pid where id = r.id;
  return _pid;
end;
$$;
revoke execute on function public.record_payment_from_request(uuid) from public, anon, authenticated;

-- _payment: { application_id, student_id, category, amount, payment_date,
--             method, reference, notes, pop_path }
-- Returns { status: 'recorded' | 'pending' | 'wrong_key' | 'locked' | 'no_key_set', request_id }.
create or replace function public.submit_payment(_payment jsonb, _key text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  p jsonb := coalesce(_payment, '{}'::jsonb);
  _app uuid := nullif(p ->> 'application_id', '')::uuid;
  _stu uuid := nullif(p ->> 'student_id', '')::uuid;
  _pop text := nullif(trim(coalesce(p ->> 'pop_path', '')), '');
  _amount numeric := nullif(p ->> 'amount', '')::numeric;
  _label text;
  _with text;
  _check text;
  _id uuid;
begin
  if not public.is_staff_admin(auth.uid()) then
    raise exception 'Only administrators can record payments';
  end if;
  if _app is null and _stu is null then raise exception 'Choose the applicant or learner who paid'; end if;
  if _amount is null or _amount <= 0 then raise exception 'Enter the amount paid'; end if;
  if _pop is null and not public.has_role(auth.uid(), 'super_admin') then
    raise exception 'Attach the proof of payment (POP) before sending the payment for approval';
  end if;
  if _pop is not null and _pop !~ '^[0-9a-f-]{36}/' then
    raise exception 'The proof of payment was not uploaded correctly. Please attach it again.';
  end if;

  if _stu is not null then
    select concat_ws(' ', first_names, surname) || ' (' || student_number || ')' into _label from public.students where id = _stu;
  else
    select concat_ws(' ', first_names, surname) || ' (' || reference_number || ')' into _label from public.applications where id = _app;
  end if;
  if _label is null then raise exception 'Applicant or learner not found'; end if;

  -- The management security code is always needed to act at once; without
  -- it an administrator's request waits for management.
  if coalesce(_key, '') <> '' then
    _check := public.check_management_key(_key);
    if _check = 'not_set' then return jsonb_build_object('status', 'no_key_set'); end if;
    if _check = 'locked' then return jsonb_build_object('status', 'locked'); end if;
    if _check = 'wrong' then return jsonb_build_object('status', 'wrong_key'); end if;
    _with := case when public.has_role(auth.uid(), 'super_admin') then 'management' else 'key' end;
  elsif public.has_role(auth.uid(), 'super_admin') then
    return jsonb_build_object('status', 'key_required');
  end if;

  insert into public.payment_requests (application_id, student_id, payer_label, category, amount, payment_date,
                                       method, reference, notes, pop_path, status, approved_with, decided_by, decided_at)
  values (_app, _stu, _label,
          coalesce(nullif(p ->> 'category', ''), 'registration_fee')::public.payment_category,
          _amount, coalesce(nullif(p ->> 'payment_date', '')::date, current_date),
          coalesce(nullif(p ->> 'method', ''), 'eft')::public.payment_method,
          nullif(trim(coalesce(p ->> 'reference', '')), ''), nullif(trim(coalesce(p ->> 'notes', '')), ''), _pop,
          case when _with is null then 'pending' else 'approved' end, _with,
          case when _with is null then null else auth.uid() end,
          case when _with is null then null else now() end)
  returning id into _id;

  if _with is null then
    return jsonb_build_object('status', 'pending', 'request_id', _id);
  end if;
  perform public.record_payment_from_request(_id);
  return jsonb_build_object('status', 'recorded', 'request_id', _id);
end;
$$;
revoke execute on function public.submit_payment(jsonb, text) from public, anon;
grant execute on function public.submit_payment(jsonb, text) to authenticated;

drop function if exists public.decide_payment_request(uuid, text, text);
-- Returns { status: 'done' | 'wrong_key' | 'locked' | 'no_key_set' | 'key_required' }.
create or replace function public.decide_payment_request(_request_id uuid, _decision text, _note text default null, _key text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.payment_requests;
  _check text;
begin
  select * into r from public.payment_requests where id = _request_id for update;
  if not found then raise exception 'Payment not found'; end if;
  if r.status <> 'pending' then raise exception 'This payment has already been handled'; end if;

  if _decision = 'cancel' then
    if r.requested_by is distinct from auth.uid() and not public.has_role(auth.uid(), 'super_admin') then
      raise exception 'Only the person who sent it can cancel this payment';
    end if;
    update public.payment_requests set status = 'cancelled', decided_by = auth.uid(), decided_at = now(),
      decision_note = nullif(trim(coalesce(_note, '')), '') where id = r.id;
    return jsonb_build_object('status', 'done');
  end if;

  if not public.has_role(auth.uid(), 'super_admin') then
    raise exception 'Only management (the Super Administrator) can approve or reject payments';
  end if;
  if _decision not in ('approve', 'reject') then raise exception 'Unknown decision'; end if;
  if coalesce(_key, '') = '' then return jsonb_build_object('status', 'key_required'); end if;
  _check := public.check_management_key(_key);
  if _check = 'not_set' then return jsonb_build_object('status', 'no_key_set'); end if;
  if _check = 'locked' then return jsonb_build_object('status', 'locked'); end if;
  if _check = 'wrong' then return jsonb_build_object('status', 'wrong_key'); end if;
  if _decision = 'reject' and coalesce(trim(_note), '') = '' then
    raise exception 'Please say why the payment is rejected';
  end if;

  update public.payment_requests set
    status = case when _decision = 'approve' then 'approved' else 'rejected' end,
    approved_with = case when _decision = 'approve' then 'management' end,
    decided_by = auth.uid(), decided_at = now(), decision_note = nullif(trim(coalesce(_note, '')), '')
  where id = r.id;

  if _decision = 'approve' then
    perform public.record_payment_from_request(r.id);
  end if;
  return jsonb_build_object('status', 'done');
end;
$$;
revoke execute on function public.decide_payment_request(uuid, text, text, text) from public, anon;
grant execute on function public.decide_payment_request(uuid, text, text, text) to authenticated;

-- Management removes a payment recorded in error (needs the security code).
create table if not exists public.payment_deletions (
  id            uuid primary key default gen_random_uuid(),
  payment       jsonb not null,
  reason        text not null,
  deleted_by    uuid references auth.users (id) on delete set null default auth.uid(),
  deleted_at    timestamptz not null default now()
);
alter table public.payment_deletions enable row level security;
drop policy if exists "Payment deletions: admins read" on public.payment_deletions;
create policy "Payment deletions: admins read" on public.payment_deletions
  for select to authenticated using (public.is_staff_admin(auth.uid()));

create or replace function public.delete_payment(_payment_id uuid, _reason text, _key text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  p public.payments;
  _check text;
begin
  if not public.has_role(auth.uid(), 'super_admin') then
    raise exception 'Only management (the Super Administrator) can delete a payment';
  end if;
  if coalesce(trim(_reason), '') = '' then raise exception 'Please give a reason'; end if;
  select * into p from public.payments where id = _payment_id for update;
  if not found then raise exception 'Payment not found'; end if;
  if coalesce(_key, '') = '' then return jsonb_build_object('status', 'key_required'); end if;
  _check := public.check_management_key(_key);
  if _check = 'not_set' then return jsonb_build_object('status', 'no_key_set'); end if;
  if _check = 'locked' then return jsonb_build_object('status', 'locked'); end if;
  if _check = 'wrong' then return jsonb_build_object('status', 'wrong_key'); end if;
  insert into public.payment_deletions (payment, reason) values (to_jsonb(p), trim(_reason));
  delete from public.payments where id = p.id;
  return jsonb_build_object('status', 'done');
end;
$$;
revoke execute on function public.delete_payment(uuid, text, text) from public, anon;
grant execute on function public.delete_payment(uuid, text, text) to authenticated;

-- When an applicant is enrolled, waiting payments follow them to the learner's account.
create or replace function public.payment_requests_follow_enrolment()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.student_id is not null and old.student_id is distinct from new.student_id then
    update public.payment_requests set student_id = new.student_id
    where application_id = new.id and student_id is null;
  end if;
  return new;
end;
$$;
drop trigger if exists applications_payment_requests_follow on public.applications;
create trigger applications_payment_requests_follow after update of student_id on public.applications
  for each row execute function public.payment_requests_follow_enrolment();

grant select, insert, update, delete on public.student_courses, public.student_requests, public.payment_requests, public.payment_deletions to authenticated;

notify pgrst, 'reload schema';
