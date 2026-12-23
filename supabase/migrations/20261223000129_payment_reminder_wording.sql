-- =====================================================================
-- CNS-IMS · Migration 129 · Payment reminders: our own wording
--   The wording of the automatic payment reminders (the day the payment
--   window opens, and the last day to pay) can be changed by the office.
--   Empty = the standard wording.
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- =====================================================================
alter table public.institution_settings
  add column if not exists payment_reminder_wording jsonb not null default '{}'::jsonb;

notify pgrst, 'reload schema';
