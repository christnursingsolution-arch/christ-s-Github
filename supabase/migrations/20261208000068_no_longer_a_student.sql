-- =====================================================================
-- CNS-IMS · Migration 068 · "No longer a student"
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run (after 067)
--   * instead of deleting, a learner can be marked "No longer a student"
--     with a reason. Their file, payments, results and history all stay.
--   * every course they were doing ends (kept as history)
--   * they lose access to the student portal (the learner role is removed);
--     if their status is set back to Active later, access comes back by itself
--   * administrators can do it too: with the management security code at
--     once, or as a request that Management approves
-- Safe to run more than once.
-- =====================================================================

alter table public.student_requests drop constraint if exists student_requests_action_check;
alter table public.student_requests add constraint student_requests_action_check
  check (action in ('deregister', 'delete', 'leave'));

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
  elsif r.action = 'leave' then
    -- No longer a student: every course ends, the file and history stay.
    update public.student_courses
    set status = 'deregistered', ended_at = current_date, end_reason = r.reason
    where student_id = s.id and status = 'active';
    update public.students set status = 'withdrawn', deregistered_at = now(), deregistration_reason = r.reason
    where id = s.id;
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
  if _action not in ('deregister', 'delete', 'leave') then raise exception 'Unknown action'; end if;
  if coalesce(trim(_reason), '') = '' then raise exception 'Please give a reason'; end if;

  select * into s from public.students where id = _student_id;
  if not found then raise exception 'Learner not found'; end if;

  if _action = 'leave' then
    if s.status not in ('active', 'pending') then raise exception 'This learner is already no longer a student'; end if;
    _course_id := null;
  end if;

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

create or replace function public.history_student_requests()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  what text := case new.action when 'delete' then 'Delete learner' when 'leave' then 'No longer a student' else 'Deregister' || coalesce(' from ' || new.course_label, '') end;
  lbl text := new.student_label || ' – ' || what;
begin
  if tg_op = 'INSERT' then
    perform public.record_event('learner_requests',
      case when new.status = 'approved' then case new.action when 'delete' then 'delete' else 'record' end else 'request' end,
      'learner_request', new.id::text, lbl,
      public.how_approved(case when new.status = 'approved' then new.approved_with end) || ' · Reason: ' || new.reason);
  elsif new.status is distinct from old.status then
    perform public.record_event('learner_requests',
      case new.status when 'approved' then 'approve' when 'rejected' then 'reject' else 'cancel' end,
      'learner_request', new.id::text, lbl, coalesce(new.decision_note, initcap(new.status)));
  end if;
  return null;
end;
$$;

create or replace function public.notify_student_requests()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  what text;
begin
  begin
    what := case new.action when 'delete' then 'Delete learner file' when 'leave' then 'No longer a student' else 'Deregister' || coalesce(' from ' || new.course_label, '') end
                 || ' – ' || new.student_label;
    if tg_op = 'INSERT' then
      if new.status = 'pending' then
        perform public.notify_roles(array['super_admin']::public.app_role[], 'approval', 'Waiting for your approval: ' || what,
          'Reason: ' || new.reason, '/approvals', new.id);
      end if;
    elsif new.status is distinct from old.status and old.status = 'pending' then
      perform public.close_notifications(new.id);
      if new.status <> 'cancelled' or new.decided_by is distinct from new.requested_by then
        perform public.notify_user(new.requested_by, 'decision', 'Management ' || public.decision_word(new.status) || ': ' || what,
          new.decision_note, case when new.student_id is null or (new.status = 'approved' and new.action = 'delete') then '/students' else '/students/' || new.student_id end, null);
      end if;
    end if;
  exception when others then
    null; -- a notification must never stop the real work
  end;
  return null;
end;
$$;

-- Portal access follows the learner's status.
create or replace function public.students_portal_access()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.user_id is null then return new; end if;
  if new.status = 'withdrawn' and (tg_op = 'INSERT' or old.status is distinct from 'withdrawn') then
    delete from public.user_roles where user_id = new.user_id and role = 'student';
  elsif tg_op = 'UPDATE' and old.status = 'withdrawn' and new.status in ('active', 'pending') then
    insert into public.user_roles (user_id, role) values (new.user_id, 'student') on conflict do nothing;
  end if;
  return new;
end;
$$;
drop trigger if exists students_portal_access on public.students;
create trigger students_portal_access after insert or update of status on public.students
  for each row execute function public.students_portal_access();

-- Learners who were already deregistered lose portal access now as well.
delete from public.user_roles r
using public.students s
where s.user_id = r.user_id and s.status = 'withdrawn' and r.role = 'student';
