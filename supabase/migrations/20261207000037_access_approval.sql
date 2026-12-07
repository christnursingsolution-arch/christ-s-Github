-- =====================================================================
-- CNS-IMS migration 037: Management approves new registrations.
--
--  * Everyone who creates an account on the sign-in page waits until
--    Management approves (with the management security code) or rejects it.
--  * On approval Management picks the role and links the person to their
--    staff file (or learner file). A staff file is created when there is none.
--  * The email function then sends the person their details and login link.
-- Needs migration 036 (management security code). Safe to run more than once.
-- =====================================================================

alter table public.profiles add column if not exists access_status text not null default 'pending';
alter table public.profiles add column if not exists requested_as text;
alter table public.profiles add column if not exists access_decided_by uuid references auth.users (id) on delete set null;
alter table public.profiles add column if not exists access_decided_at timestamptz;
alter table public.profiles add column if not exists access_note text;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'profiles_access_status_check') then
    alter table public.profiles add constraint profiles_access_status_check
      check (access_status in ('pending', 'approved', 'rejected'));
  end if;
end $$;

-- Everyone who already has a role was approved before this update.
update public.profiles p set access_status = 'approved'
where access_status = 'pending' and exists (select 1 from public.user_roles r where r.user_id = p.id);

-- New accounts: keep what they told us on the sign-up form.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  _first boolean := not exists (select 1 from public.user_roles where role = 'super_admin');
begin
  insert into public.profiles (id, full_name, email, phone, requested_as, access_status)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'full_name', ''), new.email,
          nullif(trim(coalesce(new.raw_user_meta_data ->> 'phone', '')), ''),
          case when new.raw_user_meta_data ->> 'requested_as' in ('staff', 'learner') then new.raw_user_meta_data ->> 'requested_as' end,
          case when _first then 'approved' else 'pending' end)
  on conflict (id) do nothing;

  if _first then
    insert into public.user_roles (user_id, role) values (new.id, 'super_admin');
  end if;
  return new;
end;
$$;

-- People may not change their own approval.
create or replace function public.guard_profile_access()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(current_setting('cns.approved_action', true), '') = 'on' or auth.uid() is null then
    return new;
  end if;
  if new.access_status is distinct from old.access_status
     or new.access_decided_by is distinct from old.access_decided_by
     or new.access_decided_at is distinct from old.access_decided_at then
    raise exception 'Registrations are approved by Management on Settings → Users & roles.';
  end if;
  return new;
end;
$$;
drop trigger if exists profiles_guard_access on public.profiles;
create trigger profiles_guard_access before update on public.profiles
  for each row execute function public.guard_profile_access();

-- ---------------------------------------------------------------------
-- Approve or reject a registration (Management + security code).
-- _link_id: the staff file (staff roles) or learner file (student role)
-- to link the login to. Without one, a staff file is created for staff roles.
-- Returns { status: 'done' | 'wrong_key' | 'locked' | 'no_key_set' | 'key_required', staff_id }.
-- ---------------------------------------------------------------------
create or replace function public.decide_user_access(
  _user_id uuid, _decision text, _role public.app_role default null, _link_id uuid default null,
  _note text default null, _key text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  p public.profiles;
  _check text;
  _staff uuid;
  _first text;
  _rest text;
begin
  if not public.has_role(auth.uid(), 'super_admin') then
    raise exception 'Only Management can approve registrations';
  end if;
  if _decision not in ('approve', 'reject') then raise exception 'Unknown decision'; end if;
  select * into p from public.profiles where id = _user_id for update;
  if not found then raise exception 'Account not found'; end if;
  if _decision = 'approve' and _role is null then raise exception 'Choose the role to give'; end if;
  if _decision = 'reject' and coalesce(trim(_note), '') = '' then raise exception 'Please say why the registration is rejected'; end if;

  if coalesce(_key, '') = '' then return jsonb_build_object('status', 'key_required'); end if;
  _check := public.check_management_key(_key);
  if _check = 'not_set' then return jsonb_build_object('status', 'no_key_set'); end if;
  if _check = 'locked' then return jsonb_build_object('status', 'locked'); end if;
  if _check = 'wrong' then return jsonb_build_object('status', 'wrong_key'); end if;

  perform set_config('cns.approved_action', 'on', true);

  if _decision = 'reject' then
    update public.profiles set access_status = 'rejected', access_decided_by = auth.uid(), access_decided_at = now(),
      access_note = trim(_note) where id = p.id;
    perform set_config('cns.approved_action', '', true);
    return jsonb_build_object('status', 'done');
  end if;

  insert into public.user_roles (user_id, role) values (p.id, _role) on conflict (user_id, role) do nothing;

  if _role = 'student' then
    if _link_id is not null then
      if exists (select 1 from public.students where id = _link_id and user_id is not null and user_id <> p.id) then
        raise exception 'That learner file is already linked to another login';
      end if;
      update public.students set user_id = p.id where id = _link_id;
    end if;
  else
    select id into _staff from public.staff_members where user_id = p.id;
    if _staff is null and _link_id is not null then
      if exists (select 1 from public.staff_members where id = _link_id and user_id is not null and user_id <> p.id) then
        raise exception 'That staff file is already linked to another login';
      end if;
      update public.staff_members set user_id = p.id, email = coalesce(email, p.email), phone = coalesce(phone, p.phone)
      where id = _link_id returning id into _staff;
    end if;
    if _staff is null then
      _first := split_part(trim(coalesce(nullif(p.full_name, ''), split_part(p.email, '@', 1))), ' ', 1);
      _rest := trim(substr(trim(coalesce(nullif(p.full_name, ''), '')), length(_first) + 1));
      insert into public.staff_members (user_id, first_names, surname, email, phone, staff_roles)
      values (p.id, _first, coalesce(nullif(_rest, ''), '-'), p.email, p.phone,
              case _role when 'facilitator' then array['facilitator'] when 'admin' then array['administration']
                         when 'super_admin' then array['management'] else array[]::text[] end)
      returning id into _staff;
    end if;
  end if;

  update public.profiles set access_status = 'approved', access_decided_by = auth.uid(), access_decided_at = now(),
    access_note = nullif(trim(coalesce(_note, '')), '') where id = p.id;
  perform set_config('cns.approved_action', '', true);
  return jsonb_build_object('status', 'done', 'staff_id', _staff);
end;
$$;
revoke execute on function public.decide_user_access(uuid, text, public.app_role, uuid, text, text) from public, anon;
grant execute on function public.decide_user_access(uuid, text, public.app_role, uuid, text, text) to authenticated;

-- Management checks the security code before the email function creates a
-- login for a staff member (returns 'ok', 'wrong', 'locked', 'not_set').
create or replace function public.verify_management_code(_key text)
returns text
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.has_role(auth.uid(), 'super_admin') then
    raise exception 'Only Management can do this';
  end if;
  return public.check_management_key(_key);
end;
$$;
revoke execute on function public.verify_management_code(text) from public, anon;
grant execute on function public.verify_management_code(text) to authenticated;

notify pgrst, 'reload schema';
