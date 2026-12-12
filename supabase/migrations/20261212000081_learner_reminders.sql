-- =====================================================================
-- 081 · Uniform and stationery reminders to learners
--   * the stationery & document list (one item per line), editable in
--     System Settings → Institution
--   * switches for the reminder SMS and WhatsApp (off until those are active;
--     the email always goes)
-- Safe to run more than once.
-- =====================================================================

alter table public.institution_settings
  add column if not exists stationery_list text,
  add column if not exists sms_learner_reminders boolean not null default false,
  add column if not exists whatsapp_learner_reminders boolean not null default false;

update public.institution_settings
set stationery_list = E'2 x A4 Files\n2 x A4 Exercise Books\nBlack Pens\n1 x Red Pen\n6 x Different Coloured Highlighters\nRuler\nGlue\nScissors\nA4 Plastic Sleeves\nA4 Dividers\n1 x Small Notebook for Practical Work\n*Updated CV\n*Copy of ID'
where stationery_list is null;
