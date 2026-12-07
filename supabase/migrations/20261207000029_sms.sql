-- =====================================================================
-- CNS-IMS · Migration 029 · SMS: send your own SMS + switches for the
-- automatic SMS
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- SMS goes through Brevo (the same account as the emails). It only sends
-- once the SMS_SENDER secret is set and the Brevo account has SMS credits.
-- =====================================================================

-- Switches for the automatic SMS, and a line added to the end of your own SMS.
alter table public.institution_settings
  add column if not exists sms_application_updates boolean not null default true,
  add column if not exists sms_document_reminders  boolean not null default true,
  add column if not exists sms_payment_reminders   boolean not null default true,
  add column if not exists sms_signature           text;

-- One row each time someone sends an SMS from Communication -> SMS.
create table if not exists public.sms_batches (
  id              uuid primary key default gen_random_uuid(),
  message         text not null check (char_length(message) between 1 and 640),
  audience        text not null,
  recipient_count int  not null default 0,
  sent_count      int  not null default 0,
  failed_count    int  not null default 0,
  created_by      uuid references auth.users (id) on delete set null,
  created_at      timestamptz not null default now()
);

-- Who each SMS went to, and whether it worked.
create table if not exists public.sms_recipients (
  id             uuid primary key default gen_random_uuid(),
  batch_id       uuid not null references public.sms_batches (id) on delete cascade,
  student_id     uuid references public.students (id) on delete set null,
  application_id uuid references public.applications (id) on delete set null,
  staff_id       uuid references public.staff_members (id) on delete set null,
  name           text not null,
  phone          text,
  success        boolean not null default false,
  error          text,
  created_at     timestamptz not null default now()
);
create index if not exists sms_recipients_batch_idx on public.sms_recipients (batch_id);
create index if not exists sms_batches_created_idx on public.sms_batches (created_at desc);

-- Only administrators can see them. Rows are written by the Edge Function.
alter table public.sms_batches enable row level security;
alter table public.sms_recipients enable row level security;
drop policy if exists "SMS batches: admins read" on public.sms_batches;
create policy "SMS batches: admins read" on public.sms_batches
  for select to authenticated using (public.is_staff_admin(auth.uid()));
drop policy if exists "SMS recipients: admins read" on public.sms_recipients;
create policy "SMS recipients: admins read" on public.sms_recipients
  for select to authenticated using (public.is_staff_admin(auth.uid()));
grant select on public.sms_batches, public.sms_recipients to authenticated;

notify pgrst, 'reload schema';
