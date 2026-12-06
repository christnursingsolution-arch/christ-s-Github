-- =====================================================================
-- CNS-IMS · Migration 005 · Automatic application emails
--   * remembers which status each applicant was last emailed about,
--     so the same email is never sent twice
--   * email log visible to administrators
-- The emails themselves are sent by the Supabase Edge Function
-- "application-email" (see supabase/functions/application-email).
--
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- =====================================================================

alter table public.applications
  add column last_emailed_status public.application_status;

create table public.email_log (
  id              uuid primary key default gen_random_uuid(),
  application_id  uuid references public.applications (id) on delete cascade,
  student_id      uuid references public.students (id) on delete set null,
  email_type      text not null,
  to_email        text not null,
  subject         text not null,
  success         boolean not null,
  error           text,
  created_at      timestamptz not null default now()
);
create index email_log_application_idx on public.email_log (application_id);

alter table public.email_log enable row level security;

-- Only administrators can see the log. Rows are written by the Edge Function
-- with the service role, which bypasses row-level security.
create policy "Email log: admins read" on public.email_log
  for select to authenticated using (public.is_staff_admin(auth.uid()));
