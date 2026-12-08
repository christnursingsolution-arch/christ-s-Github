-- =====================================================================
-- CNS-IMS · Migration 061
-- New registrations: remember which portal the person signed up on
-- (Student / Admin / Facilitator / Management) and show it to Management
-- in the notification bell and on Settings → Users & roles.
-- Every new account still waits for Management to approve it.
-- Safe to run more than once.
-- =====================================================================

alter table public.profiles add column if not exists requested_portal text;
alter table public.profiles drop constraint if exists profiles_requested_portal_check;
alter table public.profiles add constraint profiles_requested_portal_check
  check (requested_portal is null or requested_portal in ('students', 'admin', 'facilitator', 'management'));

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  _first boolean := not exists (select 1 from public.user_roles where role = 'super_admin');
  _as text := case when new.raw_user_meta_data ->> 'requested_as' in ('staff', 'learner') then new.raw_user_meta_data ->> 'requested_as' end;
  _portal text := case when new.raw_user_meta_data ->> 'requested_portal' in ('students', 'admin', 'facilitator', 'management')
                       then new.raw_user_meta_data ->> 'requested_portal' end;
begin
  if _as = 'learner' and not _first and not exists (
       select 1 from public.students s
       where lower(trim(s.email)) = lower(trim(new.email)) and s.status = 'active' and s.user_id is null) then
    raise exception 'CNS_NOT_ENROLLED: Only enrolled learners can create a learner account. Use the email address the academy has on your learner file, or contact the office.';
  end if;

  insert into public.profiles (id, full_name, email, phone, requested_as, requested_portal, access_status)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'full_name', ''), new.email,
          nullif(trim(coalesce(new.raw_user_meta_data ->> 'phone', '')), ''),
          _as, _portal,
          case when _first then 'approved' else 'pending' end)
  on conflict (id) do nothing;

  if _first then
    insert into public.user_roles (user_id, role) values (new.id, 'super_admin');
  end if;
  return new;
end;
$$;

-- The bell: "New registration waiting: Name" – "Signed up on the Facilitator Portal · email".
create or replace function public.notify_access_requests()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  _portal text := case new.requested_portal
                    when 'students' then 'the Student Portal' when 'admin' then 'the Admin Portal'
                    when 'facilitator' then 'the Facilitator Portal' when 'management' then 'the Management Portal' end;
begin
  begin
    if new.access_status = 'pending' and (tg_op = 'INSERT' or old.access_status is distinct from 'pending') then
      perform public.notify_roles(array['super_admin']::public.app_role[], 'registration',
        'New registration waiting: ' || coalesce(nullif(trim(new.full_name), ''), new.email, 'someone'),
        concat_ws(' · ',
          case new.requested_as when 'learner' then 'Joining as a learner' when 'staff' then 'Joining as staff' end,
          'signed up on ' || _portal,
          new.email),
        '/settings', new.id);
    elsif tg_op = 'UPDATE' and old.access_status = 'pending' and new.access_status <> 'pending' then
      perform public.close_notifications(new.id);
    end if;
  exception when others then
    null; -- a notification must never stop the real work
  end;
  return null;
end;
$$;

notify pgrst, 'reload schema';
