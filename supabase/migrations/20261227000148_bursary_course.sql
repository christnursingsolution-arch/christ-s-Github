-- =====================================================================
-- Update 148: a bursary / sponsor says WHICH COURSE it pays for
-- (useful when a learner does two courses). Existing bursaries get the learner's / applicant's main course.
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- =====================================================================
alter table public.bursaries add column if not exists qualification_id uuid references public.qualifications (id) on delete set null;

update public.bursaries b set qualification_id = s.qualification_id
  from public.students s
 where b.student_id = s.id and b.qualification_id is null and s.qualification_id is not null;

update public.bursaries b set qualification_id = a.qualification_id
  from public.applications a
 where b.application_id = a.id and b.qualification_id is null and a.qualification_id is not null;

notify pgrst, 'reload schema';
