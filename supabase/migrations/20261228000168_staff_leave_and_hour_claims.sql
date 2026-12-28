-- =====================================================================
-- Update 168: STAFF LEAVE and MONTHLY HOURS CLAIMS.
--  • Leave: a staff member asks for annual / sick / family responsibility / study / unpaid leave
--    (with a sick note if needed). Management approves or declines. Days left per year are shown.
--  • Hours claim (part-time lecturers): hours from the registers they took + extra hours
--    (marking, moderation …). Management approves; the payslip uses the approved hours.
--  • Bell notifications both ways. Management only decides (payroll/HR stay Management only).
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- =====================================================================
alter table public.institution_settings add column if not exists annual_leave_days numeric(5,1) not null default 15;
alter table public.institution_settings add column if not exists sick_leave_days numeric(5,1) not null default 10;
alter table public.institution_settings add column if not exists family_leave_days numeric(5,1) not null default 3;

create table if not exists public.staff_leave (
  id            uuid primary key default gen_random_uuid(),
  staff_id      uuid not null references public.staff_members (id) on delete cascade,
  leave_type    text not null check (leave_type in ('annual', 'sick', 'family', 'study', 'unpaid', 'other')),
  start_date    date not null,
  end_date      date not null,
  days          numeric(5,1) not null check (days > 0 and days <= 365),
  reason        text check (reason is null or length(reason) <= 2000),
  file_path     text,
  file_name     text,
  status        text not null default 'pending' check (status in ('pending', 'approved', 'declined', 'cancelled')),
  decided_by    uuid references auth.users (id) on delete set null,
  decided_by_name text,
  decided_at    timestamptz,
  decision_note text,
  created_at    timestamptz not null default now(),
  check (end_date >= start_date)
);
create index if not exists staff_leave_staff_idx on public.staff_leave (staff_id, start_date desc);
alter table public.staff_leave enable row level security;

create table if not exists public.staff_hour_claims (
  id             uuid primary key default gen_random_uuid(),
  staff_id       uuid not null references public.staff_members (id) on delete cascade,
  month          date not null,                         -- first day of the month
  register_hours numeric(7,2) not null default 0,       -- from the registers they took
  extra          jsonb not null default '[]'::jsonb,    -- [{ "what": "Marking", "hours": 4 }]
  total_hours    numeric(7,2) not null default 0,
  note           text check (note is null or length(note) <= 2000),
  status         text not null default 'pending' check (status in ('pending', 'approved', 'declined')),
  decided_by     uuid references auth.users (id) on delete set null,
  decided_by_name text,
  decided_at     timestamptz,
  decision_note  text,
  created_at     timestamptz not null default now(),
  unique (staff_id, month)
);
alter table public.staff_hour_claims enable row level security;

-- Policies: own requests (only while waiting), Management everything.
drop policy if exists "Leave: own read" on public.staff_leave;
create policy "Leave: own read" on public.staff_leave for select to authenticated using (staff_id = public.my_staff_id());
drop policy if exists "Leave: own add" on public.staff_leave;
create policy "Leave: own add" on public.staff_leave for insert to authenticated with check (staff_id = public.my_staff_id() and status = 'pending');
drop policy if exists "Leave: own cancel" on public.staff_leave;
create policy "Leave: own cancel" on public.staff_leave for update to authenticated
  using (staff_id = public.my_staff_id() and status = 'pending') with check (staff_id = public.my_staff_id() and status in ('pending', 'cancelled'));
drop policy if exists "Leave: management" on public.staff_leave;
create policy "Leave: management" on public.staff_leave for all to authenticated
  using (public.has_role(auth.uid(), 'super_admin')) with check (public.has_role(auth.uid(), 'super_admin'));

drop policy if exists "Claims: own read" on public.staff_hour_claims;
create policy "Claims: own read" on public.staff_hour_claims for select to authenticated using (staff_id = public.my_staff_id());
drop policy if exists "Claims: own add" on public.staff_hour_claims;
create policy "Claims: own add" on public.staff_hour_claims for insert to authenticated with check (staff_id = public.my_staff_id() and status = 'pending');
drop policy if exists "Claims: own change" on public.staff_hour_claims;
create policy "Claims: own change" on public.staff_hour_claims for update to authenticated
  using (staff_id = public.my_staff_id() and status in ('pending', 'declined')) with check (staff_id = public.my_staff_id() and status = 'pending');
drop policy if exists "Claims: own delete" on public.staff_hour_claims;
create policy "Claims: own delete" on public.staff_hour_claims for delete to authenticated using (staff_id = public.my_staff_id() and status = 'pending');
drop policy if exists "Claims: management" on public.staff_hour_claims;
create policy "Claims: management" on public.staff_hour_claims for all to authenticated
  using (public.has_role(auth.uid(), 'super_admin')) with check (public.has_role(auth.uid(), 'super_admin'));
grant select, insert, update, delete on public.staff_leave, public.staff_hour_claims to authenticated;

-- Staff can't decide their own requests: decision fields only by Management.
create or replace function public.staff_request_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.has_role(auth.uid(), 'super_admin') then
    new.decided_by := null; new.decided_by_name := null; new.decided_at := null; new.decision_note := null;
  elsif tg_op = 'UPDATE' and new.status is distinct from old.status and new.status in ('approved', 'declined') then
    new.decided_by := auth.uid();
    new.decided_at := now();
    new.decided_by_name := (select coalesce(nullif(trim(p.full_name), ''), p.email) from public.profiles p where p.id = auth.uid());
  end if;
  return new;
end;
$$;
-- Claim total = register hours + extra hours.
create or replace function public.staff_claim_total()
returns trigger
language plpgsql
as $$
begin
  new.total_hours := coalesce(new.register_hours, 0)
    + coalesce((select sum(coalesce((e ->> 'hours')::numeric, 0)) from jsonb_array_elements(coalesce(new.extra, '[]'::jsonb)) e), 0);
  return new;
end;
$$;
drop trigger if exists staff_claim_total on public.staff_hour_claims;
create trigger staff_claim_total before insert or update on public.staff_hour_claims for each row execute function public.staff_claim_total();
drop trigger if exists staff_leave_guard on public.staff_leave;
create trigger staff_leave_guard before insert or update on public.staff_leave for each row execute function public.staff_request_guard();
drop trigger if exists staff_claims_guard on public.staff_hour_claims;
create trigger staff_claims_guard before insert or update on public.staff_hour_claims for each row execute function public.staff_request_guard();

-- Hours from the registers a lecturer took in a month (class end − start).
create or replace function public.register_hours_for(_staff_id uuid, _month date)
returns numeric
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(round(sum(extract(epoch from (cs.end_time - cs.start_time)) / 3600.0)::numeric, 2), 0)
    from public.staff_members m
    join public.class_sessions cs on cs.facilitator_id = m.user_id
   where m.id = _staff_id
     and (m.id = public.my_staff_id() or public.has_role(auth.uid(), 'super_admin'))
     and cs.session_date >= date_trunc('month', _month)::date
     and cs.session_date < (date_trunc('month', _month) + interval '1 month')::date
     and coalesce(cs.status, 'held') <> 'cancelled'
     and cs.end_time > cs.start_time;
$$;
grant execute on function public.register_hours_for(uuid, date) to authenticated;

-- Leave used per type in a year (approved), for "days left".
create or replace function public.leave_taken(_staff_id uuid, _year int)
returns table (leave_type text, days numeric)
language sql
stable
security definer
set search_path = public
as $$
  select l.leave_type, sum(l.days)
    from public.staff_leave l
   where l.staff_id = _staff_id and l.status = 'approved'
     and extract(year from l.start_date) = _year
     and (l.staff_id = public.my_staff_id() or public.has_role(auth.uid(), 'super_admin'))
   group by l.leave_type;
$$;
grant execute on function public.leave_taken(uuid, int) to authenticated;

-- Bell: new request -> Management; decision -> the staff member.
create or replace function public.staff_request_notices()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  j jsonb := to_jsonb(new);
  o jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else '{}'::jsonb end;
  who text;
  uid uuid;
  what text;
  detail text;
  st text := j ->> 'status';
begin
  select trim(m.first_names || ' ' || m.surname), m.user_id into who, uid from public.staff_members m where m.id = (j ->> 'staff_id')::uuid;
  if tg_table_name = 'staff_leave' then
    what := 'Leave request';
    detail := initcap(j ->> 'leave_type') || ' leave · ' || to_char((j ->> 'start_date')::date, 'DD Mon') || ' – ' || to_char((j ->> 'end_date')::date, 'DD Mon YYYY') || ' · ' || (j ->> 'days') || ' day(s)';
  else
    what := 'Hours claim';
    detail := to_char((j ->> 'month')::date, 'FMMonth YYYY') || ' · ' || (j ->> 'total_hours') || ' hours';
  end if;
  if tg_op = 'INSERT' or (st = 'pending' and (o ->> 'status') is distinct from 'pending') then
    perform public.notify_roles(array['super_admin']::public.app_role[], 'staff_request', what || ': ' || coalesce(who, 'staff member'), detail, '/staff-requests', (j ->> 'id')::uuid);
  elsif st in ('approved', 'declined') and (o ->> 'status') is distinct from st then
    perform public.close_notifications((j ->> 'id')::uuid);
    perform public.notify_user(uid, 'staff_request', what || ' ' || st || ': ' || detail, coalesce(j ->> 'decision_note', ''),
      '/my-portal?tab=' || case when tg_table_name = 'staff_leave' then 'leave' else 'claims' end, (j ->> 'id')::uuid);
  elsif st = 'cancelled' then
    perform public.close_notifications((j ->> 'id')::uuid);
  end if;
  return null;
end;
$$;
drop trigger if exists staff_leave_notices on public.staff_leave;
create trigger staff_leave_notices after insert or update of status on public.staff_leave for each row execute function public.staff_request_notices();
drop trigger if exists staff_claims_notices on public.staff_hour_claims;
create trigger staff_claims_notices after insert or update of status on public.staff_hour_claims for each row execute function public.staff_request_notices();

notify pgrst, 'reload schema';
