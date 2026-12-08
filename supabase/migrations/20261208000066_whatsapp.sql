-- =====================================================================
-- CNS-IMS · Migration 066 · Automatic WhatsApp messages for applicants
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- Applicants get the same messages on WhatsApp as by email (application
-- received, under review, provisionally accepted, approved, not successful,
-- enrolled, and the signed-documents reminders).
-- Nothing is sent until the secrets WHATSAPP_TOKEN and WHATSAPP_PHONE_ID are
-- added in Supabase (Edge Functions -> Secrets) AND a switch below is on.
-- Every WhatsApp sent is written to email_log as "whatsapp:<type>".
-- =====================================================================
alter table public.institution_settings
  add column if not exists whatsapp_application_updates boolean not null default false,
  add column if not exists whatsapp_document_reminders  boolean not null default false;
