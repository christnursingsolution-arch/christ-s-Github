-- =====================================================================
-- CNS-IMS update 092: uniforms already paid for and received
--   For learners who paid for their uniform and got it before the system.
--   The office captures the uniform, the amount and date paid and the date
--   received: the order shows as Collected and the payment is on the account.
--   No proof of payment is needed and no stock is taken off (it was handed
--   out before). Management security code: recorded at once; without it an
--   administrator's entry goes to Management on the Approvals page.
-- Safe to run more than once. Run after 20261212000087.
-- =====================================================================

alter table public.uniform_orders add column if not exists received_before boolean not null default false;
alter table public.uniform_orders add column if not exists received_on date;

-- Handed out before the system: no stock is taken off.
create or replace function public.inv_uniform_collected()
returns trigger language plpgsql security definer set search_path = public as $$
declare it public.inventory_items; _store uuid;
begin
  if new.received_before then return new; end if;
  if new.status = 'collected' and old.status is distinct from 'collected' then
    begin
      select * into it from public.inventory_items i
      where i.category = 'uniform' and i.active and i.uniform_item_id = new.item_id
        and (i.uniform_size is null or lower(i.uniform_size) = lower(coalesce(new.size, '')))
      order by (i.uniform_size is null) limit 1;
      if it.id is null then return new; end if;
      select s.id into _store from public.inventory_stores s left join public.inventory_stock k on k.store_id = s.id and k.item_id = it.id
      where s.is_open order by coalesce(k.quantity, 0) desc, s.sort_order limit 1;
      if _store is null then return new; end if;
      perform public.inv_change_stock(it.id, _store, -new.quantity);
      insert into public.inventory_movements (item_id, store_id, kind, change, student_id, note)
      values (it.id, _store, 'issue', -new.quantity, new.student_id, 'Uniform order collected');
      perform public.inv_low_stock_check(it.id);
    exception when others then null;
    end;
  end if;
  return new;
end; $$;

-- When Management approves the payment: the uniform was already received, so it goes straight to Collected.
create or replace function public.uniform_payment_decided()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status is not distinct from old.status then return null; end if;
  perform set_config('cns.uniform_payment', 'on', true);
  if new.status = 'approved' then
    update public.uniform_orders set status = case when received_before then 'collected' else 'ordered' end
    where payment_request_id = new.id and status = 'awaiting_payment';
    update public.uniform_orders set collected_at = coalesce(received_on::timestamptz, collected_at)
    where payment_request_id = new.id and received_before and status = 'collected';
  elsif new.status in ('rejected', 'cancelled') then
    update public.uniform_orders set status = 'cancelled',
      cancel_reason = case when new.status = 'rejected'
        then 'Payment not approved' || coalesce(': ' || new.decision_note, '')
        else 'Payment withdrawn' end
    where payment_request_id = new.id and status = 'awaiting_payment';
  end if;
  perform set_config('cns.uniform_payment', 'off', true);
  return null;
end;
$$;

-- _lines: [{item_id, size, colour, quantity, name_on_uniform}]
-- Returns { status: 'recorded' | 'pending' | 'key_required' | 'wrong_key' | 'locked' | 'no_key_set', total }.
create or replace function public.record_uniform_received(
  _student_id uuid, _lines jsonb, _amount numeric, _payment_date date, _received_date date,
  _method text default 'cash', _notes text default null, _key text default null)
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
  if _received_date is null then raise exception 'Enter the date the learner received the uniform'; end if;
  if _payment_date > current_date or _received_date > current_date then raise exception 'The dates cannot be in the future'; end if;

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
          left('Uniform already paid and received (' || to_char(_received_date, 'DD Mon YYYY') || '): ' || coalesce(what, '')
               || coalesce(' – ' || nullif(trim(_notes), ''), ''), 1000),
          null, 'pending', null, null, null)
  returning id into req;

  -- The orders, marked as received before the system.
  perform public.insert_uniform_lines(_student_id, _lines, 'awaiting_payment', req,
    left('Paid and received before the system' || coalesce(' – ' || nullif(trim(_notes), ''), ''), 500));
  update public.uniform_orders set received_before = true, received_on = _received_date where payment_request_id = req;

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
revoke execute on function public.record_uniform_received(uuid, jsonb, numeric, date, date, text, text, text) from public, anon;
grant execute on function public.record_uniform_received(uuid, jsonb, numeric, date, date, text, text, text) to authenticated;

notify pgrst, 'reload schema';
