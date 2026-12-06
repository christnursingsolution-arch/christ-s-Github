-- =====================================================================
-- CNS-IMS · Migration 006 · Course (tuition) fee per course
--   The registration fee (paid with the application) already exists.
--   This adds the full course fee, shown to applicants for information.
--
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- =====================================================================

alter table public.qualifications
  add column course_fee numeric(10,2) not null default 0 check (course_fee >= 0);
