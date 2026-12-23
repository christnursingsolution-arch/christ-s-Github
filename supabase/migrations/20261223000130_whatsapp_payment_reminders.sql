-- Update 130: switch for payment reminders on WhatsApp (off until Management switches it on
-- in Communication -> WhatsApp, and the template cns_payment_reminder is approved in Meta).
alter table public.institution_settings
  add column if not exists whatsapp_payment_reminders boolean not null default false;
notify pgrst, 'reload schema';
