-- =====================================================================
-- CNS-IMS · Migration 065
-- Deleting an application whose applicant is already a learner:
-- Management can tick "Also delete the learner" – then the learner file
-- is deleted too (same as deleting the learner). Without the tick it is
-- refused as before.
-- Safe to run more than once.
-- =====================================================================

drop function if exists public.delete_application(uuid, text, text);

create or replace function public.delete_application(_application_id uuid, _key text, _reason text, _with_learner boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  a public.applications;
  _check text;
  _files jsonb;
  _learner uuid;
  _res jsonb;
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

  select s.id into _learner from public.students s where (to_jsonb(s) ->> 'application_id')::uuid = a.id limit 1;
  if _learner is not null then
    if not coalesce(_with_learner, false) then
      raise exception 'This applicant is already a learner. Tick "Also delete the learner" to delete both, or open the learner and delete the learner.';
    end if;
    -- Deleting the learner removes this application (and any other with the same ID number) too.
    _res := public.delete_student(_learner, _key, _reason);
    _files := coalesce(_res -> 'files', '[]'::jsonb) || public.cns_files_of(null, array[a.id]);
    delete from public.applications where id = a.id;
    return jsonb_build_object('status', 'done', 'files', _files, 'learner_deleted', true);
  end if;

  _files := public.cns_files_of(null, array[a.id]);
  perform public.record_event('admissions', 'delete', 'application', a.id::text,
    trim(a.first_names || ' ' || a.surname) || coalesce(' (' || a.reference_number || ')', ''),
    'Deleted by Management. Reason: ' || trim(_reason));
  delete from public.applications where id = a.id;
  return jsonb_build_object('status', 'done', 'files', _files);
end;
$$;
revoke all on function public.delete_application(uuid, text, text, boolean) from public, anon;
grant execute on function public.delete_application(uuid, text, text, boolean) to authenticated;

notify pgrst, 'reload schema';
