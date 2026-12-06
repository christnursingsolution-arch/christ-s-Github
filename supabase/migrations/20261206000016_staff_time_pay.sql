-- =====================================================================
-- CNS-IMS · Migration 016 · Staff work register, pay and payslips
--   * daily staff register: worked / absent / leave / sick, time in and
--     out, break, hours (calculated) and what was covered that day
--   * pay settings per staff member: hourly rate or monthly salary,
--     tax number, bank details, UIF
--   * payslips with earnings and deductions, numbered PS<year>-0001,
--     marked as paid and emailed to the staff member
--   * pay settings and payslips: Super Administrators only;
--     staff with a login can read their own paid payslips
--
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- (Migrations 001-015 must already have been run.)
-- =====================================================================

-- ---------------------------------------------------------------------
-- Daily staff register
-- ---------------------------------------------------------------------
create table public.staff_timesheets (
  id             uuid primary key default gen_random_uuid(),
  staff_id       uuid not null references public.staff_members (id) on delete cascade,
  work_date      date not null,
  status         text not null default 'worked' check (status in ('worked', 'absent', 'leave', 'sick')),
  start_time     time,
  end_time       time,
  break_minutes  integer not null default 0 check (break_minutes between 0 and 600),
  hours          numeric(5, 2) not null default 0,
  work_done      text,
  recorded_by    uuid references auth.users (id) on delete set null default auth.uid(),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (staff_id, work_date)
);
create index staff_timesheets_date_idx on public.staff_timesheets (work_date);
create trigger staff_timesheets_updated_at before update on public.staff_timesheets
  for each row execute function public.set_updated_at();

create or replace function public.calculate_staff_hours()
returns trigger
language plpgsql
as $$
begin
  if new.status <> 'worked' then
    new.hours := 0;
  elsif new.start_time is null or new.end_time is null then
    raise exception 'Enter the time in and time out for days worked.';
  elsif new.end_time <= new.start_time then
    raise exception 'Time out must be after time in.';
  else
    new.hours := round(greatest(0, extract(epoch from (new.end_time - new.start_time)) / 3600.0 - new.break_minutes / 60.0)::numeric, 2);
  end if;
  return new;
end;
$$;

create trigger staff_timesheets_hours before insert or update on public.staff_timesheets
  for each row execute function public.calculate_staff_hours();

-- ---------------------------------------------------------------------
-- Pay settings (one row per staff member)
-- ---------------------------------------------------------------------
create table public.staff_pay (
  staff_id         uuid primary key references public.staff_members (id) on delete cascade,
  pay_type         text not null default 'hourly' check (pay_type in ('hourly', 'monthly')),
  hourly_rate      numeric(10, 2) check (hourly_rate >= 0),
  monthly_salary   numeric(12, 2) check (monthly_salary >= 0),
  tax_number       text,
  bank_name        text,
  account_holder   text,
  account_number   text,
  branch_code      text,
  deduct_uif       boolean not null default true,
  updated_at       timestamptz not null default now()
);
create trigger staff_pay_updated_at before update on public.staff_pay
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------
-- Payslips
-- ---------------------------------------------------------------------
create table public.payslip_number_counters (
  year        integer primary key,
  last_value  integer not null
);
alter table public.payslip_number_counters enable row level security;

create table public.payslips (
  id                uuid primary key default gen_random_uuid(),
  payslip_number    text not null unique,
  staff_id          uuid references public.staff_members (id) on delete set null,
  staff_snapshot    jsonb not null,        -- name, ID, job title, tax number, bank details at the time
  period_start      date not null,
  period_end        date not null,
  pay_type          text not null check (pay_type in ('hourly', 'monthly')),
  hours             numeric(7, 2) not null default 0,
  rate              numeric(12, 2) not null default 0,
  lines             jsonb not null default '[]',   -- [{kind: 'earning'|'deduction', description, amount}]
  gross_pay         numeric(12, 2) not null,
  total_deductions  numeric(12, 2) not null default 0,
  net_pay           numeric(12, 2) not null,
  payment_date      date,
  paid              boolean not null default false,
  emailed_at        timestamptz,
  emailed_to        text,
  notes             text,
  created_by        uuid references auth.users (id) on delete set null default auth.uid(),
  created_at        timestamptz not null default now(),
  check (period_end >= period_start),
  check (net_pay = gross_pay - total_deductions)
);
create index payslips_staff_idx on public.payslips (staff_id, period_start);

create or replace function public.assign_payslip_number()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  _year integer := extract(year from new.period_end)::integer;
  _next integer;
begin
  insert into public.payslip_number_counters (year, last_value)
  values (_year, 1)
  on conflict (year) do update set last_value = public.payslip_number_counters.last_value + 1
  returning last_value into _next;
  new.payslip_number := 'PS' || _year || '-' || lpad(_next::text, 4, '0');
  return new;
end;
$$;

create trigger payslips_assign_number before insert on public.payslips
  for each row execute function public.assign_payslip_number();

-- A paid payslip can't be changed (only its email details), so the record stays true.
create or replace function public.protect_payslip()
returns trigger
language plpgsql
as $$
begin
  if old.paid and (new.lines <> old.lines or new.gross_pay <> old.gross_pay or new.net_pay <> old.net_pay
                   or new.total_deductions <> old.total_deductions or new.hours <> old.hours or new.rate <> old.rate
                   or new.period_start <> old.period_start or new.period_end <> old.period_end or not new.paid) then
    raise exception 'This payslip has been paid and can no longer be changed.';
  end if;
  return new;
end;
$$;

create trigger payslips_protect before update on public.payslips
  for each row execute function public.protect_payslip();

-- ---------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------
alter table public.staff_timesheets enable row level security;
alter table public.staff_pay enable row level security;
alter table public.payslips enable row level security;

create policy "Staff register: admins manage" on public.staff_timesheets for all to authenticated
  using (public.is_staff_admin(auth.uid())) with check (public.is_staff_admin(auth.uid()));
create policy "Staff register: read own" on public.staff_timesheets for select to authenticated
  using (exists (select 1 from public.staff_members s where s.id = staff_id and s.user_id = auth.uid()));

create policy "Staff pay: super admins manage" on public.staff_pay for all to authenticated
  using (public.has_role(auth.uid(), 'super_admin')) with check (public.has_role(auth.uid(), 'super_admin'));

create policy "Payslips: super admins manage" on public.payslips for all to authenticated
  using (public.has_role(auth.uid(), 'super_admin')) with check (public.has_role(auth.uid(), 'super_admin'));
create policy "Payslips: staff read own paid" on public.payslips for select to authenticated
  using (paid and exists (select 1 from public.staff_members s where s.id = staff_id and s.user_id = auth.uid()));

grant select, insert, update, delete on public.staff_timesheets, public.staff_pay, public.payslips to authenticated;

notify pgrst, 'reload schema';
