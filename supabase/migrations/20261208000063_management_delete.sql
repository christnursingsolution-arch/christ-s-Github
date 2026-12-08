-- =====================================================================
-- CNS-IMS · Migration 063
-- Management can permanently delete a learner or an application
-- (e.g. a test record, a duplicate, or on request under POPIA).
--  * Management only, with the management security code and a reason.
--  * Deleting a learner also deletes their application(s) (so the person
--    can apply again), their file, attendance, marks, documents, portal
--    login (if they are only a learner) and their uploaded files.
--  * Payments and invoices are KEPT as financial records (the learner's
--    name is removed from them); the deletion is written to History.
-- Safe to run more than once.
-- =====================================================================

-- Files (bucket + path) that belong to a learner and/or applications.
create or replace function public.cns_files_of(_student uuid, _apps uuid[])
returns jsonb
language sql
stable
security definer
set search_path = public, storage
as $$
  select coalesce(jsonb_agg(jsonb_build_object('bucket', o.bucket_id, 'name', o.name)), '[]'::jsonb)
  from storage.objects o
  where (o.bucket_id = 'student-files' and _student is not null and (
           o.name like _student::text || '/%'
           or o.name in (select d.file_path from public.student_documents d where d.student_id = _student and d.file_path is not null)))
     or (o.bucket_id = 'absence-proofs' and _student is not null
           and o.name in (select r.file_path from public.absence_reasons r where r.student_id = _student))
     or (o.bucket_id = 'application-files' and split_part(o.name, '/', 1) in (select x::text from unnest(_apps) x))
     or (o.bucket_id = 'bursary-files' and split_part(o.name, '/', 1) in (
           select b.id::text from public.bursaries b
           where b.application_id = any(_apps) or (_student is not null and b.student_id = _student)));
$$;
revoke all on function public.cns_files_of(uuid, uuid[]) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Delete a learner (and their applications).
-- ---------------------------------------------------------------------
create or replace function public.delete_student(_student_id uuid, _key text, _reason text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  s public.students;
  _check text;
  _apps uuid[];
  _files jsonb;
  _label text;
  _only_learner boolean;
begin
  if not public.has_role(auth.uid(), 'super_admin') then
    raise exception 'Only Management can delete a learner';
  end if;
  if coalesce(trim(_reason), '') = '' then
    raise exception 'Please give the reason for deleting';
  end if;
  _check := public.check_management_key(_key);
  if _check = 'not_set' then return jsonb_build_object('status', 'no_key_set'); end if;
  if _check = 'locked' then return jsonb_build_object('status', 'locked'); end if;
  if _check = 'wrong' then return jsonb_build_object('status', 'wrong_key'); end if;

  select * into s from public.students where id = _student_id for update;
  if not found then raise exception 'This learner no longer exists'; end if;
  _label := trim(s.first_names || ' ' || s.surname) || coalesce(' (' || nullif(s.student_number, '') || ')', '');

  -- Their application(s): the one they were enrolled from, and any with the same ID number.
  select coalesce(array_agg(a.id), '{}') into _apps
  from public.applications a
  where a.id = (to_jsonb(s) ->> 'application_id')::uuid
     or (coalesce(s.id_number, '') <> ''
         and upper(regexp_replace(coalesce(a.id_number, ''), '[\s-]', '', 'g')) = upper(regexp_replace(s.id_number, '[\s-]', '', 'g')));

  _files := public.cns_files_of(s.id, _apps);

  perform public.record_event('registrations', 'delete', 'learner', s.id::text, _label,
    'Deleted by Management. Reason: ' || trim(_reason));

  delete from public.applications where id = any(_apps);
  delete from public.students where id = s.id;

  -- Their portal login: removed if they are only a learner, otherwise only the learner access.
  if s.user_id is not null then
    select not exists (select 1 from public.user_roles where user_id = s.user_id and role <> 'student') into _only_learner;
    if _only_learner then
      delete from auth.users where id = s.user_id;
    else
      delete from public.user_roles where user_id = s.user_id and role = 'student';
    end if;
  end if;

  return jsonb_build_object('status', 'done', 'files', _files, 'applications', coalesce(array_length(_apps, 1), 0));
end;
$$;
revoke all on function public.delete_student(uuid, text, text) from public, anon;
grant execute on function public.delete_student(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------
-- Delete an application (not yet a learner).
-- ---------------------------------------------------------------------
create or replace function public.delete_application(_application_id uuid, _key text, _reason text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  a public.applications;
  _check text;
  _files jsonb;
begin
  if not public.has_role(auth.uid(), 'super_admin') then
    raise exception 'Only Management can delete an application';
  end if;
  if coalesce(trim(_reason), '') = '' then
    raise exception 'Please give the reason for deleting';
  end if;
  _check := public.check_management_key(_key);
  if _check = 'not_set' then return jsonb_build_object('status', 'no_key_set'); end if;
  if _check = 'locked' then return jsonb_build_object('status', 'locked'); end if;
  if _check = 'wrong' then return jsonb_build_object('status', 'wrong_key'); end if;

  select * into a from public.applications where id = _application_id for update;
  if not found then raise exception 'This application no longer exists'; end if;
  if exists (select 1 from public.students s where (to_jsonb(s) ->> 'application_id')::uuid = a.id) then
    raise exception 'This applicant is already a learner. Open the learner and delete the learner instead – that removes the application too.';
  end if;

  _files := public.cns_files_of(null, array[a.id]);
  perform public.record_event('admissions', 'delete', 'application', a.id::text,
    trim(a.first_names || ' ' || a.surname) || coalesce(' (' || a.reference_number || ')', ''),
    'Deleted by Management. Reason: ' || trim(_reason));
  delete from public.applications where id = a.id;
  return jsonb_build_object('status', 'done', 'files', _files);
end;
$$;
revoke all on function public.delete_application(uuid, text, text) from public, anon;
grant execute on function public.delete_application(uuid, text, text) to authenticated;

-- However a learner file is deleted (here, or an approved delete request from an
-- administrator), their application(s) and learner-only login go with it, so the
-- person can apply again and nobody keeps a login without a learner file.
create or replace function public.students_cleanup_on_delete()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.applications a
  where a.id = (to_jsonb(old) ->> 'application_id')::uuid
     or (coalesce(old.id_number, '') <> ''
         and upper(regexp_replace(coalesce(a.id_number, ''), '[\s-]', '', 'g')) = upper(regexp_replace(old.id_number, '[\s-]', '', 'g')));
  if old.user_id is not null then
    if not exists (select 1 from public.user_roles where user_id = old.user_id and role <> 'student') then
      delete from auth.users where id = old.user_id;
    else
      delete from public.user_roles where user_id = old.user_id and role = 'student';
    end if;
  end if;
  return old;
end;
$$;
drop trigger if exists students_cleanup_on_delete on public.students;
create trigger students_cleanup_on_delete after delete on public.students
  for each row execute function public.students_cleanup_on_delete();

-- Management may remove these files (done by the system right after a deletion).
drop policy if exists "Management: delete learner files" on storage.objects;
create policy "Management: delete learner files" on storage.objects for delete to authenticated
  using (bucket_id in ('student-files', 'application-files', 'bursary-files', 'absence-proofs')
         and public.has_role(auth.uid(), 'super_admin'));

notify pgrst, 'reload schema';
