-- =====================================================================
-- Update 147: a learner marked "Academy bursary" (funded by the academy) owes nothing:
-- every month of their fee schedule shows as covered, with no late penalty, so they are not
-- outstanding, overdue or in arrears anywhere (learner file, Finance, invoices, reminders).
-- Run ONCE in Supabase after updates 144, 145 and 146: SQL Editor -> New query -> paste -> Run
-- =====================================================================
-- Safe even if update 146 was not run yet: the course column it uses.
alter table public.students add column if not exists academy_funded boolean not null default false;
alter table public.payments add column if not exists student_course_id uuid references public.student_courses (id) on delete set null;

create or replace function public.student_fee_schedule_detail(_student_id uuid)
returns table (
  instalment   integer,
  window_opens date,
  due_date     date,
  amount       numeric,
  penalty      numeric,
  total_due    numeric,
  paid         numeric,
  balance      numeric,
  status       text,
  paid_on      date,
  late         boolean
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  funded      boolean := coalesce((select s.academy_funded from public.students s where s.id = _student_id), false);
  p           public.student_fee_plans;
  st          public.institution_settings;
  n           integer;
  k           integer;
  i           integer;
  m           date;
  cum_before  numeric := 0;
  paid_by_due numeric;
  on_time     numeric;
  late_tagged boolean;
  has_tagged  boolean;
  a_month     date[] := '{}';
  a_open      date[] := '{}';
  a_due       date[] := '{}';
  a_amt       numeric[] := '{}';
  a_pen       numeric[] := '{}';
  a_total     numeric[] := '{}';
  a_paid      numeric[] := '{}';
  a_on        date[] := '{}';
  pool_amt    numeric[] := '{}';
  pool_date   date[] := '{}';
  pay         record;
  take        numeric;
  left_amt    numeric;
  half        numeric;   -- part of the month's fee that must be paid by the due day to avoid the late fee
begin
  if not (coalesce(auth.role(), '') = 'service_role'
          or public.is_staff_admin(auth.uid())
          or current_setting('cns.card_check', true) = 'on'          -- only set inside card_details()
          or exists (select 1 from public.students s where s.id = _student_id and s.user_id = auth.uid())) then
    raise exception 'Not allowed';
  end if;

  select * into p from public.student_fee_plans where student_id = _student_id;
  if p.id is null then return; end if;
  select * into st from public.institution_settings limit 1;

  n := case when p.plan = 'monthly' then p.months else 1 end;

  -- 1. Each month: fee, due date and penalty.
  for k in 1..n loop
    m := (p.first_month + make_interval(months => k - 1))::date;
    a_month[k] := date_trunc('month', m)::date;
    a_open[k]  := m + (coalesce(st.payment_window_start_day, 25) - 1);
    a_due[k]   := (m + interval '1 month')::date + (coalesce(st.payment_due_day, 7) - 1);
    a_amt[k]   := case when p.plan = 'monthly' then p.monthly_amount else p.total_amount end;
    a_pen[k]   := 0;
    half       := round(a_amt[k] * coalesce(st.late_fee_free_percent, 50) / 100, 2);

    select exists (select 1 from public.payments x where x.student_id = _student_id and x.category = 'tuition' and x.student_course_id is null and x.for_month = a_month[k]),
           exists (select 1 from public.payments x where x.student_id = _student_id and x.category = 'tuition' and x.student_course_id is null and x.for_month = a_month[k] and x.payment_date > a_due[k]),
           coalesce((select sum(x.amount) from public.payments x where x.student_id = _student_id and x.category = 'tuition' and x.student_course_id is null and x.for_month = a_month[k] and x.payment_date <= a_due[k]), 0)
      into has_tagged, late_tagged, on_time;

    if exists (select 1 from public.payments lp where lp.student_id = _student_id and lp.category = 'tuition' and lp.student_course_id is null
               and lp.late_for_month = a_month[k]) then
      -- Marked "late" by hand (update 090).
      a_pen[k] := round(a_amt[k] * coalesce(st.late_penalty_percent, 33) / 100, 2);
    elsif p.plan = 'monthly' and has_tagged then
      -- Payments captured for this month: their date decides on time / late.
      -- At least half paid by the due day: no late fee (the rest is still owed as a normal payment).
      if on_time < half and (late_tagged or a_due[k] < current_date) then
        a_pen[k] := round(a_amt[k] * coalesce(st.late_penalty_percent, 33) / 100, 2);
      end if;
    elsif p.plan = 'monthly' and a_due[k] < current_date and (p.no_penalty_before is null or a_due[k] > p.no_penalty_before) then
      -- No month chosen: not enough paid by the due date for this month and everything before it.
      select coalesce(sum(x.amount), 0) into paid_by_due
      from public.payments x
      where x.student_id = _student_id and x.category = 'tuition' and x.student_course_id is null and x.payment_date <= a_due[k];
      if paid_by_due < cum_before + half then
        a_pen[k] := round(a_amt[k] * coalesce(st.late_penalty_percent, 33) / 100, 2);
      end if;
    end if;

    a_total[k] := a_amt[k] + a_pen[k];
    a_paid[k]  := 0;
    a_on[k]    := null;
    cum_before := cum_before + a_total[k];
  end loop;

  -- 2. Payments with a month go to that month first; the rest (and any extra) go to the oldest unpaid month.
  for pay in select x.amount, x.payment_date, x.for_month from public.payments x
             where x.student_id = _student_id and x.category = 'tuition' and x.student_course_id is null
             order by x.payment_date, x.created_at loop
    left_amt := pay.amount;
    if pay.for_month is not null then
      i := array_position(a_month, date_trunc('month', pay.for_month)::date);
      if i is not null then
        take := least(left_amt, a_total[i] - a_paid[i]);
        if take > 0 then
          a_paid[i] := a_paid[i] + take;
          a_on[i]   := greatest(a_on[i], pay.payment_date);
          left_amt  := left_amt - take;
        end if;
      end if;
    end if;
    if left_amt > 0 then
      pool_amt  := pool_amt || left_amt;
      pool_date := pool_date || pay.payment_date;
    end if;
  end loop;

  for pay in select t.a, t.d from unnest(pool_amt, pool_date) as t(a, d) order by t.d loop
    left_amt := pay.a;
    for k in 1..n loop
      exit when left_amt <= 0;
      take := least(left_amt, a_total[k] - a_paid[k]);
      if take > 0 then
        a_paid[k] := a_paid[k] + take;
        a_on[k]   := greatest(a_on[k], pay.d);
        left_amt  := left_amt - take;
      end if;
    end loop;
  end loop;

  -- 3. The rows.
  for k in 1..n loop
    instalment   := k;
    window_opens := a_open[k];
    due_date     := a_due[k];
    amount       := a_amt[k];
    penalty      := a_pen[k];
    total_due    := a_total[k];
    paid         := a_paid[k];
    balance      := a_total[k] - a_paid[k];
    paid_on      := a_on[k];
    late         := a_pen[k] > 0;
    if funded then
      -- Academy bursary: the academy covers every month – nothing owed, no penalty.
      penalty := 0; total_due := a_amt[k]; paid := a_amt[k]; balance := 0; late := false;
    end if;
    status := case
      when balance <= 0 then 'paid'
      when due_date < current_date then 'overdue'
      when window_opens <= current_date then 'open'
      else 'upcoming' end;
    return next;
  end loop;
end;
$$;
revoke all on function public.student_fee_schedule_detail(uuid) from public;
grant execute on function public.student_fee_schedule_detail(uuid) to authenticated, service_role;

notify pgrst, 'reload schema';
