-- =====================================================================
-- Update 150: the academy pays ONE course, the learner pays the OTHER.
--  * The learner's payment plan says which course it is for (student_fee_plans.qualification_id).
--  * "Academy bursary" on the learner = the academy pays course 1 (the main course).
--    If the learner's payment plan is for their course 2, that plan still counts: outstanding,
--    late fees and the monthly payment reminders work as usual for course 2.
--  * Payments marked "Course 2" count on a plan that is for course 2.
-- Run ONCE in Supabase after updates 144-149: SQL Editor -> New query -> paste -> Run
-- =====================================================================
alter table public.student_fee_plans add column if not exists qualification_id uuid references public.qualifications (id) on delete set null;
alter table public.students add column if not exists academy_funded boolean not null default false;
alter table public.payments add column if not exists student_course_id uuid references public.student_courses (id) on delete set null;

-- The learner's second course that their payment plan is for (null = the plan is for the main course).
create or replace function public.fee_plan_course(_student_id uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select c.id
    from public.student_fee_plans fp
    join public.students s on s.id = fp.student_id
    join public.student_courses c on c.student_id = fp.student_id and c.qualification_id = fp.qualification_id and c.status = 'active'
   where fp.student_id = _student_id
     and fp.qualification_id is not null
     and fp.qualification_id is distinct from s.qualification_id
   limit 1;
$$;
revoke all on function public.fee_plan_course(uuid) from public;
grant execute on function public.fee_plan_course(uuid) to authenticated, service_role;

-- Academy bursary covers everything: marked, and the payment plan is NOT for the learner's other (paid) course.
create or replace function public.fully_academy_funded(_student_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select s.academy_funded from public.students s where s.id = _student_id), false)
     and public.fee_plan_course(_student_id) is null;
$$;
revoke all on function public.fully_academy_funded(uuid) from public;
grant execute on function public.fully_academy_funded(uuid) to authenticated, service_role;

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
  pc          uuid := public.fee_plan_course(_student_id);
  funded      boolean := public.fully_academy_funded(_student_id);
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

    select exists (select 1 from public.payments x where x.student_id = _student_id and x.category = 'tuition' and (x.student_course_id is null or x.student_course_id = pc) and x.for_month = a_month[k]),
           exists (select 1 from public.payments x where x.student_id = _student_id and x.category = 'tuition' and (x.student_course_id is null or x.student_course_id = pc) and x.for_month = a_month[k] and x.payment_date > a_due[k]),
           coalesce((select sum(x.amount) from public.payments x where x.student_id = _student_id and x.category = 'tuition' and (x.student_course_id is null or x.student_course_id = pc) and x.for_month = a_month[k] and x.payment_date <= a_due[k]), 0)
      into has_tagged, late_tagged, on_time;

    if exists (select 1 from public.payments lp where lp.student_id = _student_id and lp.category = 'tuition' and (lp.student_course_id is null or lp.student_course_id = pc)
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
      where x.student_id = _student_id and x.category = 'tuition' and (x.student_course_id is null or x.student_course_id = pc) and x.payment_date <= a_due[k];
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
             where x.student_id = _student_id and x.category = 'tuition' and (x.student_course_id is null or x.student_course_id = pc)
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

create or replace function public.student_payment_allocation(_student_id uuid)
returns table (
  payment_id     uuid,
  payment_date   date,
  payment_amount numeric,
  reference      text,
  instalment     integer,      -- null = more than all the school fees (credit)
  month_start    date,
  allocated      numeric,
  month_total    numeric,      -- fee + late fee of that month
  month_penalty  numeric,
  month_left     numeric       -- still owing on that month after this payment
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  pc          uuid := public.fee_plan_course(_student_id);
  p          public.student_fee_plans;
  n          integer := 0;
  k          integer;
  i          integer;
  a_month    date[] := '{}';
  a_total    numeric[] := '{}';
  a_pen      numeric[] := '{}';
  a_paid     numeric[] := '{}';
  pool_id    uuid[] := '{}';
  pool_amt   numeric[] := '{}';
  pay        record;
  r          record;
  take       numeric;
  left_amt   numeric;
begin
  if not (coalesce(auth.role(), '') = 'service_role'
          or public.is_staff_admin(auth.uid())
          or exists (select 1 from public.students s where s.id = _student_id and s.user_id = auth.uid())) then
    raise exception 'Not allowed';
  end if;
  select * into p from public.student_fee_plans where student_id = _student_id;
  if p.id is null then return; end if;

  for r in select d.instalment, d.total_due, d.penalty from public.student_fee_schedule_detail(_student_id) d order by d.instalment loop
    n := n + 1;
    a_month[n] := date_trunc('month', (p.first_month + make_interval(months => r.instalment - 1)))::date;
    a_total[n] := r.total_due;
    a_pen[n]   := r.penalty;
    a_paid[n]  := 0;
  end loop;

  -- 1. Payments for a chosen month go there first.
  for pay in select x.id, x.amount, x.payment_date, x.for_month, x.reference from public.payments x
             where x.student_id = _student_id and x.category = 'tuition' and (x.student_course_id is null or x.student_course_id = pc)
             order by x.payment_date, x.created_at loop
    left_amt := pay.amount;
    if pay.for_month is not null then
      i := array_position(a_month, date_trunc('month', pay.for_month)::date);
      if i is not null then
        take := least(left_amt, a_total[i] - a_paid[i]);
        if take > 0 then
          a_paid[i] := a_paid[i] + take;
          left_amt := left_amt - take;
          payment_id := pay.id; payment_date := pay.payment_date; payment_amount := pay.amount; reference := pay.reference;
          instalment := i; month_start := a_month[i]; allocated := take; month_total := a_total[i]; month_penalty := a_pen[i];
          month_left := a_total[i] - a_paid[i];
          return next;
        end if;
      end if;
    end if;
    if left_amt > 0 then
      pool_id := pool_id || pay.id;
      pool_amt := pool_amt || left_amt;
    end if;
  end loop;

  -- 2. The rest goes to the oldest unpaid month, then the next, …
  for pay in select t.pid, t.a, x.payment_date, x.amount, x.reference
             from unnest(pool_id, pool_amt) with ordinality as t(pid, a, o)
             join public.payments x on x.id = t.pid
             order by x.payment_date, t.o loop
    left_amt := pay.a;
    for k in 1..n loop
      exit when left_amt <= 0;
      take := least(left_amt, a_total[k] - a_paid[k]);
      if take > 0 then
        a_paid[k] := a_paid[k] + take;
        left_amt := left_amt - take;
        payment_id := pay.pid; payment_date := pay.payment_date; payment_amount := pay.amount; reference := pay.reference;
        instalment := k; month_start := a_month[k]; allocated := take; month_total := a_total[k]; month_penalty := a_pen[k];
        month_left := a_total[k] - a_paid[k];
        return next;
      end if;
    end loop;
    if left_amt > 0 then
      payment_id := pay.pid; payment_date := pay.payment_date; payment_amount := pay.amount; reference := pay.reference;
      instalment := null; month_start := null; allocated := left_amt; month_total := null; month_penalty := null; month_left := null;
      return next;
    end if;
  end loop;
end;
$$;
revoke all on function public.student_payment_allocation(uuid) from public;
grant execute on function public.student_payment_allocation(uuid) to authenticated, service_role;

create or replace function public.expected_fees_month(_month date)
returns table (
  student_id          uuid,
  expected            numeric,   -- school fees of that month (without late fees)
  late_fees           numeric,   -- late fees on that month
  paid                numeric,   -- paid towards that month
  balance             numeric,   -- still to pay for that month
  earlier_outstanding numeric    -- still owing from months before it
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  r record;
  m_start date := date_trunc('month', _month)::date;
  m_end   date := (date_trunc('month', _month) + interval '1 month - 1 day')::date;
begin
  if not public.has_role(auth.uid(), 'super_admin') then
    raise exception 'Only Management can see the academy totals';
  end if;
  -- Learners whose class only starts after this month are not counted (no school fees yet).
  for r in select fp.student_id as sid
             from public.student_fee_plans fp
             join public.students st on st.id = fp.student_id
             left join public.learner_groups g on g.id = st.group_id
            where fp.first_month <= m_end
              and not public.fully_academy_funded(st.id) loop   -- academy bursary: not money we expect
    select r.sid,
           coalesce(sum(s.amount)  filter (where s.window_opens between m_start and m_end), 0),
           coalesce(sum(s.penalty) filter (where s.window_opens between m_start and m_end), 0),
           coalesce(sum(s.paid)    filter (where s.window_opens between m_start and m_end), 0),
           coalesce(sum(s.balance) filter (where s.window_opens between m_start and m_end), 0),
           coalesce(sum(s.balance) filter (where s.window_opens < m_start and s.status = 'overdue'), 0)
      into student_id, expected, late_fees, paid, balance, earlier_outstanding
    from public.student_fee_schedule(r.sid) s;
    if expected > 0 or earlier_outstanding > 0 then
      return next;
    end if;
  end loop;
end;
$$;
revoke all on function public.expected_fees_month(date) from public;
grant execute on function public.expected_fees_month(date) to authenticated;

notify pgrst, 'reload schema';
