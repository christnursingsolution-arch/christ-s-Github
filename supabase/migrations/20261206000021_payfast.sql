-- =====================================================================
-- CNS-IMS · Migration 021 · PayFast online payments
--   * applicants pay the registration fee, learners pay tuition online
--   * every online payment attempt is kept in payfast_payments;
--     when PayFast confirms it (ITN), the payment is recorded in
--     "payments" automatically (method PayFast)
--   * the switch "payfast_enabled" in System Settings shows the
--     Pay-online buttons (only switch it on once PayFast is set up)
--
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- (Migrations 001-020 must already have been run.)
-- =====================================================================

alter table public.institution_settings
  add column if not exists payfast_enabled boolean not null default false;

create table public.payfast_payments (
  id              uuid primary key default gen_random_uuid(),   -- sent to PayFast as m_payment_id
  kind            text not null check (kind in ('registration_fee', 'tuition')),
  application_id  uuid references public.applications (id) on delete set null,
  student_id      uuid references public.students (id) on delete set null,
  amount          numeric(10,2) not null check (amount > 0),
  item_name       text not null,
  status          text not null default 'pending' check (status in ('pending', 'complete', 'failed', 'cancelled')),
  pf_payment_id   text,
  amount_paid     numeric(10,2),
  fee             numeric(10,2),
  payment_id      uuid references public.payments (id) on delete set null,
  error           text,
  itn             jsonb,
  created_at      timestamptz not null default now(),
  completed_at    timestamptz,
  check (application_id is not null or student_id is not null)
);
create index payfast_payments_student_idx on public.payfast_payments (student_id);
create index payfast_payments_application_idx on public.payfast_payments (application_id);
create unique index payfast_payments_pf_id on public.payfast_payments (pf_payment_id) where pf_payment_id is not null;

alter table public.payfast_payments enable row level security;
create policy "PayFast: admins read" on public.payfast_payments for select to authenticated
  using (public.is_staff_admin(auth.uid()));
create policy "PayFast: learner reads own" on public.payfast_payments for select to authenticated
  using (exists (select 1 from public.students s where s.id = payfast_payments.student_id and s.user_id = auth.uid()));
-- Rows are only written by the email / payments Edge Function (service role).

grant select on public.payfast_payments to authenticated;
grant select, insert, update on public.payfast_payments to service_role;
grant select, insert on public.payments to service_role;
grant select on public.applications, public.students, public.institution_settings to service_role;
grant execute on function public.application_amount_paid(uuid) to service_role;

notify pgrst, 'reload schema';
