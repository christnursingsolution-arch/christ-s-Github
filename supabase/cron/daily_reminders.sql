-- =====================================================================
-- CNS-IMS · Daily automatic reminders (signed documents, payments, QCTO
--            compliance alerts and birthday wishes)
--
-- Runs every day at 08:00 South African time and asks the
-- "application-email" Edge Function to send reminders to approved
-- applicants who have not yet uploaded their signed documents
-- (7, 3 and 1 day(s) before the deadline, on the day, and every
-- second day once overdue until classes start).
--
-- BEFORE RUNNING, replace the two placeholders:
--   YOUR-PROJECT-REF      the part before .supabase.co in your Project URL
--   YOUR-REMINDER-SECRET  the same text you saved as the REMINDER_SECRET secret
--
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- =====================================================================

create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.schedule(
  'cns-daily-reminders',
  '0 6 * * *',               -- 06:00 UTC = 08:00 South African time
  $$
  select net.http_post(
    url     := 'https://YOUR-PROJECT-REF.supabase.co/functions/v1/Application-email',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', 'YOUR-REMINDER-SECRET'),
    body    := '{"run":"reminders"}'::jsonb
  );
  $$
);

-- To stop the reminders later:   select cron.unschedule('cns-daily-reminders');
