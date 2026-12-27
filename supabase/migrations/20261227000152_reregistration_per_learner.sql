-- =====================================================================
-- Update 152: re-registration on each learner's profile (Management and Admin only).
-- Each learner can have their own re-registration deadline. Run after update 151.
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- =====================================================================
alter table public.students add column if not exists reregistered_year integer;
alter table public.students add column if not exists reregistered_at timestamptz;
alter table public.students add column if not exists reregistered_by uuid references auth.users (id) on delete set null;
alter table public.students add column if not exists reregistration_late boolean not null default false;
alter table public.students add column if not exists reregistration_affidavit boolean not null default false;
alter table public.students add column if not exists reregistration_note text;
alter table public.students add column if not exists reregistration_deadline date;

notify pgrst, 'reload schema';
