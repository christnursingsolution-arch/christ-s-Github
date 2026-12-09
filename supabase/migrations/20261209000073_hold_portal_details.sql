-- =====================================================================
-- CNS-IMS · Update 073 · Hold back the student portal link and login details
-- While "hold_portal_details" is on (the default), the "enrolled" email does
-- not include the student portal link or the photo / login request. It says
-- the portal details will follow closer to the start of classes. Send them
-- later from Student Management → "Email portal login link".
-- =====================================================================
alter table public.institution_settings
  add column if not exists hold_portal_details boolean not null default true;

notify pgrst, 'reload schema';
