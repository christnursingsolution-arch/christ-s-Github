-- CNS-IMS · Migration 033: entry requirement per qualification
-- Typed by the office (e.g. "Grade 12 (Matric pass)"). Shown on the
-- qualification list, the application form and the application email.
-- Safe to run more than once.

alter table public.qualifications
  add column if not exists entry_requirement text;

notify pgrst, 'reload schema';
