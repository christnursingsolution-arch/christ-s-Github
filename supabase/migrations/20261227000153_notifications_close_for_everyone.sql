-- =====================================================================
-- Update 153: a notification that Management or Admin has ANSWERED goes away for everyone.
-- When someone approves / rejects a request, decides an application, checks an absence proof,
-- a council licence or a registration, every copy of that notification is marked
-- "Attended to by <name>" – it leaves everyone else's bell and shows in the bell's History.
-- Run after updates 151 and 152. Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- =====================================================================
alter table public.notifications add column if not exists handled_at timestamptz;
alter table public.notifications add column if not exists handled_by uuid references auth.users (id) on delete set null;
alter table public.notifications add column if not exists handled_by_name text;

create or replace function public.handler_name()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select coalesce(nullif(trim(p.full_name), ''), p.email) from public.profiles p where p.id = auth.uid()), 'the system');
$$;
revoke all on function public.handler_name() from public, anon, authenticated;

-- A request was handled: everyone's notifications about it are closed, with who did it.
create or replace function public.close_notifications(_ref uuid)
returns void
language sql
security definer
set search_path = public
as $$
  update public.notifications
     set read_at = coalesce(read_at, now()), handled_at = now(), handled_by = auth.uid(), handled_by_name = public.handler_name()
   where ref_id = _ref and handled_at is null
     and category not in ('notice', 'message', 'class', 'decision');
$$;
revoke all on function public.close_notifications(uuid) from public, anon, authenticated;

-- The same, for older notifications that only have the page link.
create or replace function public.close_notifications_link(_link text)
returns void
language sql
security definer
set search_path = public
as $$
  update public.notifications
     set read_at = coalesce(read_at, now()), handled_at = now(), handled_by = auth.uid(), handled_by_name = public.handler_name()
   where link = _link and handled_at is null
     and category not in ('notice', 'message', 'class', 'decision');
$$;
revoke all on function public.close_notifications_link(text) from public, anon, authenticated;

-- Applications: once someone changes the status (under review, approved, rejected, enrolled …).
create or replace function public.application_close_notices()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status is distinct from old.status and old.status = 'submitted' then
    begin
      perform public.close_notifications(new.id);
      perform public.close_notifications_link('/admissions/' || new.id::text);
    exception when others then null;
    end;
  end if;
  return null;
end;
$$;
drop trigger if exists application_close_notices on public.applications;
create trigger application_close_notices after update of status on public.applications
  for each row execute function public.application_close_notices();

-- Council licences: once someone approves or declines it.
create or replace function public.licence_close_notices()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status is distinct from old.status and old.status = 'pending' then
    begin perform public.close_notifications(new.id); exception when others then null; end;
  end if;
  return null;
end;
$$;
do $$
begin
  if to_regclass('public.council_licences') is not null then
    execute 'drop trigger if exists licence_close_notices on public.council_licences';
    execute 'create trigger licence_close_notices after update of status on public.council_licences for each row execute function public.licence_close_notices()';
  end if;
end $$;

notify pgrst, 'reload schema';
