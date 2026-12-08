-- =====================================================================
-- CNS-IMS · Migration 064
-- Fix: deleting a learner or application failed with
--   new row for relation "payments" violates check constraint "payments_check"
-- Payments (and online payments, payment requests and item loans) are
-- kept as financial records. When the learner / application is deleted,
-- they keep a label "Deleted learner: Name (SN…)" instead of the link.
-- Safe to run more than once.
-- =====================================================================

alter table public.payments           add column if not exists deleted_person text;
alter table public.payfast_payments   add column if not exists deleted_person text;
alter table public.payment_requests   add column if not exists deleted_person text;
alter table public.inventory_loans    add column if not exists deleted_person text;

alter table public.payments drop constraint if exists payments_check;
alter table public.payments drop constraint if exists payments_owner_check;
alter table public.payments add constraint payments_owner_check
  check (application_id is not null or student_id is not null or deleted_person is not null);

alter table public.payfast_payments drop constraint if exists payfast_payments_check;
alter table public.payfast_payments drop constraint if exists payfast_payments_owner_check;
alter table public.payfast_payments add constraint payfast_payments_owner_check
  check (application_id is not null or student_id is not null or deleted_person is not null);

alter table public.payment_requests drop constraint if exists payment_requests_check;
alter table public.payment_requests drop constraint if exists payment_requests_owner_check;
alter table public.payment_requests add constraint payment_requests_owner_check
  check (application_id is not null or student_id is not null or deleted_person is not null);

alter table public.inventory_loans drop constraint if exists inventory_loans_check;
alter table public.inventory_loans drop constraint if exists inventory_loans_owner_check;
alter table public.inventory_loans add constraint inventory_loans_owner_check
  check (student_id is not null or staff_id is not null or deleted_person is not null);

-- Before a learner is deleted: label their financial records.
create or replace function public.label_records_of_deleted_student()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  _l text := 'Deleted learner: ' || trim(old.first_names || ' ' || old.surname)
             || coalesce(' (' || nullif(old.student_number, '') || ')', '');
begin
  update public.payments         set deleted_person = coalesce(deleted_person, _l) where student_id = old.id;
  update public.payfast_payments set deleted_person = coalesce(deleted_person, _l) where student_id = old.id;
  update public.payment_requests set deleted_person = coalesce(deleted_person, _l) where student_id = old.id;
  update public.inventory_loans  set deleted_person = coalesce(deleted_person, _l) where student_id = old.id;
  return old;
end;
$$;
drop trigger if exists students_label_records on public.students;
create trigger students_label_records before delete on public.students
  for each row execute function public.label_records_of_deleted_student();

-- Before an application is deleted: the same for its payments.
create or replace function public.label_records_of_deleted_application()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  _l text := 'Deleted application: ' || trim(old.first_names || ' ' || old.surname)
             || coalesce(' (' || nullif(old.reference_number, '') || ')', '');
begin
  update public.payments         set deleted_person = coalesce(deleted_person, _l) where application_id = old.id;
  update public.payfast_payments set deleted_person = coalesce(deleted_person, _l) where application_id = old.id;
  update public.payment_requests set deleted_person = coalesce(deleted_person, _l) where application_id = old.id;
  return old;
end;
$$;
drop trigger if exists applications_label_records on public.applications;
create trigger applications_label_records before delete on public.applications
  for each row execute function public.label_records_of_deleted_application();

notify pgrst, 'reload schema';
