-- =====================================================================
-- CNS-IMS update 093: fees per class / intake
--   Each class (group / intake) can have its own registration fee, full
--   tuition fee, monthly fee and number of months – e.g. the 2027 intake
--   pays different fees from the 2026 intake. Empty = the course's fees.
--   * New learners and payment plans in that class start with its fees.
--   * Applications for that class owe the class's registration fee.
-- Safe to run more than once.
-- =====================================================================

alter table public.learner_groups add column if not exists registration_fee numeric(10,2) check (registration_fee is null or registration_fee >= 0);
alter table public.learner_groups add column if not exists course_fee       numeric(10,2) check (course_fee is null or course_fee >= 0);
alter table public.learner_groups add column if not exists monthly_fee      numeric(10,2) check (monthly_fee is null or monthly_fee >= 0);
alter table public.learner_groups add column if not exists monthly_payments integer       check (monthly_payments is null or monthly_payments between 1 and 60);

-- Registration fee owed by an application: the class's fee if it has one, otherwise the course's.
create or replace function public.set_application_fee()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- (A fee typed by hand in the same change is kept.)
  if tg_op = 'INSERT' or ((new.qualification_id is distinct from old.qualification_id
       or new.group_id is distinct from old.group_id)
      and new.registration_fee_due is not distinct from old.registration_fee_due) then
    new.registration_fee_due := coalesce(
      (select g.registration_fee from public.learner_groups g where g.id = new.group_id),
      (select q.registration_fee from public.qualifications q where q.id = new.qualification_id), 0);
  end if;
  return new;
end;
$$;

drop trigger if exists applications_set_fee on public.applications;
create trigger applications_set_fee before insert or update of qualification_id, group_id on public.applications
  for each row execute function public.set_application_fee();

notify pgrst, 'reload schema';
