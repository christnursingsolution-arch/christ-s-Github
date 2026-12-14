-- =====================================================================
-- CNS-IMS update 088: payments made before the system (existing learners)
--   * When an existing learner is registered (or later, on their file),
--     the office can enter what they ALREADY paid before CNS-IMS:
--     registration fee and/or tuition paid so far.
--   * No proof of payment is needed for these old payments.
--   * Management (with the security code) records it at once; an
--     administrator's entry goes to Management's Approvals page.
--   * Tuition paid is applied to the oldest months first, as usual, and
--     months that were due before then get no late penalty.
-- Safe to run more than once. Run after 20261212000087.
-- =====================================================================

-- Months that were due before the learner came onto the system get no late
-- penalty (their old payments are entered as one amount, not month by month).
alter table public.student_fee_plans add column if not exists no_penalty_before date;

-- The tuition schedule, with that rule (otherwise as in update 032).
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
    if p.plan = 'monthly' and due_date < current_date and (p.no_penalty_before is null or due_date > p.no_penalty_before) then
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

-- Returns { status: 'recorded' | 'pending' | 'wrong_key' | 'locked' | 'no_key_set' | 'key_required', count }.
create or replace function public.record_opening_payments(
  _student_id uuid, _registration numeric, _tuition numeric, _paid_by date, _key text default null)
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
  _date date := least(coalesce(_paid_by, current_date), current_date);
  _amt numeric;
  _cat text;
begin
  if not public.is_staff_admin(auth.uid()) then
    raise exception 'Only administrators can record payments';
  end if;
  select concat_ws(' ', first_names, surname) || ' (' || student_number || ')' into _label from public.students where id = _student_id;
  if _label is null then raise exception 'Learner not found'; end if;
  if coalesce(_registration, 0) < 0 or coalesce(_tuition, 0) < 0 then raise exception 'Amounts cannot be negative'; end if;
  if coalesce(_registration, 0) = 0 and coalesce(_tuition, 0) = 0 then raise exception 'Enter the amount already paid'; end if;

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

  -- Months due up to the date of the last old payment: no late penalties.
  if coalesce(_tuition, 0) > 0 then
    update public.student_fee_plans set no_penalty_before = greatest(coalesce(no_penalty_before, _date), _date)
    where student_id = _student_id;
  end if;

  foreach _cat in array array['registration_fee', 'tuition'] loop
    _amt := case _cat when 'registration_fee' then coalesce(_registration, 0) else coalesce(_tuition, 0) end;
    continue when _amt <= 0;
    insert into public.payment_requests (student_id, payer_label, category, amount, payment_date, method, reference, notes, pop_path,
                                         status, approved_with, decided_by, decided_at)
    values (_student_id, _label, _cat::public.payment_category, round(_amt, 2), _date, 'other', 'Before CNS-IMS',
            'Paid before the system (existing learner) – ' || case _cat when 'tuition' then 'tuition paid so far' else 'registration fee' end,
            null,
            case when _with is null then 'pending' else 'approved' end, _with,
            case when _with is null then null else auth.uid() end,
            case when _with is null then null else now() end)
    returning id into _id;
    if _with is not null then perform public.record_payment_from_request(_id); end if;
    _n := _n + 1;
  end loop;

  return jsonb_build_object('status', case when _with is null then 'pending' else 'recorded' end, 'count', _n);
end;
$$;
revoke execute on function public.record_opening_payments(uuid, numeric, numeric, date, text) from public, anon;
grant execute on function public.record_opening_payments(uuid, numeric, numeric, date, text) to authenticated;

notify pgrst, 'reload schema';
