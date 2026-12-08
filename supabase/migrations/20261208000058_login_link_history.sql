-- =====================================================================
-- CNS-IMS · Migration 058 – history of login links per learner
-- Every login email (login link, new login, forgot password, approval)
-- records who sent it, and is linked to the learner's file, so the file
-- shows how many times and when the link was sent.
-- Run after 057. Safe to run more than once.
-- =====================================================================

alter table public.email_log add column if not exists sent_by uuid references auth.users (id) on delete set null;
create index if not exists email_log_student_idx on public.email_log (student_id, created_at desc);

-- Link earlier login emails to the learner's file by email address.
update public.email_log e
   set student_id = s.id
  from public.students s
 where e.student_id is null and e.email_type like 'login-%'
   and lower(trim(s.email)) = lower(trim(e.to_email));

notify pgrst, 'reload schema';
