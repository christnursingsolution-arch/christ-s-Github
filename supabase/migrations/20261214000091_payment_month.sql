-- =====================================================================
-- CNS-IMS update 091: "Month paying for" on tuition payments
--   * When a tuition payment is captured, choose the month it pays for.
--     The date paid decides by itself whether it was on time or late:
--     paid after that month's due date = late, the late penalty is charged.
--   * The payment goes to that month first (extra goes to the oldest
--     unpaid month), so the right month shows as paid.
--   * The schedule shows the date each month was paid and On time / Late
--     (staff and the learner's own portal).
--   * Management can change the date and the month of a captured payment.
-- Safe to run more than once. Run after 20261214000090.
-- =====================================================================

alter table public.payments add column if not exists late_for_month date;
alter table public.payment_requests add column if not exists late_for_month date;
alter table public.student_fee_plans add column if not exists no_penalty_before date;
alter table public.payments add column if not exists for_month date;
alter table public.payment_requests add column if not exists for_month date;

-- A waiting payment that is approved keeps its month and "late" mark.
create or replace function public.payment_request_late_follows()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.payment_id is not null and old.payment_id is distinct from new.payment_id
     and (new.late_for_month is not null or new.for_month is not null) then
    update public.payments
       set late_for_month = coalesce(new.late_for_month, late_for_month),
           for_month      = coalesce(new.for_month, for_month)
     where id = new.payment_id;
  end if;
  return null;
end;
$$;
drop trigger if exists payment_requests_late_follows on public.payment_requests;
create trigger payment_requests_late_follows after update of payment_id on public.payment_requests
  for each row execute function public.payment_request_late_follows();

-- The month a payment that was just captured pays for.
create or replace function public.set_payment_month(_request_id uuid, _month date)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.payment_requests;
  m date := date_trunc('month', _month)::date;
begin
  if not public.is_staff_admin(auth.uid()) then raise exception 'Only administrators can do this'; end if;
  select * into r from public.payment_requests where id = _request_id;
  if r.id is null then raise exception 'Payment not found'; end if;
  if r.requested_by is distinct from auth.uid() and not public.has_role(auth.uid(), 'super_admin') then
    raise exception 'Only the person who captured the payment can choose its month';
  end if;
  if r.status not in ('pending', 'approved') then raise exception 'This payment was not accepted'; end if;
  update public.payment_requests set for_month = m where id = r.id;
  if r.payment_id is not null then
    update public.payments set for_month = m where id = r.payment_id;
  end if;
end;
$$;
revoke execute on function public.set_payment_month(uuid, date) from public, anon;
grant execute on function public.set_payment_month(uuid, date) to authenticated;

-- Management edit: now also the month paid for (for_month).
create or replace function public.edit_payment(_payment_id uuid, _changes jsonb, _reason text, _key text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  p public.payments;
  n public.payments;
  c jsonb := coalesce(_changes, '{}'::jsonb);
  _check text;
begin
  if not public.has_role(auth.uid(), 'super_admin') then
    raise exception 'Only Management can change a payment';
  end if;
  if coalesce(trim(_reason), '') = '' then raise exception 'Please give a reason'; end if;
  select * into p from public.payments where id = _payment_id for update;
  if not found then raise exception 'Payment not found'; end if;
  if p.method = 'payfast' and ((c ? 'amount' and (c ->> 'amount')::numeric <> p.amount)
      or (c ? 'payment_date' and (c ->> 'payment_date')::date <> p.payment_date)
      or (c ? 'method' and c ->> 'method' <> 'payfast')) then
    raise exception 'The amount, date and method of a PayFast payment come from PayFast and cannot be changed';
  end if;
  if coalesce(_key, '') = '' then return jsonb_build_object('status', 'key_required'); end if;
  _check := public.check_management_key(_key);
  if _check = 'not_set' then return jsonb_build_object('status', 'no_key_set'); end if;
  if _check = 'locked' then return jsonb_build_object('status', 'locked'); end if;
  if _check = 'wrong' then return jsonb_build_object('status', 'wrong_key'); end if;

  if c ? 'amount' and coalesce(nullif(c ->> 'amount', '')::numeric, 0) <= 0 then raise exception 'Enter the amount paid'; end if;
  if c ? 'payment_date' and (nullif(c ->> 'payment_date', '')::date is null or (c ->> 'payment_date')::date > current_date) then
    raise exception 'Enter a payment date that is not in the future';
  end if;

  update public.payments set
    amount         = case when c ? 'amount' then round((c ->> 'amount')::numeric, 2) else amount end,
    payment_date   = case when c ? 'payment_date' then (c ->> 'payment_date')::date else payment_date end,
    method         = case when c ? 'method' then (c ->> 'method')::public.payment_method else method end,
    category       = case when c ? 'category' then (c ->> 'category')::public.payment_category else category end,
    reference      = case when c ? 'reference' then nullif(trim(c ->> 'reference'), '') else reference end,
    notes          = case when c ? 'notes' then nullif(trim(c ->> 'notes'), '') else notes end,
    late_for_month = case when c ? 'late_for_month' then date_trunc('month', nullif(c ->> 'late_for_month', '')::date)::date else late_for_month end,
    for_month      = case when c ? 'for_month' then date_trunc('month', nullif(c ->> 'for_month', '')::date)::date else for_month end
  where id = p.id
  returning * into n;
  insert into public.payment_edits (payment_id, student_id, before, after, reason)
  values (p.id, p.student_id, to_jsonb(p), to_jsonb(n), trim(_reason));
  return jsonb_build_object('status', 'done');
end;
$$;
revoke execute on function public.edit_payment(uuid, jsonb, text, text) from public, anon;
grant execute on function public.edit_payment(uuid, jsonb, text, text) to authenticated;

-- The schedule with the date each month was paid and whether it was late.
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

-- Same columns as before (used by invoices, cards, reminders, Finance).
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
language sql
stable
security definer
set search_path = public
as $$
  select d.instalment, d.window_opens, d.due_date, d.amount, d.penalty, d.total_due, d.paid, d.balance, d.status
  from public.student_fee_schedule_detail(_student_id) d;
$$;

-- Payments before the system: each payment may say which month it paid for.
create or replace function public.record_opening_payments(
  _student_id uuid, _registration numeric, _registration_date date, _tuition jsonb, _key text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  _label text;
  _with text;
  _check text;
  _id uuid;
  _n int := 0;
  _items jsonb := '[]'::jsonb;
  t jsonb;
  _amt numeric;
  _date date;
begin
  if not public.is_staff_admin(auth.uid()) then
    raise exception 'Only administrators can record payments';
  end if;
  select concat_ws(' ', first_names, surname) || ' (' || student_number || ')' into _label from public.students where id = _student_id;
  if _label is null then raise exception 'Learner not found'; end if;

  if coalesce(_registration, 0) > 0 then
    _items := _items || jsonb_build_object('category', 'registration_fee', 'amount', _registration, 'date', coalesce(_registration_date, current_date));
  end if;
  if jsonb_typeof(_tuition) = 'array' then
    if jsonb_array_length(_tuition) > 120 then raise exception 'Enter at most 120 payments at a time'; end if;
    for t in select * from jsonb_array_elements(_tuition) loop
      _amt := nullif(t ->> 'amount', '')::numeric;
      continue when _amt is null or _amt = 0;
      if _amt < 0 then raise exception 'Amounts cannot be negative'; end if;
      _date := nullif(t ->> 'date', '')::date;
      if _date is null then raise exception 'Every payment needs its date'; end if;
      _items := _items || jsonb_build_object('category', 'tuition', 'amount', _amt, 'date', _date,
                                             'late_month', nullif(t ->> 'late_month', ''),
                                             'for_month', nullif(t ->> 'for_month', ''));
    end loop;
  end if;
  if jsonb_array_length(_items) = 0 then raise exception 'Enter the amount already paid'; end if;
  if exists (select 1 from jsonb_array_elements(_items) i where (i ->> 'date')::date > current_date) then
    raise exception 'A payment date cannot be in the future';
  end if;

  if coalesce(_key, '') <> '' then
    _check := public.check_management_key(_key);
    if _check = 'not_set' then return jsonb_build_object('status', 'no_key_set'); end if;
    if _check = 'locked' then return jsonb_build_object('status', 'locked'); end if;
    if _check = 'wrong' then return jsonb_build_object('status', 'wrong_key'); end if;
    _with := case when public.has_role(auth.uid(), 'super_admin') then 'management' else 'key' end;
  elsif public.has_role(auth.uid(), 'super_admin') then
    return jsonb_build_object('status', 'key_required');
  end if;

  for t in select * from jsonb_array_elements(_items) loop
    _n := _n + 1;
    insert into public.payment_requests (student_id, payer_label, category, amount, payment_date, method, reference, notes, pop_path,
                                         status, approved_with, decided_by, decided_at, late_for_month, for_month)
    values (_student_id, _label, (t ->> 'category')::public.payment_category, round((t ->> 'amount')::numeric, 2), (t ->> 'date')::date,
            'other', 'Before CNS-IMS #' || _n,
            'Paid before the system (existing learner) – ' || case t ->> 'category' when 'tuition' then 'tuition' else 'registration fee' end,
            null,
            case when _with is null then 'pending' else 'approved' end, _with,
            case when _with is null then null else auth.uid() end,
            case when _with is null then null else now() end,
            date_trunc('month', nullif(t ->> 'late_month', '')::date)::date,
            date_trunc('month', nullif(t ->> 'for_month', '')::date)::date)
    returning id into _id;
    if _with is not null then perform public.record_payment_from_request(_id); end if;
  end loop;

  return jsonb_build_object('status', case when _with is null then 'pending' else 'recorded' end, 'count', _n);
end;
$$;

notify pgrst, 'reload schema';
