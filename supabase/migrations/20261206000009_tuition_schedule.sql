-- =====================================================================
-- CNS-IMS · Migration 009 · Tuition payment plans, schedule & late penalty
--   * each learner gets a payment plan: full tuition OR monthly
--   * monthly payments open on the 25th and must be paid by the 7th of
--     the following month (days and penalty % are settings)
--   * if a month is not paid in full by the 7th, a late penalty of 33%
--     of that month's fee is added automatically
--   * payments recorded as "Tuition" are applied to the oldest month first
--
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- =====================================================================

alter table public.institution_settings
  add column if not exists payment_window_start_day integer not null default 25 check (payment_window_start_day between 1 and 28),
  add column if not exists payment_due_day integer not null default 7 check (payment_due_day between 1 and 28),
  add column if not exists late_penalty_percent numeric(5,2) not null default 33 check (late_penalty_percent between 0 and 100);

create type public.fee_plan as enum ('full', 'monthly');

create table public.student_fee_plans (
  id              uuid primary key default gen_random_uuid(),
  student_id      uuid not null unique references public.students (id) on delete cascade,
  plan            public.fee_plan not null,
  total_amount    numeric(10,2) not null default 0 check (total_amount >= 0),   -- full plan
  monthly_amount  numeric(10,2) not null default 0 check (monthly_amount >= 0), -- monthly plan
  months          integer check (months is null or months between 1 and 60),
  first_month     date not null check (extract(day from first_month) = 1),      -- month of the first payment window
  notes           text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  check (plan = 'full' or (monthly_amount > 0 and months is not null))
);

create trigger student_fee_plans_updated_at before update on public.student_fee_plans
  for each row execute function public.set_updated_at();

alter table public.student_fee_plans enable row level security;
create policy "Fee plans: admins manage" on public.student_fee_plans
  for all to authenticated
  using (public.is_staff_admin(auth.uid())) with check (public.is_staff_admin(auth.uid()));
create policy "Fee plans: learner reads own" on public.student_fee_plans
  for select to authenticated
  using (exists (select 1 from public.students s where s.id = student_id and s.user_id = auth.uid()));

-- ---------------------------------------------------------------------
-- The schedule for one learner, worked out fresh every time it is read,
-- so penalties appear automatically the day after the due date.
-- ---------------------------------------------------------------------
create or replace function public.student_fee_schedule(_student_id uuid)
returns table (
  instalment   integer,
  window_opens date,
  due_date     date,
  amount       numeric,
  penalty      numeric,
  total_due    numeric,
  paid         numeric,
  balance      numeric,
  status       text
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  p           public.student_fee_plans;
  st          public.institution_settings;
  n           integer;
  k           integer;
  m           date;
  cum_before  numeric := 0;
  paid_by_due numeric;
  remaining   numeric;
begin
  if not (public.is_staff_admin(auth.uid())
          or exists (select 1 from public.students s where s.id = _student_id and s.user_id = auth.uid())) then
    raise exception 'Not allowed';
  end if;

  select * into p from public.student_fee_plans where student_id = _student_id;
  if p.id is null then return; end if;
  select * into st from public.institution_settings limit 1;

  select coalesce(sum(pay.amount), 0) into remaining
  from public.payments pay where pay.student_id = _student_id and pay.category = 'tuition';

  n := case when p.plan = 'monthly' then p.months else 1 end;

  for k in 1..n loop
    m := (p.first_month + make_interval(months => k - 1))::date;
    instalment   := k;
    window_opens := m + (coalesce(st.payment_window_start_day, 25) - 1);
    due_date     := (m + interval '1 month')::date + (coalesce(st.payment_due_day, 7) - 1);
    amount       := case when p.plan = 'monthly' then p.monthly_amount else p.total_amount end;
    penalty      := 0;

    -- Late penalty (monthly plan only): not enough paid by the due date to
    -- cover this month and everything before it.
    if p.plan = 'monthly' and due_date < current_date then
      select coalesce(sum(pay.amount), 0) into paid_by_due
      from public.payments pay
      where pay.student_id = _student_id and pay.category = 'tuition' and pay.payment_date <= due_date;
      if paid_by_due < cum_before + amount then
        penalty := round(amount * coalesce(st.late_penalty_percent, 33) / 100, 2);
      end if;
    end if;

    total_due  := amount + penalty;
    cum_before := cum_before + total_due;
    paid       := least(total_due, remaining);
    remaining  := remaining - paid;
    balance    := total_due - paid;
    status := case
      when balance <= 0 then 'paid'
      when due_date < current_date then 'overdue'
      when window_opens <= current_date then 'open'
      else 'upcoming' end;
    return next;
  end loop;
end;
$$;

revoke all on function public.student_fee_schedule(uuid) from public;
grant execute on function public.student_fee_schedule(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Summary of every learner with a payment plan (administrators only).
-- ---------------------------------------------------------------------
create or replace function public.fee_accounts()
returns table (
  student_id        uuid,
  plan              public.fee_plan,
  total_charged     numeric,
  total_paid        numeric,
  overdue_balance   numeric,
  penalties         numeric,
  outstanding       numeric,
  months_overdue    integer,
  next_due_date     date,
  next_due_amount   numeric
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  r record;
begin
  if not public.is_staff_admin(auth.uid()) then
    raise exception 'Not allowed';
  end if;
  for r in select fp.student_id as sid, fp.plan as pl from public.student_fee_plans fp loop
    select r.sid, r.pl,
           coalesce(sum(s.total_due), 0),
           coalesce(sum(s.paid), 0),
           coalesce(sum(s.balance) filter (where s.status = 'overdue'), 0),
           coalesce(sum(s.penalty), 0),
           coalesce(sum(s.balance), 0),
           count(*) filter (where s.status = 'overdue')::integer,
           min(s.due_date) filter (where s.status in ('open', 'upcoming')),
           (array_agg(s.balance order by s.due_date) filter (where s.status in ('open', 'upcoming')))[1]
      into student_id, plan, total_charged, total_paid, overdue_balance, penalties, outstanding,
           months_overdue, next_due_date, next_due_amount
    from public.student_fee_schedule(r.sid) s;
    return next;
  end loop;
end;
$$;

revoke all on function public.fee_accounts() from public;
grant execute on function public.fee_accounts() to authenticated;
