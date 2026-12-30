-- =====================================================================
-- Update 170: ANNUAL LEAVE IS EARNED – 1 day of leave for every 16 days worked (as in the
-- staff contracts), not a fixed number of days.
--  • Days worked this year = days on the staff work register marked "worked" + days the
--    facilitator took a class register (each date counted once), up to today.
--  • PLUS days worked added by hand by Management (e.g. days worked before the system was used).
--  • Earned = whole days only (e.g. 40 days worked -> 2 days leave). Leave taken (approved) is
--    subtracted. The "every 16 days" can be changed in institution_settings.
-- Run after update 168. Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- =====================================================================
alter table public.institution_settings add column if not exists annual_leave_every_days numeric(5,1) not null default 16
  check (annual_leave_every_days > 0);

-- Days worked added by hand (Management only; the staff member can see their own).
create table if not exists public.staff_worked_days (
  id          uuid primary key default gen_random_uuid(),
  staff_id    uuid not null references public.staff_members (id) on delete cascade,
  year        int not null check (year between 2000 and 2100),
  days        numeric(5,1) not null check (days <> 0 and days between -366 and 366),
  note        text check (note is null or length(note) <= 500),
  created_by  uuid references auth.users (id) on delete set null default auth.uid(),
  created_at  timestamptz not null default now()
);
create index if not exists staff_worked_days_idx on public.staff_worked_days (staff_id, year);
alter table public.staff_worked_days enable row level security;
drop policy if exists "Worked days: own read" on public.staff_worked_days;
create policy "Worked days: own read" on public.staff_worked_days for select to authenticated using (staff_id = public.my_staff_id());
drop policy if exists "Worked days: management" on public.staff_worked_days;
create policy "Worked days: management" on public.staff_worked_days for all to authenticated
  using (public.has_role(auth.uid(), 'super_admin')) with check (public.has_role(auth.uid(), 'super_admin'));
grant select, insert, update, delete on public.staff_worked_days to authenticated;

drop function if exists public.leave_earned(uuid, int);
create or replace function public.leave_earned(_staff_id uuid, _year int)
returns table (days_worked numeric, auto_days int, manual_days numeric, every_days numeric, earned numeric)
language sql
stable
security definer
set search_path = public
as $$
  with m as (
    select id, user_id from public.staff_members
     where id = _staff_id and (id = public.my_staff_id() or public.has_role(auth.uid(), 'super_admin'))
  ), d as (
    select t.work_date as day from public.staff_timesheets t join m on m.id = t.staff_id
     where t.status = 'worked' and extract(year from t.work_date) = _year and t.work_date <= current_date
    union
    select cs.session_date from public.class_sessions cs join m on m.user_id = cs.facilitator_id
     where extract(year from cs.session_date) = _year and cs.session_date <= current_date
       and coalesce(cs.status, 'held') <> 'cancelled'
  ), s as (select coalesce((select annual_leave_every_days from public.institution_settings limit 1), 16) as every),
  a as (select count(*)::int as n from d),
  h as (select coalesce(sum(w.days), 0) as n from public.staff_worked_days w join m on m.id = w.staff_id where w.year = _year)
  select greatest(a.n + h.n, 0), a.n, h.n, s.every, floor(greatest(a.n + h.n, 0) / s.every)
    from s, a, h
   where exists (select 1 from m);
$$;
grant execute on function public.leave_earned(uuid, int) to authenticated;
notify pgrst, 'reload schema';
