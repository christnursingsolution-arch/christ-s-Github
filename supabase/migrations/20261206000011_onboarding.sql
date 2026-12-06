-- =====================================================================
-- CNS-IMS · Migration 011 · Onboarding of approved applicants
--   * class (intake) details: orientation date/time, class times,
--     class days and venue address
--   * the class offered is chosen when an application is approved
--   * a reason is recorded (and sent) when an application is not successful
--   * uniform information and onboarding documents (terms & conditions,
--     code of conduct, …) that approved applicants must sign and return
--     a number of business days (default 5) before the class starts
--   * approved applicants upload signed copies on their status page
--
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- =====================================================================

alter table public.learner_groups
  add column if not exists orientation_date date,
  add column if not exists orientation_time time,
  add column if not exists class_start_time time,
  add column if not exists class_end_time time,
  add column if not exists class_days text,
  add column if not exists venue_address text;

alter table public.applications
  add column if not exists group_id uuid references public.learner_groups (id) on delete set null,
  add column if not exists decision_reason text;

alter table public.institution_settings
  add column if not exists uniform_info text,
  add column if not exists onboarding_lead_business_days integer not null default 5
    check (onboarding_lead_business_days between 0 and 30);

-- ---------------------------------------------------------------------
-- Documents approved applicants must download, sign and return.
-- ---------------------------------------------------------------------
create table public.onboarding_documents (
  id                  uuid primary key default gen_random_uuid(),
  title               text not null,
  description         text,
  file_path           text,              -- in the public "institution-files" bucket
  requires_signature  boolean not null default true,
  is_active           boolean not null default true,
  sort_order          integer not null default 0,
  created_at          timestamptz not null default now()
);
alter table public.onboarding_documents enable row level security;
create policy "Onboarding documents: everyone reads active" on public.onboarding_documents
  for select to anon, authenticated using (is_active or public.is_staff_admin(auth.uid()));
create policy "Onboarding documents: admins manage" on public.onboarding_documents
  for all to authenticated
  using (public.is_staff_admin(auth.uid())) with check (public.is_staff_admin(auth.uid()));

insert into public.onboarding_documents (title, description, sort_order) values
  ('Terms and conditions', 'Read, sign and return.', 1),
  ('Student code of conduct', 'Read, sign and return.', 2);

-- Public bucket for documents the institution hands out (not learner files).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('institution-files', 'institution-files', true, 10485760,
        array['application/pdf', 'image/jpeg', 'image/png', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/msword'])
on conflict (id) do nothing;

create policy "Institution files: admins manage" on storage.objects
  for all to authenticated
  using (bucket_id = 'institution-files' and public.is_staff_admin(auth.uid()))
  with check (bucket_id = 'institution-files' and public.is_staff_admin(auth.uid()));

-- ---------------------------------------------------------------------
-- Approved applicants may upload their signed copies:
--   application-files/<application id>/signed-<document id>.<ext>
-- ---------------------------------------------------------------------
create or replace function public.can_upload_signed_document(_name text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select _name ~ '^[0-9a-f-]{36}/signed-[0-9a-f-]{36}\.[a-z0-9]{2,5}$'
    and exists (
      select 1 from public.applications a
      where a.id::text = split_part(_name, '/', 1)
        and a.status in ('approved', 'enrolled'))
    and exists (
      select 1 from public.onboarding_documents d
      where d.id::text = substring(split_part(_name, '/', 2) from 8 for 36) and d.is_active);
$$;
grant execute on function public.can_upload_signed_document(text) to anon, authenticated;

create policy "Application files: applicants upload signed documents" on storage.objects
  for insert to anon, authenticated
  with check (bucket_id = 'application-files' and public.can_upload_signed_document(name));

-- ---------------------------------------------------------------------
-- n business days (Mon–Fri) before a date. Public holidays are not
-- taken into account.
-- ---------------------------------------------------------------------
create or replace function public.business_days_before(_d date, _n integer)
returns date
language plpgsql
immutable
as $$
declare
  r date := _d;
  left_ integer := _n;
begin
  while left_ > 0 loop
    r := r - 1;
    if extract(isodow from r) < 6 then left_ := left_ - 1; end if;
  end loop;
  return r;
end;
$$;

-- ---------------------------------------------------------------------
-- Status page lookup, now with class details, the reason for an
-- unsuccessful application and the documents to sign.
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
      select jsonb_agg(split_part(f, '.', 1) order by f) from unnest(files) f where f not like 'signed-%'
    ), '[]'::jsonb),
    'onboarding', onboarding
  );
end;
$$;

grant execute on function public.track_application(uuid, text, text) to anon, authenticated;
