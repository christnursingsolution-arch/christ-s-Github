-- =====================================================================
-- CNS-IMS · Migration 002 · Admissions & Document Management
--   * public online applications (applicants apply without logging in)
--   * automatic application reference numbers (APP2026-0001)
--   * optional document uploads with the application (private bucket)
--   * review workflow: submitted -> under review -> approved / rejected -> enrolled
--   * one-click enrolment: an approved application becomes a learner file
--
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- (Migration 001 must already have been run.)
-- =====================================================================

create type public.application_status as enum
  ('submitted', 'under_review', 'approved', 'rejected', 'enrolled', 'withdrawn');

create table public.application_number_counters (
  year        integer primary key,
  last_value  integer not null default 0
);
alter table public.application_number_counters enable row level security;

create table public.applications (
  id                              uuid primary key default gen_random_uuid(),
  reference_number                text not null unique,
  first_names                     text not null,
  surname                         text not null,
  id_number                       text not null,
  date_of_birth                   date,
  gender                          text,
  nationality                     text,
  home_language                   text,
  population_group                text,
  disability                      text,
  employment_status               text,
  email                           text,
  phone                           text not null,
  alternative_phone               text,
  address_line1                   text,
  address_line2                   text,
  city                            text,
  province                        text,
  postal_code                     text,
  emergency_contact_name          text,
  emergency_contact_relationship  text,
  emergency_contact_phone         text,
  qualification_id                uuid references public.qualifications (id) on delete set null,
  learning_mode                   public.learning_mode not null default 'face_to_face',
  highest_grade                   text,
  school_name                     text,
  how_heard                       text,
  motivation                      text,
  consent_given                   boolean not null default false,
  status                          public.application_status not null default 'submitted',
  review_notes                    text,
  reviewed_by                     uuid references auth.users (id) on delete set null,
  reviewed_at                     timestamptz,
  student_id                      uuid references public.students (id) on delete set null,
  created_at                      timestamptz not null default now(),
  updated_at                      timestamptz not null default now()
);

create index applications_status_idx on public.applications (status);
create index applications_id_number_idx on public.applications (id_number);

create trigger applications_updated_at before update on public.applications
  for each row execute function public.set_updated_at();

-- Learner files remember the application they came from, and gain the
-- learner details QCTO learner records ask for.
alter table public.students
  add column application_id    uuid references public.applications (id) on delete set null,
  add column nationality       text,
  add column home_language     text,
  add column population_group  text,
  add column disability        text,
  add column employment_status text;

-- Reference numbers look like APP2026-0001 and restart each year.
create or replace function public.assign_application_number()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  _year integer := extract(year from now())::integer;
  _next integer;
begin
  if new.reference_number is null or new.reference_number = '' then
    insert into public.application_number_counters (year, last_value)
    values (_year, 1)
    on conflict (year) do update set last_value = public.application_number_counters.last_value + 1
    returning last_value into _next;
    new.reference_number := 'APP' || _year || '-' || lpad(_next::text, 4, '0');
  end if;
  return new;
end;
$$;

create trigger applications_assign_number before insert on public.applications
  for each row execute function public.assign_application_number();

-- ---------------------------------------------------------------------
-- Row-level security: only administrators see applications.
-- The public submits through submit_application() below, never directly.
-- ---------------------------------------------------------------------
alter table public.applications enable row level security;

create policy "Applications: admins read" on public.applications
  for select to authenticated using (public.is_staff_admin(auth.uid()));
create policy "Applications: admins update" on public.applications
  for update to authenticated
  using (public.is_staff_admin(auth.uid())) with check (public.is_staff_admin(auth.uid()));
create policy "Applications: super admin delete" on public.applications
  for delete to authenticated using (public.has_role(auth.uid(), 'super_admin'));

-- Applicants (not logged in) may see the list of active qualifications.
create policy "Qualifications: public read active" on public.qualifications
  for select to anon using (is_active);

-- ---------------------------------------------------------------------
-- Public submission. Validates input, forces status = 'submitted' and
-- returns only the new id and reference number.
-- ---------------------------------------------------------------------
create or replace function public.submit_application(application jsonb)
returns table (id uuid, reference_number text)
language plpgsql
security definer
set search_path = public
as $$
declare
  a jsonb := application;
  _new public.applications;
  _txt text;
begin
  if coalesce(trim(a ->> 'first_names'), '') = '' or coalesce(trim(a ->> 'surname'), '') = '' then
    raise exception 'First name(s) and surname are required';
  end if;
  if coalesce(trim(a ->> 'id_number'), '') = '' then
    raise exception 'ID or passport number is required';
  end if;
  if coalesce(trim(a ->> 'phone'), '') = '' then
    raise exception 'A cellphone number is required';
  end if;
  if coalesce((a ->> 'consent_given')::boolean, false) is not true then
    raise exception 'Consent is required to submit an application';
  end if;
  -- Guard against oversized submissions.
  for _txt in select value from jsonb_each_text(a) loop
    if length(_txt) > 2000 then
      raise exception 'One of the answers is too long';
    end if;
  end loop;

  insert into public.applications (
    first_names, surname, id_number, date_of_birth, gender,
    nationality, home_language, population_group, disability, employment_status,
    email, phone, alternative_phone,
    address_line1, address_line2, city, province, postal_code,
    emergency_contact_name, emergency_contact_relationship, emergency_contact_phone,
    qualification_id, learning_mode, highest_grade, school_name, how_heard, motivation, consent_given
  ) values (
    trim(a ->> 'first_names'), trim(a ->> 'surname'), trim(a ->> 'id_number'),
    nullif(a ->> 'date_of_birth', '')::date, nullif(a ->> 'gender', ''),
    nullif(trim(a ->> 'nationality'), ''), nullif(trim(a ->> 'home_language'), ''),
    nullif(a ->> 'population_group', ''), nullif(a ->> 'disability', ''), nullif(a ->> 'employment_status', ''),
    nullif(trim(a ->> 'email'), ''), trim(a ->> 'phone'), nullif(trim(a ->> 'alternative_phone'), ''),
    nullif(trim(a ->> 'address_line1'), ''), nullif(trim(a ->> 'address_line2'), ''),
    nullif(trim(a ->> 'city'), ''), nullif(a ->> 'province', ''), nullif(trim(a ->> 'postal_code'), ''),
    nullif(trim(a ->> 'emergency_contact_name'), ''), nullif(trim(a ->> 'emergency_contact_relationship'), ''),
    nullif(trim(a ->> 'emergency_contact_phone'), ''),
    (select q.id from public.qualifications q where q.id::text = a ->> 'qualification_id' and q.is_active),
    coalesce(nullif(a ->> 'learning_mode', ''), 'face_to_face')::public.learning_mode,
    nullif(trim(a ->> 'highest_grade'), ''), nullif(trim(a ->> 'school_name'), ''),
    nullif(trim(a ->> 'how_heard'), ''), nullif(trim(a ->> 'motivation'), ''), true
  )
  returning * into _new;

  return query select _new.id, _new.reference_number;
end;
$$;

grant execute on function public.submit_application(jsonb) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Enrolment: turns an approved application into a learner file.
-- The student number and document checklist are created by the
-- existing student triggers.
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
  _student_id uuid;
begin
  if not public.is_staff_admin(auth.uid()) then
    raise exception 'Only administrators can enrol applicants';
  end if;

  select * into a from public.applications where applications.id = _application_id for update;
  if not found then raise exception 'Application not found'; end if;
  if a.status = 'enrolled' then raise exception 'This applicant has already been enrolled'; end if;
  if a.status <> 'approved' then raise exception 'Approve the application before enrolling'; end if;
  if exists (select 1 from public.students s where s.id_number = a.id_number) then
    raise exception 'A learner with ID/passport number % already exists', a.id_number;
  end if;

  if _group_id is not null then
    select * into g from public.learner_groups where learner_groups.id = _group_id;
  end if;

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
    coalesce(g.qualification_id, a.qualification_id), g.id, g.facilitator_id,
    coalesce(g.learning_mode, a.learning_mode), 'active', a.id, auth.uid()
  )
  returning students.id into _student_id;

  update public.applications
  set status = 'enrolled', student_id = _student_id, reviewed_by = auth.uid(), reviewed_at = now()
  where applications.id = _application_id;

  return _student_id;
end;
$$;

revoke execute on function public.enrol_application(uuid, uuid) from public, anon;
grant execute on function public.enrol_application(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Application documents: private bucket, 5 MB per file, PDF/images only.
-- Applicants may only ADD files, only to an application submitted in the
-- last two hours. They can never read, list, change or delete files.
-- Files are stored as  <application_id>/<file name>
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('application-files', 'application-files', false, 5242880,
        array['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic'])
on conflict (id) do nothing;

create or replace function public.can_upload_application_file(_folder text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.applications a
    where a.id::text = _folder
      and a.status = 'submitted'
      and a.created_at > now() - interval '2 hours'
  );
$$;

grant execute on function public.can_upload_application_file(text) to anon, authenticated;

create policy "Application files: applicants upload" on storage.objects
  for insert to anon, authenticated
  with check (
    bucket_id = 'application-files'
    and public.can_upload_application_file((storage.foldername(name))[1])
  );

create policy "Application files: admins manage" on storage.objects
  for all to authenticated
  using (bucket_id = 'application-files' and public.is_staff_admin(auth.uid()))
  with check (bucket_id = 'application-files' and public.is_staff_admin(auth.uid()));
