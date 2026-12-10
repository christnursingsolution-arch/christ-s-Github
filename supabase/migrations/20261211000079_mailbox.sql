-- =====================================================================
-- CNS-IMS · Update 079 · Email page (mailbox) – write to anyone
-- Builds on update 078 (inbox_messages). Administrators and Management
-- can now email any address from the system, reply to any email that
-- arrived (not only applicants), add attachments and archive emails.
-- =====================================================================
alter table public.inbox_messages add column if not exists cc text;
alter table public.inbox_messages add column if not exists in_reply_to text;
alter table public.inbox_messages add column if not exists archived boolean not null default false;
-- The other person in the conversation (sender for incoming, recipient for outgoing).
alter table public.inbox_messages add column if not exists contact_email text
  generated always as (lower(trim(case when direction = 'in' then from_email else to_email end))) stored;
create index if not exists inbox_messages_contact_idx on public.inbox_messages (contact_email, created_at desc);

-- Outgoing attachments are uploaded by staff first (application-files/mail/…),
-- then attached by the email function.
drop policy if exists "Mail attachments: staff upload" on storage.objects;
create policy "Mail attachments: staff upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'application-files' and name like 'mail/%' and public.is_staff_admin(auth.uid()));

notify pgrst, 'reload schema';
