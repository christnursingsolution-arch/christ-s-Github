-- =====================================================================
-- CNS-IMS update 089: payments before the system, one by one
--   * Each old tuition payment is entered with its own date and amount
--     (as many as needed), plus the registration fee and its date.
--   * Because every payment has its real date, late months get their
--     late penalty, exactly like payments made in the system.
--   * Management (with the security code) records them at once; an
--     administrator's entry goes to Management's Approvals page.
-- Safe to run more than once. Run after 20261214000088.
-- =====================================================================

-- In case 088 was not run yet.
alter table public.student_fee_plans add column if not exists no_penalty_before date;

drop function if exists public.record_opening_payments(uuid, numeric, numeric, date, text);

-- _tuition: [{ "date": "2026-03-05", "amount": 800 }, ...]
-- Returns { status: 'recorded' | 'pending' | 'wrong_key' | 'locked' | 'no_key_set' | 'key_required', count }.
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
      _items := _items || jsonb_build_object('category', 'tuition', 'amount', _amt, 'date', _date);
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
                                         status, approved_with, decided_by, decided_at)
    values (_student_id, _label, (t ->> 'category')::public.payment_category, round((t ->> 'amount')::numeric, 2), (t ->> 'date')::date,
            'other', 'Before CNS-IMS #' || _n,
            'Paid before the system (existing learner) – ' || case t ->> 'category' when 'tuition' then 'tuition' else 'registration fee' end,
            null,
            case when _with is null then 'pending' else 'approved' end, _with,
            case when _with is null then null else auth.uid() end,
            case when _with is null then null else now() end)
    returning id into _id;
    if _with is not null then perform public.record_payment_from_request(_id); end if;
  end loop;

  return jsonb_build_object('status', case when _with is null then 'pending' else 'recorded' end, 'count', _n);
end;
$$;
revoke execute on function public.record_opening_payments(uuid, numeric, date, jsonb, text) from public, anon;
grant execute on function public.record_opening_payments(uuid, numeric, date, jsonb, text) to authenticated;

notify pgrst, 'reload schema';
