-- =====================================================================
-- CNS-IMS · Migration 012 · Automatic tuition payment reminders
--   Monthly-plan learners are emailed when a month is NOT yet fully
--   paid (as captured in the system):
--     * 2 days before the payment window opens (the 23rd)
--     * the day it opens (the 25th)
--     * the last day to pay (the 7th of the next month)
--   Sent by the daily reminder job ("Application-email" function).
--   This migration adds an on/off switch and lets that job read the
--   payment schedule.
--
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- =====================================================================

alter table public.institution_settings
  add column if not exists payment_reminders_enabled boolean not null default true;

-- Same schedule as migration 009; the daily reminder job (service role)
-- may now read it too.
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
  if not (coalesce(auth.role(), '') = 'service_role'
          or public.is_staff_admin(auth.uid())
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

grant execute on function public.student_fee_schedule(uuid) to service_role;
