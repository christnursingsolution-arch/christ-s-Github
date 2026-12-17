-- =====================================================================
-- CNS-IMS update 105: uniforms ordered before the system + who collected
--   * "Collected by": when a uniform is collected, the office types who
--     collected it (the learner, or another person's name and surname).
--   * Uniforms already ordered and paid (before the system) but NOT yet
--     collected can now be captured: they show as Ordered, and are marked
--     Collected later as usual. Already received ones still show as
--     Collected (with who collected them).
-- Safe to run more than once. Run after 20261214000092.
-- =====================================================================

alter table public.uniform_orders add column if not exists collected_by_name text;

-- Undo collected: the name goes too.
create or replace function public.uniform_collected_by_clear()
returns trigger language plpgsql as $$
begin
  if new.status is distinct from 'collected' then new.collected_by_name := null; end if;
  return new;
end; $$;
drop trigger if exists uniform_orders_collected_by on public.uniform_orders;
create trigger uniform_orders_collected_by before update of status on public.uniform_orders
  for each row execute function public.uniform_collected_by_clear();

drop function if exists public.record_uniform_received(uuid, jsonb, numeric, date, date, text, text, text);

-- _lines: [{item_id, size, colour, quantity, name_on_uniform}]
-- Returns { status: 'recorded' | 'pending' | 'key_required' | 'wrong_key' | 'locked' | 'no_key_set', total }.
create or replace function public.record_uniform_received(
  _student_id uuid, _lines jsonb, _amount numeric, _payment_date date, _received_date date,
  _method text default 'cash', _notes text default null, _key text default null, _collected_by text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  total numeric;
  label text;
  what text;
  req uuid;
  _with text;
  _check text;
begin
  if not public.is_staff_admin(auth.uid()) then
    raise exception 'Only administrators can record uniforms';
  end if;
  select concat_ws(' ', first_names, surname) || ' (' || student_number || ')' into label from public.students where id = _student_id;
  if label is null then raise exception 'Learner not found'; end if;
  total := public.uniform_order_total(_student_id, _lines);
  if coalesce(_amount, 0) <= 0 then raise exception 'Enter the amount the learner paid for the uniform'; end if;
  if _payment_date is null then raise exception 'Enter the date the uniform was paid'; end if;
  if _payment_date > current_date or coalesce(_received_date, current_date) > current_date then raise exception 'The dates cannot be in the future'; end if;

  if coalesce(_key, '') <> '' then
    _check := public.check_management_key(_key);
    if _check = 'not_set' then return jsonb_build_object('status', 'no_key_set'); end if;
    if _check = 'locked' then return jsonb_build_object('status', 'locked'); end if;
    if _check = 'wrong' then return jsonb_build_object('status', 'wrong_key'); end if;
    _with := case when public.has_role(auth.uid(), 'super_admin') then 'management' else 'key' end;
  elsif public.has_role(auth.uid(), 'super_admin') then
    return jsonb_build_object('status', 'key_required');
  end if;

  select string_agg(i.name || coalesce(' – ' || nullif(l ->> 'colour', ''), '') || coalesce(', size ' || nullif(l ->> 'size', ''), '')
                    || case when coalesce((l ->> 'quantity')::int, 1) > 1 then ' × ' || (l ->> 'quantity') else '' end, '; ')
    into what
  from jsonb_array_elements(_lines) l join public.uniform_items i on i.id = (l ->> 'item_id')::uuid;

  insert into public.payment_requests (student_id, payer_label, category, amount, payment_date, method, reference, notes, pop_path,
                                       status, approved_with, decided_by, decided_at)
  values (_student_id, label, 'uniform', round(_amount, 2), _payment_date,
          coalesce(nullif(_method, ''), 'cash')::public.payment_method, 'Uniform before CNS-IMS',
          left(case when _received_date is null then 'Uniform already ordered and paid (not collected yet): '
                    else 'Uniform already paid and received (' || to_char(_received_date, 'DD Mon YYYY') || ')'
                         || coalesce(', collected by ' || nullif(trim(_collected_by), ''), '') || ': ' end || coalesce(what, '')
               || coalesce(' – ' || nullif(trim(_notes), ''), ''), 1000),
          null, 'pending', null, null, null)
  returning id into req;

  -- The orders, marked as received before the system.
  perform public.insert_uniform_lines(_student_id, _lines, 'awaiting_payment', req,
    left(case when _received_date is null then 'Ordered and paid before the system' else 'Paid and received before the system' end
         || coalesce(' – ' || nullif(trim(_notes), ''), ''), 500));
  -- Received: shows as Collected (no stock taken off). Not received yet: shows as Ordered.
  update public.uniform_orders
  set received_before = (_received_date is not null), received_on = _received_date,
      collected_by_name = case when _received_date is not null then nullif(trim(_collected_by), '') end
  where payment_request_id = req;

  if _with is not null then
    -- Approve now: the payment is recorded and the orders go to Collected.
    update public.payment_requests set status = 'approved', approved_with = _with, decided_by = auth.uid(), decided_at = now()
    where id = req;
    perform public.record_payment_from_request(req);
    return jsonb_build_object('status', 'recorded', 'total', total, 'request_id', req);
  end if;
  return jsonb_build_object('status', 'pending', 'total', total, 'request_id', req);
end;
$$;
revoke execute on function public.record_uniform_received(uuid, jsonb, numeric, date, date, text, text, text, text) from public, anon;
grant execute on function public.record_uniform_received(uuid, jsonb, numeric, date, date, text, text, text, text) to authenticated;

notify pgrst, 'reload schema';
