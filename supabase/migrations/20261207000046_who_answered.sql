-- =====================================================================
-- CNS-IMS · Migration 046 – who answered it
-- So Management and administrators never answer the same thing twice:
--   * Website enquiries remember who answered them and when.
--   * Applications remember who first answered them (reviewed_by is kept).
--   * The bell notice for a new application or enquiry closes for
--     everyone as soon as one person deals with it.
-- Run after 045. Safe to run more than once.
-- =====================================================================

alter table public.website_enquiries add column if not exists handled_by uuid references auth.users (id) on delete set null;
alter table public.website_enquiries add column if not exists handled_at timestamptz;

create or replace function public.website_enquiry_handled()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is not null
     and (new.status is distinct from old.status or new.notes is distinct from old.notes) then
    new.handled_by := auth.uid();
    new.handled_at := now();
  end if;
  return new;
end;
$$;
drop trigger if exists website_enquiries_handled on public.website_enquiries;
create trigger website_enquiries_handled before update on public.website_enquiries
  for each row execute function public.website_enquiry_handled();

-- New enquiry: tell Management (the Website page is theirs).
create or replace function public.notify_new_enquiry()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  begin
    perform public.notify_roles(array['super_admin']::public.app_role[], 'application',
      'New website enquiry: ' || new.name,
      concat_ws(' · ', new.course, new.phone, left(new.message, 120)), '/website', new.id);
  exception when others then null;
  end;
  return null;
end;
$$;
drop trigger if exists website_enquiries_notify on public.website_enquiries;
create trigger website_enquiries_notify after insert on public.website_enquiries
  for each row execute function public.notify_new_enquiry();

-- Answered: close the notice for everyone.
create or replace function public.close_enquiry_notice()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if old.status = 'new' and new.status <> 'new' then
    perform public.close_notifications(new.id);
  end if;
  return null;
exception when others then
  return null;
end;
$$;
drop trigger if exists website_enquiries_close_notice on public.website_enquiries;
create trigger website_enquiries_close_notice after update of status on public.website_enquiries
  for each row execute function public.close_enquiry_notice();

-- Applications: the "new application" notice is linked to the application …
create or replace function public.notify_new_application()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  begin
    perform public.notify_roles(array['admin', 'super_admin']::public.app_role[], 'application',
      'New application: ' || concat_ws(' ', new.first_names, new.surname),
      coalesce(new.reference_number, '') || coalesce(' · ' || (select q.title from public.qualifications q where q.id = new.qualification_id), ''),
      '/admissions/' || new.id, new.id);
  exception when others then null;
  end;
  return null;
end;
$$;

-- … and closes for everyone once someone answers it.
create or replace function public.close_application_notice()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if old.status = 'submitted' and new.status <> 'submitted' then
    perform public.close_notifications(new.id);
  end if;
  return null;
exception when others then
  return null;
end;
$$;
drop trigger if exists applications_close_notice on public.applications;
create trigger applications_close_notice after update of status on public.applications
  for each row execute function public.close_application_notice();

-- Who first answered an application (the first status change by a person).
alter table public.applications add column if not exists first_answered_by uuid references auth.users (id) on delete set null;
alter table public.applications add column if not exists first_answered_at timestamptz;

create or replace function public.application_first_answer()
returns trigger
language plpgsql
as $$
begin
  if new.first_answered_by is null and new.status is distinct from old.status and old.status = 'submitted' then
    new.first_answered_by := coalesce(new.reviewed_by, auth.uid());
    new.first_answered_at := now();
  end if;
  return new;
end;
$$;
drop trigger if exists applications_first_answer on public.applications;
create trigger applications_first_answer before update of status on public.applications
  for each row execute function public.application_first_answer();

-- Applications already answered before this update.
update public.applications set first_answered_by = reviewed_by, first_answered_at = reviewed_at
where first_answered_by is null and status <> 'submitted' and reviewed_by is not null;

notify pgrst, 'reload schema';
