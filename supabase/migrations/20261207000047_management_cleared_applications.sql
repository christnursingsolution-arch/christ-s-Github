-- =====================================================================
-- CNS-IMS · Migration 047
-- Once Management has approved a step for an application (provisional
-- acceptance, approval or enrolment), the administrator may do the next
-- steps for that application (approve, enrol) without sending another
-- request to Management.
-- Run after 045. Safe to run more than once.
-- =====================================================================

-- True when Management (or a manager on site with the code) already
-- approved a request for this application.
create or replace function public.application_cleared(_application_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.action_requests
    where target_id = _application_id
      and kind in ('application_status', 'application_enrol')
      and status = 'approved');
$$;
revoke execute on function public.application_cleared(uuid) from public, anon;
grant execute on function public.application_cleared(uuid) to authenticated;

create or replace function public.guard_application_acceptance()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status is distinct from old.status
     and new.status in ('approved', 'provisionally_accepted', 'enrolled')
     and not public.management_ok()
     and not public.application_cleared(new.id) then
    raise exception 'Management approval is needed: ask a manager on site to type the security code, or send it to Management.';
  end if;
  return new;
end;
$$;

notify pgrst, 'reload schema';
