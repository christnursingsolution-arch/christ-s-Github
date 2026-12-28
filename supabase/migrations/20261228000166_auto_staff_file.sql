-- =====================================================================
-- Update 166: lecturers (and admins) can do lesson plans without Management linking a staff file.
-- When they open Lesson plans, their login is linked to their staff file automatically:
--  • a staff file with the same email (not yet linked) is linked to their login, or
--  • a new staff file is made from their name and email.
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- =====================================================================
create or replace function public.ensure_my_staff_file()
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := public.rights_uid(auth.uid());
  sid uuid;
  p record;
  first_part text;
  last_part text;
begin
  if me is null then raise exception 'Not signed in'; end if;
  if not (public.has_role(auth.uid(), 'facilitator') or public.has_role(auth.uid(), 'admin') or public.has_role(auth.uid(), 'super_admin')) then
    raise exception 'Only staff have a staff file';
  end if;
  select id into sid from public.staff_members where user_id = me limit 1;
  if sid is not null then return sid; end if;

  select id, full_name, email, phone into p from public.profiles where id = me;
  -- A staff file Management already made with the same email.
  if p.email is not null then
    select id into sid from public.staff_members
     where user_id is null and lower(trim(email)) = lower(trim(p.email))
     order by created_at limit 1;
    if sid is not null then
      update public.staff_members set user_id = me where id = sid and user_id is null;
      return sid;
    end if;
  end if;

  first_part := nullif(trim(regexp_replace(coalesce(p.full_name, ''), '\s+\S+$', '')), '');
  last_part := nullif(trim(substring(coalesce(p.full_name, '') from '(\S+)\s*$')), '');
  insert into public.staff_members (user_id, first_names, surname, email, phone, staff_roles)
  values (me, coalesce(first_part, last_part, split_part(coalesce(p.email, 'Staff'), '@', 1)), coalesce(case when first_part is not null then last_part end, '-'),
          p.email, p.phone, case when public.has_role(me, 'facilitator') then array['facilitator'] else array['administration'] end)
  returning id into sid;
  return sid;
end;
$$;
revoke all on function public.ensure_my_staff_file() from public, anon;
grant execute on function public.ensure_my_staff_file() to authenticated;

notify pgrst, 'reload schema';
