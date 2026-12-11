-- =====================================================================
-- CNS-IMS · Update 080 · The academy's own mailboxes in the system
-- e.g. admin@, info@ and payments@christnursingsolution.co.za.
--  * Settings: list the addresses (comma separated).
--  * Emails that arrive for one of them (forwarded to the system's inbox
--    address) are marked with that mailbox.
--  * On the Email page you choose which mailbox you send from; answers
--    go back to that mailbox (and, via its forwarder, into the system).
-- =====================================================================
alter table public.institution_settings add column if not exists mailboxes text;
alter table public.inbox_messages add column if not exists mailbox text;
create index if not exists inbox_messages_mailbox_idx on public.inbox_messages (mailbox, created_at desc);

notify pgrst, 'reload schema';
