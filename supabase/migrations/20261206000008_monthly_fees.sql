-- =====================================================================
-- CNS-IMS · Migration 008 · Monthly fee option per course
--   course_fee (migration 006) = the full tuition fee.
--   This adds the monthly fee and how many months it is paid over.
--
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- (Run 006 first.)
-- =====================================================================

alter table public.qualifications
  add column if not exists monthly_fee numeric(10,2) not null default 0 check (monthly_fee >= 0),
  add column if not exists monthly_payments integer check (monthly_payments is null or monthly_payments between 1 and 60);
