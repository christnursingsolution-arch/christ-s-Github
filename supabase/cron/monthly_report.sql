-- =====================================================================
-- CNS-IMS · Monthly report emailed to Management
--
-- Runs on the 1st of every month at 07:00 South African time and asks
-- the "Application-email" Edge Function to email last month's summary
-- (learners, applications, attendance, pass rate, practical hours,
-- money received, uniform sales, arrears and low stock) to everyone
-- with Management access.
--
-- BEFORE RUNNING, replace ONE placeholder:
--   YOUR-REMINDER-SECRET  the same text you saved as the REMINDER_SECRET
--                         secret (Edge Functions -> Secrets). Do not share it.
--
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- =====================================================================

create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.schedule(
  'cns-monthly-report',
  '0 5 1 * *',               -- 05:00 UTC on the 1st = 07:00 South African time
  $$
  select net.http_post(
    url     := 'https://qduwdxigyrelcvgsygfu.supabase.co/functions/v1/Application-email',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', 'YOUR-REMINDER-SECRET'),
    body    := '{"run":"monthly-report"}'::jsonb
  );
  $$
);

-- To stop the monthly email later:   select cron.unschedule('cns-monthly-report');
