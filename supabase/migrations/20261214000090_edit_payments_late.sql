-- =====================================================================
-- CNS-IMS update 090: edit captured payments + "late payment"
--   * Management can edit a recorded payment (amount, date, method, what it
--     was for, reference, notes, late). Security code and a reason are
--     needed; every edit is kept in the payment edit log (before / after).
--   * A tuition payment can be marked "Late payment" for a month: that
--     month is charged the late penalty (Settings: Late penalty %, 33%).
--     Also for payments made before the system.
-- Safe to run more than once. Run after 20261214000089.
-- =====================================================================

alter table public.payments add column if not exists late_for_month date;
alter table public.payment_requests add column if not exists late_for_month date;
alter table public.student_fee_plans add column if not exists no_penalty_before date;

-- A waiting payment that is approved keeps its "late" mark.
create or replace function public.payment_request_late_follows()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.payment_id is not null and new.late_for_month is not null and old.payment_id is distinct from new.payment_id then
    update public.payments set late_for_month = new.late_for_month where id = new.payment_id;
  end if;
  return null;
end;
$$;
drop trigger if exists payment_requests_late_follows on public.payment_requests;
create trigger payment_requests_late_follows after update of payment_id on public.payment_requests
  for each row execute function public.payment_request_late_follows();

-- Mark a payment that was just captured as late for a month (null = not late).
create or replace function public.mark_late_payment(_request_id uuid, _month date)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.payment_requests;
begin
  if not public.is_staff_admin(auth.uid()) then raise exception 'Only administrators can do this'; end if;
  select * into r from public.payment_requests where id = _request_id;
  if r.id is null then raise exception 'Payment not found'; end if;
  if r.requested_by is distinct from auth.uid() and not public.has_role(auth.uid(), 'super_admin') then
    raise exception 'Only the person who captured the payment can mark it late';
  end if;
  if r.status not in ('pending', 'approved') then raise exception 'This payment was not accepted'; end if;
  update public.payment_requests set late_for_month = date_trunc('month', _month)::date where id = r.id;
  if r.payment_id is not null then
    update public.payments set late_for_month = date_trunc('month', _month)::date where id = r.payment_id;
  end if;
end;
$$;
revoke execute on function public.mark_late_payment(uuid, date) from public, anon;
grant execute on function public.mark_late_payment(uuid, date) to authenticated;

-- Every change to a recorded payment, with the reason.
create table if not exists public.payment_edits (
  id          uuid primary key default gen_random_uuid(),
  payment_id  uuid references public.payments (id) on delete set null,
  student_id  uuid,
  before      jsonb not null,
  after       jsonb not null,
  reason      text not null,
  edited_by   uuid default auth.uid(),
  edited_at   timestamptz not null default now()
);
create index if not exists payment_edits_payment_idx on public.payment_edits (payment_id);
alter table public.payment_edits enable row level security;
drop policy if exists "Payment edits: admins read" on public.payment_edits;
create policy "Payment edits: admins read" on public.payment_edits for select to authenticated
  using (public.is_staff_admin(auth.uid()));
grant select on public.payment_edits to authenticated;

-- _changes: any of amount, payment_date, method, category, reference, notes, late_for_month.
-- Returns { status: 'done' | 'wrong_key' | 'locked' | 'no_key_set' | 'key_required' }.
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
    late_for_month = case when c ? 'late_for_month' then date_trunc('month', nullif(c ->> 'late_for_month', '')::date)::date else late_for_month end
  where id = p.id
  returning * into n;
  insert into public.payment_edits (payment_id, student_id, before, after, reason)
  values (p.id, p.student_id, to_jsonb(p), to_jsonb(n), trim(_reason));
  return jsonb_build_object('status', 'done');
end;
$$;
revoke execute on function public.edit_payment(uuid, jsonb, text, text) from public, anon;
grant execute on function public.edit_payment(uuid, jsonb, text, text) to authenticated;

-- The tuition schedule: a month with a payment marked late gets the penalty.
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
          or current_setting('cns.card_check', true) = 'on'          -- only set inside card_details()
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
    -- No penalty for months from before the system (existing learners: see no_penalty_before).
    -- A payment marked "late" for this month: the penalty is charged.
    if exists (select 1 from public.payments lp where lp.student_id = _student_id and lp.category = 'tuition'
               and lp.late_for_month = date_trunc('month', m)::date) then
      penalty := round(amount * coalesce(st.late_penalty_percent, 33) / 100, 2);
    elsif p.plan = 'monthly' and due_date < current_date and (p.no_penalty_before is null or due_date > p.no_penalty_before) then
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

-- Payments before the system: each payment may be marked late for a month.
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

  -- Everything to record: the registration fee and each tuition payment.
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
                                             'late_month', nullif(t ->> 'late_month', ''));
    end loop;
  end if;
  if jsonb_array_length(_items) = 0 then raise exception 'Enter the amount already paid'; end if;
  if exists (select 1 from jsonb_array_elements(_items) i where (i ->> 'date')::date > current_date) then
    raise exception 'A payment date cannot be in the future';
  end if;

  -- Same rule as every payment: the security code acts at once, otherwise Management approves.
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
                                         status, approved_with, decided_by, decided_at, late_for_month)
    values (_student_id, _label, (t ->> 'category')::public.payment_category, round((t ->> 'amount')::numeric, 2), (t ->> 'date')::date,
            'other', 'Before CNS-IMS #' || _n,
            'Paid before the system (existing learner) – ' || case t ->> 'category' when 'tuition' then 'tuition' else 'registration fee' end,
            null,
            case when _with is null then 'pending' else 'approved' end, _with,
            case when _with is null then null else auth.uid() end,
            case when _with is null then null else now() end,
            date_trunc('month', nullif(t ->> 'late_month', '')::date)::date)
    returning id into _id;
    if _with is not null then perform public.record_payment_from_request(_id); end if;
  end loop;

  return jsonb_build_object('status', case when _with is null then 'pending' else 'recorded' end, 'count', _n);
end;
$$;

notify pgrst, 'reload schema';
