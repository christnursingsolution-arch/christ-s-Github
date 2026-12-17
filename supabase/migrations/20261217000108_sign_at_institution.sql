-- =====================================================================
-- CNS-IMS update 108: code of conduct & terms – read now, sign at the academy
--   New learners no longer download, sign and upload the Student code of
--   conduct and the Terms and conditions. They only READ them on their
--   application status page; they sign them at the institution on the
--   signature pad (Forms & signatures). No reminders are sent for them.
--   Other documents can be set the same way under System Settings →
--   Documents for new students ("Read only – signed at the academy").
-- Safe to run more than once.
-- =====================================================================

alter table public.onboarding_documents add column if not exists sign_at_institution boolean not null default false;

update public.onboarding_documents
set requires_signature = false,
    sign_at_institution = true,
    description = 'Read it before you come. You will sign it at the academy.'
where (title ilike '%code of conduct%' or title ilike '%terms%condition%')
  and not sign_at_institution;

notify pgrst, 'reload schema';
