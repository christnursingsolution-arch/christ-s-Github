-- =====================================================================
-- Update 149: a payment plan for the learner's SECOND course (Tuition fees → Change plan → "For which course?").
-- Course 2 is: monthly payments, full tuition fee, or funded by the academy (student_courses.academy_funded, update 145).
-- Run ONCE in Supabase after update 145: SQL Editor -> New query -> paste -> Run
-- =====================================================================
alter table public.student_courses add column if not exists academy_funded boolean not null default false;
alter table public.student_courses add column if not exists funding_note text;
alter table public.student_courses add column if not exists fee_plan text check (fee_plan in ('full', 'monthly'));
alter table public.student_courses add column if not exists total_amount numeric(12, 2);
alter table public.student_courses add column if not exists monthly_amount numeric(12, 2);
alter table public.student_courses add column if not exists months integer check (months is null or months between 1 and 60);
alter table public.student_courses add column if not exists first_month date;

notify pgrst, 'reload schema';
