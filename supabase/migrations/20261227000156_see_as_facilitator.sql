-- =====================================================================
-- Update 156: Management "View portal → Facilitator Portal" now shows EXACTLY what that
-- facilitator sees – their learners, classes, registers, marks – and nothing from Management.
-- While Management previews, the website sends the facilitator's id with each request
-- ("preview-as=" in the x-client-info header); the database then checks rights as if it were that facilitator.
-- Safe: it only works for a Management login, only for someone who has the Facilitator role,
-- and it can only make rights SMALLER (a facilitator sees less than Management).
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- =====================================================================

create or replace function public.preview_as()
returns uuid
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  h text;
  t uuid;
begin
  h := nullif(current_setting('request.headers', true), '');
  if h is null or auth.uid() is null then return null; end if;
  begin
    -- Sent inside the "x-client-info" header (always allowed by Supabase), e.g. "supabase-js-web/2 preview-as=<id>".
    t := coalesce(nullif(h::json ->> 'x-preview-as', ''),
                  substring(h::json ->> 'x-client-info' from 'preview-as=([0-9a-fA-F-]{36})'))::uuid;
  exception when others then
    return null;
  end;
  if t is null or t = auth.uid() then return null; end if;
  -- Saving straight into a table (add / change / delete): Management's own rights, so every
  -- change the facilitator could make also works here (it is saved under Management's name).
  -- Reading, and the functions (rpc) the portal calls, are checked as the facilitator.
  if upper(coalesce(current_setting('request.method', true), 'GET')) not in ('GET', 'HEAD')
     and coalesce(current_setting('request.path', true), '') not like '%/rpc/%' then
    return null;
  end if;
  if not exists (select 1 from public.user_roles where user_id = auth.uid() and role = 'super_admin') then return null; end if;
  if not exists (select 1 from public.user_roles where user_id = t and role = 'facilitator') then return null; end if;
  return t;
end;
$$;
grant execute on function public.preview_as() to authenticated;

-- Who the rights are checked for: the previewed facilitator instead of Management.
create or replace function public.rights_uid(_user_id uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select case when _user_id is not null and _user_id = auth.uid() then coalesce(public.preview_as(), _user_id) else _user_id end;
$$;
grant execute on function public.rights_uid(uuid) to authenticated;

create or replace function public.has_role(_user_id uuid, _role public.app_role)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.user_roles where user_id = public.rights_uid(_user_id) and role = _role);
$$;

create or replace function public.is_staff_admin(_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.user_roles where user_id = public.rights_uid(_user_id) and role in ('super_admin', 'admin'));
$$;

create or replace function public.teaches_group(_user_id uuid, _group_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.learner_groups g where g.id = _group_id and g.facilitator_id = public.rights_uid(_user_id))
      or exists (select 1 from public.group_modules gm where gm.group_id = _group_id and gm.facilitator_id = public.rights_uid(_user_id));
$$;

create or replace function public.facilitates_student(_user_id uuid, _student_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.students s
    where s.id = _student_id
      and (s.facilitator_id = public.rights_uid(_user_id)
           or (s.group_id is not null and public.teaches_group(_user_id, s.group_id)))
  ) or exists (
    select 1 from public.student_courses c
    where c.student_id = _student_id and c.status = 'active'
      and c.group_id is not null and public.teaches_group(_user_id, c.group_id)
  );
$$;

create or replace function public.attendance_may_view(_group_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null and (
    public.is_staff_admin(auth.uid())
    or public.has_role(auth.uid(), 'staff')
    or (public.has_role(auth.uid(), 'facilitator') and public.teaches_group(auth.uid(), _group_id))
  );
$$;

notify pgrst, 'reload schema';
