-- =====================================================================
-- CNS-IMS · Migration 017 · Employer details on payslips
--   * company registration number (prefilled from your QCTO letter)
--   * UIF reference number and PAYE reference number
-- Shown on every payslip (printed and emailed).
--
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- =====================================================================

alter table public.institution_settings
  add column if not exists company_registration_number text,
  add column if not exists uif_reference_number text,
  add column if not exists paye_reference_number text;

update public.institution_settings
set company_registration_number = '2019/069752/07'
where coalesce(company_registration_number, '') = '';

notify pgrst, 'reload schema';
