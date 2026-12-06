-- =====================================================================
-- CNS-IMS · Migration 003 · Registration fees & payments
--   * a registration fee per qualification
--   * institution settings: name, contact and banking details for EFT
--   * payments ledger (the start of the Financial Management module)
--   * the fee due is captured on each application when it is submitted
--   * optional rule: no enrolment until the registration fee is paid
--
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- (Migrations 001 and 002 must already have been run.)
-- =====================================================================

alter table public.qualifications
  add column registration_fee numeric(10, 2) not null default 0 check (registration_fee >= 0);

-- ---------------------------------------------------------------------
-- Institution settings (exactly one row)
-- ---------------------------------------------------------------------
create table public.institution_settings (
  id                            boolean primary key default true check (id),
  institution_name              text not null default 'Christ Nursing Solution',
  contact_phone                 text,
  contact_email                 text,
  bank_name                     text,
  account_name                  text,
  account_number                text,
  branch_code                   text,
  account_type                  text,
  payment_instructions          text,
  require_fee_before_enrolment  boolean not null default true,
  updated_at                    timestamptz not null default now()
);

create trigger institution_settings_updated_at before update on public.institution_settings
  for each row execute function public.set_updated_at();

insert into public.institution_settings (id) values (true) on conflict do nothing;

alter table public.institution_settings enable row level security;

-- Applicants need the banking details to pay by EFT, so everyone may read them.
create policy "Institution settings: everyone reads" on public.institution_settings
  for select to anon, authenticated using (true);
create policy "Institution settings: admins update" on public.institution_settings
  for update to authenticated
  using (public.is_staff_admin(auth.uid())) with check (public.is_staff_admin(auth.uid()));

-- ---------------------------------------------------------------------
-- Payments ledger
-- ---------------------------------------------------------------------
create type public.payment_method as enum ('eft', 'cash', 'card', 'payfast', 'other');
create type public.payment_category as enum ('registration_fee', 'tuition', 'graduation', 'uniform', 'other');

create table public.payments (
  id              uuid primary key default gen_random_uuid(),
  application_id  uuid references public.applications (id) on delete set null,
  student_id      uuid references public.students (id) on delete set null,
  category        public.payment_category not null default 'registration_fee',
  amount          numeric(10, 2) not null check (amount > 0),
  payment_date    date not null default current_date,
  method          public.payment_method not null default 'eft',
  reference       text,
  notes           text,
  recorded_by     uuid references auth.users (id) on delete set null default auth.uid(),
  created_at      timestamptz not null default now(),
  check (application_id is not null or student_id is not null)
);

create index payments_application_idx on public.payments (application_id);
create index payments_student_idx on public.payments (student_id);

alter table public.payments enable row level security;

create policy "Payments: admins manage" on public.payments
  for all to authenticated
  using (public.is_staff_admin(auth.uid())) with check (public.is_staff_admin(auth.uid()));
create policy "Payments: learner reads own" on public.payments
  for select to authenticated
  using (exists (select 1 from public.students s where s.id = student_id and s.user_id = auth.uid()));

-- ---------------------------------------------------------------------
-- Applications remember the fee that applied when they were submitted
-- ---------------------------------------------------------------------
alter table public.applications
  add column registration_fee_due numeric(10, 2) not null default 0;

create or replace function public.set_application_fee()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' or new.qualification_id is distinct from old.qualification_id then
    new.registration_fee_due := coalesce(
      (select q.registration_fee from public.qualifications q where q.id = new.qualification_id), 0);
  end if;
  return new;
end;
$$;

create trigger applications_set_fee before insert or update of qualification_id on public.applications
  for each row execute function public.set_application_fee();

-- Total registration fee paid against an application.
create or replace function public.application_amount_paid(_application_id uuid)
returns numeric
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(sum(amount), 0) from public.payments
  where application_id = _application_id and category = 'registration_fee';
$$;

-- ---------------------------------------------------------------------
-- Enrolment now checks the registration fee and moves payments onto the
-- new learner's account.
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
  _require boolean;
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

  select require_fee_before_enrolment into _require from public.institution_settings limit 1;
  if coalesce(_require, true) and a.registration_fee_due > public.application_amount_paid(a.id) then
    raise exception 'The registration fee has not been paid in full (R% outstanding)',
      to_char(a.registration_fee_due - public.application_amount_paid(a.id), 'FM999G990D00');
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

  update public.payments set student_id = _student_id where application_id = a.id;

  -- Tick off "Payment proof" on the new checklist when the fee is paid.
  if public.application_amount_paid(a.id) > 0 then
    update public.student_documents sd
    set status = 'received', received_at = now()
    from public.document_types dt
    where sd.document_type_id = dt.id and sd.student_id = _student_id and dt.name = 'Payment proof';
  end if;

  update public.applications
  set status = 'enrolled', student_id = _student_id, reviewed_by = auth.uid(), reviewed_at = now()
  where applications.id = _application_id;

  return _student_id;
end;
$$;

revoke execute on function public.enrol_application(uuid, uuid) from public, anon;
grant execute on function public.enrol_application(uuid, uuid) to authenticated;
