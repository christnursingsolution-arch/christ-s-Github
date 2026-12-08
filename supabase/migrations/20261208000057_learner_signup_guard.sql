-- =====================================================================
-- CNS-IMS · Migration 057 – only enrolled learners can create a learner login
-- Someone who creates an account "as a learner" must use the email address
-- on an ENROLLED (Active) learner file that has no login yet. Anyone else is
-- refused, so a forwarded link or the sign-in page cannot be used to make a
-- learner account. Every new account (learner or staff) still waits for
-- Management's approval before it can see anything.
-- Run after 056. Safe to run more than once.
-- =====================================================================

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  _first boolean := not exists (select 1 from public.user_roles where role = 'super_admin');
  _as text := case when new.raw_user_meta_data ->> 'requested_as' in ('staff', 'learner') then new.raw_user_meta_data ->> 'requested_as' end;
begin
  if _as = 'learner' and not _first and not exists (
       select 1 from public.students s
       where lower(trim(s.email)) = lower(trim(new.email)) and s.status = 'active' and s.user_id is null) then
    raise exception 'CNS_NOT_ENROLLED: Only enrolled learners can create a learner account. Use the email address the academy has on your learner file, or contact the office.';
  end if;

  insert into public.profiles (id, full_name, email, phone, requested_as, access_status)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'full_name', ''), new.email,
          nullif(trim(coalesce(new.raw_user_meta_data ->> 'phone', '')), ''),
          _as,
          case when _first then 'approved' else 'pending' end)
  on conflict (id) do nothing;

  if _first then
    insert into public.user_roles (user_id, role) values (new.id, 'super_admin');
  end if;
  return new;
end;
$$;
