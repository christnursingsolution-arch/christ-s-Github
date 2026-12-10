-- =====================================================================
-- CNS-IMS · Update 075 · See exactly which email was sent
--   * email_copies: the exact email (subject + content) of every email the
--     system sends, so staff can open it from "Emails sent" / the application.
--   * institution_settings.email_copy_to: optional – also send a copy (BCC)
--     of every email to this address, e.g. the admin mailbox.
-- =====================================================================
create table if not exists public.email_copies (
  id          uuid primary key default gen_random_uuid(),
  to_email    text not null,
  subject     text not null,
  html        text not null,
  message_id  text,
  created_at  timestamptz not null default now()
);
create index if not exists email_copies_lookup_idx on public.email_copies (lower(to_email), created_at desc);

alter table public.email_copies enable row level security;
drop policy if exists "Email copies: admins read" on public.email_copies;
create policy "Email copies: admins read" on public.email_copies for select to authenticated
  using (public.is_staff_admin(auth.uid()));
grant select on public.email_copies to authenticated;

alter table public.institution_settings add column if not exists email_copy_to text;

notify pgrst, 'reload schema';
