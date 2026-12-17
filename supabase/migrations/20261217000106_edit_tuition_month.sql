-- =====================================================================
-- CNS-IMS update 106: edit a month on the tuition schedule.
--   Management can change one month of a learner's tuition schedule:
--     * the fee for that month only (0 = nothing to pay that month), and
--     * remove (waive) the late penalty for that month.
--   Needs a reason and the management security code. Every change is kept
--   in tuition_month_change_log. The schedule, Finance, invoices, cards and
--   reminders all follow it (they all use student_fee_schedule_detail).
-- Safe to run more than once. Run after 20261214000091.
-- =====================================================================

create table if not exists public.tuition_month_changes (
  student_id    uuid not null references public.students (id) on delete cascade,
  month         date not null,
  fee           numeric(12, 2) check (fee is null or fee >= 0),
  waive_penalty boolean not null default false,
  reason        text,
  changed_by    uuid references auth.users (id) on delete set null default auth.uid(),
  changed_at    timestamptz not null default now(),
  primary key (student_id, month)
);
alter table public.tuition_month_changes enable row level security;
drop policy if exists "Tuition month changes: admins read" on public.tuition_month_changes;
create policy "Tuition month changes: admins read" on public.tuition_month_changes for select to authenticated
  using (public.is_staff_admin(auth.uid()));
grant select on public.tuition_month_changes to authenticated;

create table if not exists public.tuition_month_change_log (
  id          uuid primary key default gen_random_uuid(),
  student_id  uuid not null references public.students (id) on delete cascade,
  month       date not null,
  before      jsonb,
  after       jsonb,
  reason      text not null,
  changed_by  uuid references auth.users (id) on delete set null default auth.uid(),
  changed_at  timestamptz not null default now()
);
alter table public.tuition_month_change_log enable row level security;
drop policy if exists "Tuition month change log: admins read" on public.tuition_month_change_log;
create policy "Tuition month change log: admins read" on public.tuition_month_change_log for select to authenticated
  using (public.is_staff_admin(auth.uid()));
grant select on public.tuition_month_change_log to authenticated;

-- _fee: the fee for this month (null = the plan's normal fee). _waive: no late penalty for this month.
-- Returns { status: 'done' | 'key_required' | 'wrong_key' | 'locked' | 'no_key_set' }.
create or replace function public.set_tuition_month(
  _student_id uuid, _month date, _fee numeric, _waive boolean, _reason text, _key text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  m date := date_trunc('month', _month)::date;
  old_row public.tuition_month_changes;
  new_row public.tuition_month_changes;
  _check text;
begin
  if not public.has_role(auth.uid(), 'super_admin') then
    raise exception 'Only Management can change a month on the tuition schedule';
  end if;
  if m is null then raise exception 'Choose the month'; end if;
  if coalesce(trim(_reason), '') = '' then raise exception 'Please give a reason'; end if;
  if _fee is not null and _fee < 0 then raise exception 'The fee cannot be negative'; end if;
  if not exists (select 1 from public.student_fee_plans where student_id = _student_id) then
    raise exception 'Set up the learner''s payment plan first';
  end if;
  if coalesce(_key, '') = '' then return jsonb_build_object('status', 'key_required'); end if;
  _check := public.check_management_key(_key);
  if _check = 'not_set' then return jsonb_build_object('status', 'no_key_set'); end if;
  if _check = 'locked' then return jsonb_build_object('status', 'locked'); end if;
  if _check = 'wrong' then return jsonb_build_object('status', 'wrong_key'); end if;

  select * into old_row from public.tuition_month_changes where student_id = _student_id and month = m;
  if _fee is null and not coalesce(_waive, false) then
    delete from public.tuition_month_changes where student_id = _student_id and month = m;
  else
    insert into public.tuition_month_changes (student_id, month, fee, waive_penalty, reason, changed_by, changed_at)
    values (_student_id, m, round(_fee, 2), coalesce(_waive, false), trim(_reason), auth.uid(), now())
    on conflict (student_id, month) do update
      set fee = excluded.fee, waive_penalty = excluded.waive_penalty, reason = excluded.reason,
          changed_by = excluded.changed_by, changed_at = excluded.changed_at
    returning * into new_row;
  end if;
  insert into public.tuition_month_change_log (student_id, month, before, after, reason)
  values (_student_id, m, case when old_row.student_id is null then null else to_jsonb(old_row) end,
          case when new_row.student_id is null then null else to_jsonb(new_row) end, trim(_reason));
  return jsonb_build_object('status', 'done');
end;
$$;
revoke execute on function public.set_tuition_month(uuid, date, numeric, boolean, text, text) from public, anon;
grant execute on function public.set_tuition_month(uuid, date, numeric, boolean, text, text) to authenticated;

-- The schedule (from update 091) now uses the month changes above.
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
  ov          public.tuition_month_changes;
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
    -- Changed by Management for this month only (update 106).
    ov := null;
    select * into ov from public.tuition_month_changes c where c.student_id = _student_id and c.month = a_month[k];
    if ov.fee is not null then a_amt[k] := ov.fee; end if;
    a_pen[k]   := 0;

    select exists (select 1 from public.payments x where x.student_id = _student_id and x.category = 'tuition' and x.for_month = a_month[k]),
           exists (select 1 from public.payments x where x.student_id = _student_id and x.category = 'tuition' and x.for_month = a_month[k] and x.payment_date > a_due[k]),
           coalesce((select sum(x.amount) from public.payments x where x.student_id = _student_id and x.category = 'tuition' and x.for_month = a_month[k] and x.payment_date <= a_due[k]), 0)
      into has_tagged, late_tagged, on_time;

    if exists (select 1 from public.payments lp where lp.student_id = _student_id and lp.category = 'tuition'
               and lp.late_for_month = a_month[k]) then
      -- Marked "late" by hand (update 090).
      a_pen[k] := round(a_amt[k] * coalesce(st.late_penalty_percent, 33) / 100, 2);
    elsif p.plan = 'monthly' and has_tagged then
      -- Payments captured for this month: their date decides on time / late.
      if on_time < a_amt[k] and (late_tagged or a_due[k] < current_date) then
        a_pen[k] := round(a_amt[k] * coalesce(st.late_penalty_percent, 33) / 100, 2);
      end if;
    elsif p.plan = 'monthly' and a_due[k] < current_date and (p.no_penalty_before is null or a_due[k] > p.no_penalty_before) then
      -- No month chosen: not enough paid by the due date for this month and everything before it.
      select coalesce(sum(x.amount), 0) into paid_by_due
      from public.payments x
      where x.student_id = _student_id and x.category = 'tuition' and x.payment_date <= a_due[k];
      if paid_by_due < cum_before + a_amt[k] then
        a_pen[k] := round(a_amt[k] * coalesce(st.late_penalty_percent, 33) / 100, 2);
      end if;
    end if;

    if coalesce(ov.waive_penalty, false) then a_pen[k] := 0; end if;
    a_total[k] := a_amt[k] + a_pen[k];
    a_paid[k]  := 0;
    a_on[k]    := null;
    cum_before := cum_before + a_total[k];
  end loop;

  -- 2. Payments with a month go to that month first; the rest (and any extra) go to the oldest unpaid month.
  for pay in select x.amount, x.payment_date, x.for_month from public.payments x
             where x.student_id = _student_id and x.category = 'tuition'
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
