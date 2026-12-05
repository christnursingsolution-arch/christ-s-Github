-- =====================================================================
-- CNS-IMS · Christ Nursing Solution Institutional Management System
-- Migration 001 · Foundation
--   * user profiles and roles (super_admin, admin, facilitator, student)
--   * qualifications and learner groups (cohorts)
--   * students with automatically generated student numbers
--   * document types and per-learner document checklists
--   * private storage for learner documents and photographs
--   * row-level security on every table
--
-- Safe to run once on a new Supabase project:
--   Supabase dashboard -> SQL Editor -> New query -> paste -> Run
-- =====================================================================

-- ---------------------------------------------------------------------
-- Enumerations
-- ---------------------------------------------------------------------
create type public.app_role as enum ('super_admin', 'admin', 'facilitator', 'student');
create type public.student_status as enum ('pending', 'active', 'completed', 'withdrawn');
create type public.learning_mode as enum ('online', 'face_to_face', 'blended');
create type public.document_status as enum ('outstanding', 'received', 'in_progress', 'rejected');

-- ---------------------------------------------------------------------
-- Shared helper: keep updated_at current
-- ---------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------
-- Profiles: one row per login (auth.users)
-- ---------------------------------------------------------------------
create table public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  full_name   text not null default '',
  email       text,
  phone       text,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create trigger profiles_updated_at before update on public.profiles
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------
-- Roles: kept in their own table so users cannot grant themselves access
-- ---------------------------------------------------------------------
create table public.user_roles (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  role        public.app_role not null,
  created_at  timestamptz not null default now(),
  unique (user_id, role)
);

-- Role checks used by the security policies. SECURITY DEFINER avoids
-- recursive policy evaluation on user_roles.
create or replace function public.has_role(_user_id uuid, _role public.app_role)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.user_roles where user_id = _user_id and role = _role);
$$;

create or replace function public.is_staff_admin(_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.user_roles
    where user_id = _user_id and role in ('super_admin', 'admin')
  );
$$;

-- Create a profile for every new login. The very first account on a new
-- installation becomes the Super Administrator; everyone after that has no
-- access until an administrator assigns a role.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, full_name, email)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'full_name', ''), new.email);

  if not exists (select 1 from public.user_roles where role = 'super_admin') then
    insert into public.user_roles (user_id, role) values (new.id, 'super_admin');
  end if;

  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------
-- Qualifications (QCTO occupational qualifications / programmes)
-- ---------------------------------------------------------------------
create table public.qualifications (
  id                     uuid primary key default gen_random_uuid(),
  saqa_id                text,
  qcto_code              text,
  title                  text not null,
  nqf_level              integer check (nqf_level between 1 and 10),
  credits                integer check (credits >= 0),
  notional_hours         integer check (notional_hours >= 0),
  knowledge_hours        integer check (knowledge_hours >= 0),
  practical_hours        integer check (practical_hours >= 0),
  work_experience_hours  integer check (work_experience_hours >= 0),
  is_active              boolean not null default true,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);

create trigger qualifications_updated_at before update on public.qualifications
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------
-- Learner groups / cohorts
-- ---------------------------------------------------------------------
create table public.learner_groups (
  id                uuid primary key default gen_random_uuid(),
  name              text not null,
  qualification_id  uuid references public.qualifications (id) on delete set null,
  facilitator_id    uuid references public.profiles (id) on delete set null,
  learning_mode     public.learning_mode not null default 'face_to_face',
  start_date        date,
  end_date          date,
  is_active         boolean not null default true,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create trigger learner_groups_updated_at before update on public.learner_groups
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------
-- Students: the core learner file
-- ---------------------------------------------------------------------
create table public.student_number_counters (
  year        integer primary key,
  last_value  integer not null default 0
);

create table public.students (
  id                              uuid primary key default gen_random_uuid(),
  student_number                  text not null unique,
  user_id                         uuid unique references auth.users (id) on delete set null, -- learner portal login
  first_names                     text not null,
  surname                         text not null,
  id_number                       text unique, -- SA ID or passport number
  date_of_birth                   date,
  gender                          text,
  email                           text,
  phone                           text,
  alternative_phone               text,
  address_line1                   text,
  address_line2                   text,
  city                            text,
  province                        text,
  postal_code                     text,
  emergency_contact_name          text,
  emergency_contact_relationship  text,
  emergency_contact_phone         text,
  photo_path                      text,
  qualification_id                uuid references public.qualifications (id) on delete set null,
  group_id                        uuid references public.learner_groups (id) on delete set null,
  facilitator_id                  uuid references public.profiles (id) on delete set null,
  learning_mode                   public.learning_mode not null default 'face_to_face',
  registration_date               date not null default current_date,
  status                          public.student_status not null default 'pending',
  notes                           text,
  created_by                      uuid references auth.users (id) on delete set null default auth.uid(),
  created_at                      timestamptz not null default now(),
  updated_at                      timestamptz not null default now()
);

create index students_status_idx on public.students (status);
create index students_qualification_idx on public.students (qualification_id);
create index students_group_idx on public.students (group_id);
create index students_facilitator_idx on public.students (facilitator_id);

create trigger students_updated_at before update on public.students
  for each row execute function public.set_updated_at();

-- Student numbers look like CNS2026-0001 and restart at 0001 each year.
create or replace function public.assign_student_number()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  _year integer := extract(year from coalesce(new.registration_date, current_date))::integer;
  _next integer;
begin
  if new.student_number is null or new.student_number = '' then
    insert into public.student_number_counters (year, last_value)
    values (_year, 1)
    on conflict (year) do update set last_value = public.student_number_counters.last_value + 1
    returning last_value into _next;

    new.student_number := 'CNS' || _year || '-' || lpad(_next::text, 4, '0');
  end if;
  return new;
end;
$$;

create trigger students_assign_number before insert on public.students
  for each row execute function public.assign_student_number();

-- ---------------------------------------------------------------------
-- Document types and per-learner checklist
-- ---------------------------------------------------------------------
create table public.document_types (
  id           uuid primary key default gen_random_uuid(),
  name         text not null unique,
  description  text,
  is_required  boolean not null default true,
  sort_order   integer not null default 0,
  created_at   timestamptz not null default now()
);

create table public.student_documents (
  id                uuid primary key default gen_random_uuid(),
  student_id        uuid not null references public.students (id) on delete cascade,
  document_type_id  uuid not null references public.document_types (id) on delete restrict,
  status            public.document_status not null default 'outstanding',
  file_path         text,
  notes             text,
  received_at       timestamptz,
  verified_by       uuid references auth.users (id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (student_id, document_type_id)
);

create trigger student_documents_updated_at before update on public.student_documents
  for each row execute function public.set_updated_at();

-- Every new learner automatically gets a checklist of required documents.
create or replace function public.create_document_checklist()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.student_documents (student_id, document_type_id)
  select new.id, dt.id from public.document_types dt where dt.is_required
  on conflict do nothing;
  return new;
end;
$$;

create trigger students_document_checklist after insert on public.students
  for each row execute function public.create_document_checklist();

-- ---------------------------------------------------------------------
-- Helper for facilitator access
-- ---------------------------------------------------------------------
create or replace function public.facilitates_student(_user_id uuid, _student_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.students s
    left join public.learner_groups g on g.id = s.group_id
    where s.id = _student_id
      and (s.facilitator_id = _user_id or g.facilitator_id = _user_id)
  );
$$;

-- ---------------------------------------------------------------------
-- Row-level security
--   super_admin / admin : full institutional access (only super_admin deletes learners)
--   facilitator         : read-only access to their own learners
--   student             : read-only access to their own file
-- ---------------------------------------------------------------------
alter table public.profiles                enable row level security;
alter table public.user_roles              enable row level security;
alter table public.qualifications          enable row level security;
alter table public.learner_groups          enable row level security;
alter table public.student_number_counters enable row level security;
alter table public.students                enable row level security;
alter table public.document_types          enable row level security;
alter table public.student_documents       enable row level security;

-- profiles
create policy "Profiles: read own" on public.profiles
  for select to authenticated using (id = auth.uid());
create policy "Profiles: staff read all" on public.profiles
  for select to authenticated
  using (public.is_staff_admin(auth.uid()) or public.has_role(auth.uid(), 'facilitator'));
create policy "Profiles: update own" on public.profiles
  for update to authenticated using (id = auth.uid()) with check (id = auth.uid());
create policy "Profiles: admins update" on public.profiles
  for update to authenticated using (public.is_staff_admin(auth.uid()));

-- user_roles: only Super Administrators grant or remove roles
create policy "Roles: read own" on public.user_roles
  for select to authenticated using (user_id = auth.uid());
create policy "Roles: admins read all" on public.user_roles
  for select to authenticated using (public.is_staff_admin(auth.uid()));
create policy "Roles: super admin insert" on public.user_roles
  for insert to authenticated with check (public.has_role(auth.uid(), 'super_admin'));
create policy "Roles: super admin delete" on public.user_roles
  for delete to authenticated using (public.has_role(auth.uid(), 'super_admin'));

-- qualifications
create policy "Qualifications: signed-in read" on public.qualifications
  for select to authenticated using (true);
create policy "Qualifications: admins manage" on public.qualifications
  for all to authenticated
  using (public.is_staff_admin(auth.uid())) with check (public.is_staff_admin(auth.uid()));

-- learner groups
create policy "Groups: staff read" on public.learner_groups
  for select to authenticated
  using (public.is_staff_admin(auth.uid()) or public.has_role(auth.uid(), 'facilitator'));
create policy "Groups: admins manage" on public.learner_groups
  for all to authenticated
  using (public.is_staff_admin(auth.uid())) with check (public.is_staff_admin(auth.uid()));

-- student_number_counters: only touched by the trigger (no policies = no direct access)

-- students
create policy "Students: admins read" on public.students
  for select to authenticated using (public.is_staff_admin(auth.uid()));
create policy "Students: facilitators read own learners" on public.students
  for select to authenticated
  using (public.has_role(auth.uid(), 'facilitator') and public.facilitates_student(auth.uid(), id));
create policy "Students: learner reads own file" on public.students
  for select to authenticated using (user_id = auth.uid());
create policy "Students: admins insert" on public.students
  for insert to authenticated with check (public.is_staff_admin(auth.uid()));
create policy "Students: admins update" on public.students
  for update to authenticated
  using (public.is_staff_admin(auth.uid())) with check (public.is_staff_admin(auth.uid()));
create policy "Students: super admin delete" on public.students
  for delete to authenticated using (public.has_role(auth.uid(), 'super_admin'));

-- document types
create policy "Document types: signed-in read" on public.document_types
  for select to authenticated using (true);
create policy "Document types: admins manage" on public.document_types
  for all to authenticated
  using (public.is_staff_admin(auth.uid())) with check (public.is_staff_admin(auth.uid()));

-- student documents
create policy "Student documents: admins manage" on public.student_documents
  for all to authenticated
  using (public.is_staff_admin(auth.uid())) with check (public.is_staff_admin(auth.uid()));
create policy "Student documents: facilitators read" on public.student_documents
  for select to authenticated
  using (public.has_role(auth.uid(), 'facilitator') and public.facilitates_student(auth.uid(), student_id));
create policy "Student documents: learner reads own" on public.student_documents
  for select to authenticated
  using (exists (select 1 from public.students s where s.id = student_id and s.user_id = auth.uid()));

-- ---------------------------------------------------------------------
-- Private storage bucket for learner documents and photographs.
-- Files are stored as  <student_id>/<file name>
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('student-files', 'student-files', false)
on conflict (id) do nothing;

create policy "Student files: admins manage" on storage.objects
  for all to authenticated
  using (bucket_id = 'student-files' and public.is_staff_admin(auth.uid()))
  with check (bucket_id = 'student-files' and public.is_staff_admin(auth.uid()));

create policy "Student files: facilitators read" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'student-files'
    and public.has_role(auth.uid(), 'facilitator')
    and exists (
      select 1 from public.students s
      where s.id::text = (storage.foldername(name))[1]
        and public.facilitates_student(auth.uid(), s.id)
    )
  );

create policy "Student files: learner reads own" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'student-files'
    and exists (
      select 1 from public.students s
      where s.user_id = auth.uid() and s.id::text = (storage.foldername(name))[1]
    )
  );

-- ---------------------------------------------------------------------
-- Starting data (institutional configuration only – no learner records)
-- ---------------------------------------------------------------------
insert into public.document_types (name, sort_order) values
  ('Certified ID copy', 1),
  ('ID photograph', 2),
  ('Proof of residence', 3),
  ('School certificate', 4),
  ('Registration form', 5),
  ('Student agreement', 6),
  ('Payment proof', 7),
  ('Portfolio of Evidence', 8)
on conflict (name) do nothing;

-- Programme named by the institution. Fill in the SAQA ID, QCTO code, NQF
-- level, credits and the hour split under Settings -> Qualifications.
insert into public.qualifications (title, notional_hours)
values ('Home-Based Care Personal Worker', 1350);
