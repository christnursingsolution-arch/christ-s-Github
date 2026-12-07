-- =====================================================================
-- CNS-IMS · Migration 030 · "Provisionally accepted" applications
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
--
-- The office can provisionally accept an application, say why, and list
-- what is still needed (with an optional deadline). The applicant is
-- emailed, sees it on the tracking page and can upload what is missing
-- there:  application-files/<application id>/extra-<time>.<ext>
-- The office then approves (the usual next step) or declines.
-- =====================================================================

-- The new status sits between "under review" and "approved".
alter type public.application_status add value if not exists 'provisionally_accepted' after 'under_review';

alter table public.applications
  add column if not exists provisional_reason       text,
  add column if not exists provisional_requirements text,
  add column if not exists provisional_due          date;

-- ---------------------------------------------------------------------
-- Provisionally accepted applicants may upload what is missing
-- (at most 15 files). (The new status is compared as text, so this
-- script works in one go.)
-- ---------------------------------------------------------------------
create or replace function public.can_upload_missing_document(_name text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select _name ~ '^[0-9a-f-]{36}/extra-[0-9]{10,14}\.[a-z0-9]{2,5}$'
    and exists (
      select 1 from public.applications a
      where a.id::text = split_part(_name, '/', 1)
        and a.status::text = 'provisionally_accepted')
    and (select count(*) from storage.objects o
         where o.bucket_id = 'application-files'
           and o.name like split_part(_name, '/', 1) || '/extra-%') < 15;
$$;
grant execute on function public.can_upload_missing_document(text) to anon, authenticated;

drop policy if exists "Application files: provisional applicants upload missing documents" on storage.objects;
create policy "Application files: provisional applicants upload missing documents" on storage.objects
  for insert to anon, authenticated
  with check (bucket_id = 'application-files' and public.can_upload_missing_document(name));

-- ---------------------------------------------------------------------
-- Status page lookup, now also with the provisional acceptance details.
-- ---------------------------------------------------------------------
create or replace function public.track_application(
  p_token uuid default null,
  p_reference text default null,
  p_id_number text default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  a     public.applications;
  g     public.learner_groups;
  st    public.institution_settings;
  files text[];
  onboarding jsonb := null;
  provisional jsonb := null;
begin
  if p_token is not null then
    select * into a from public.applications where tracking_token = p_token;
  elsif coalesce(trim(p_reference), '') <> '' and coalesce(trim(p_id_number), '') <> '' then
    select * into a from public.applications
    where upper(reference_number) = upper(trim(p_reference))
      and replace(id_number, ' ', '') = replace(trim(p_id_number), ' ', '');
  end if;

  if a.id is null then
    return null;
  end if;

  select array_agg(split_part(o.name, '/', 2)) into files
  from storage.objects o
  where o.bucket_id = 'application-files' and o.name like a.id::text || '/%';

  if a.status in ('approved', 'enrolled') then
    select * into g from public.learner_groups where id = coalesce(a.group_id,
      (select s.group_id from public.students s where s.id = a.student_id));
    select * into st from public.institution_settings limit 1;
    onboarding := jsonb_build_object(
      'upload_key', a.id,
      'class_name', g.name,
      'start_date', g.start_date,
      'orientation_date', g.orientation_date,
      'orientation_time', g.orientation_time,
      'class_start_time', g.class_start_time,
      'class_end_time', g.class_end_time,
      'class_days', g.class_days,
      'venue_address', coalesce(g.venue_address, st.physical_address),
      'uniform_info', st.uniform_info,
      'deadline', case when g.start_date is not null
        then public.business_days_before(g.start_date, coalesce(st.onboarding_lead_business_days, 5)) end,
      'documents', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', d.id, 'title', d.title, 'description', d.description, 'file_path', d.file_path,
          'requires_signature', d.requires_signature,
          'submitted', exists (select 1 from unnest(coalesce(files, '{}')) f where f like 'signed-' || d.id::text || '.%'))
          order by d.sort_order, d.title)
        from public.onboarding_documents d where d.is_active), '[]'::jsonb)
    );
  end if;

  -- Provisionally accepted: why, what is still needed, and where to upload it.
  if a.status::text = 'provisionally_accepted' then
    provisional := jsonb_build_object(
      'upload_key', a.id,
      'reason', a.provisional_reason,
      'requirements', a.provisional_requirements,
      'due', a.provisional_due,
      'uploads', coalesce((
        select jsonb_agg(f order by f) from unnest(coalesce(files, '{}')) f where f like 'extra-%'
      ), '[]'::jsonb)
    );
  end if;

  return jsonb_build_object(
    'reference_number', a.reference_number,
    'first_names', a.first_names,
    'surname', a.surname,
    'course', (select q.title from public.qualifications q where q.id = a.qualification_id),
    'learning_mode', a.learning_mode,
    'status', a.status,
    'submitted_at', a.created_at,
    'reviewed_at', a.reviewed_at,
    'decision_reason', case when a.status = 'rejected' then a.decision_reason end,
    'registration_fee_due', a.registration_fee_due,
    'amount_paid', public.application_amount_paid(a.id),
    'student_number', (select s.student_number from public.students s where s.id = a.student_id),
    'documents', coalesce((
      select jsonb_agg(split_part(f, '.', 1) order by f) from unnest(files) f where f not like 'signed-%' and f not like 'extra-%'
    ), '[]'::jsonb),
    'onboarding', onboarding,
    'provisional', provisional
  );
end;
$$;

grant execute on function public.track_application(uuid, text, text) to anon, authenticated;

notify pgrst, 'reload schema';
