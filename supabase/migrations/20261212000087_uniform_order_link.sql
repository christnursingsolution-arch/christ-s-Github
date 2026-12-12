-- =====================================================================
-- CNS-IMS update 087: uniform order link (no login needed)
--   * Every learner gets a private uniform order link (in the uniform
--     reminder email). No student portal or login is needed.
--   * On it the learner chooses one or more uniforms (with quantity),
--     then EITHER pays online with PayFast OR pays by EFT / at the bank
--     and uploads the proof of payment (POP). A POP order waits for
--     Management to approve the payment, like orders captured at the office.
--   * The same page shows all their uniform orders and where they are.
--   * SAW golf shirt: female learners may choose pink, green or both;
--     male learners get green only.
-- Safe to run more than once. Run after 20261212000086.
-- =====================================================================

-- 086 again (in case it was not run yet).
alter table public.payfast_payments drop constraint if exists payfast_payments_kind_check;
alter table public.payfast_payments add constraint payfast_payments_kind_check
  check (kind in ('registration_fee', 'tuition', 'uniform'));
alter table public.payfast_payments
  add column if not exists details jsonb,
  add column if not exists uniform_order_id uuid references public.uniform_orders (id) on delete set null;

-- The learner's private uniform order link.
alter table public.students
  add column if not exists uniform_token text default replace(gen_random_uuid()::text, '-', '');
update public.students set uniform_token = replace(gen_random_uuid()::text, '-', '') where uniform_token is null;
create unique index if not exists students_uniform_token_idx on public.students (uniform_token);

-- Golf shirt: pink for females only, green for everyone.
alter table public.uniform_items add column if not exists colour_genders jsonb not null default '{}'::jsonb;
update public.uniform_items
set colour_genders = '{"Pink": "female", "Green": "all"}'::jsonb
where name ilike '%golf shirt%' or name ilike '%social auxiliary%';

-- ---------------------------------------------------------------------
-- Check one order line and return its price.
-- ---------------------------------------------------------------------
create or replace function public.uniform_order_quote(
  _student_id uuid, _item_id uuid, _size text, _colour text, _quantity int, _name_on_uniform text)
returns numeric
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  it public.uniform_items;
  unit numeric;
  g text;
begin
  select * into it from public.uniform_items where id = _item_id;
  if it.id is null then raise exception 'Choose a uniform item.'; end if;
  if not it.active then raise exception '% is not available to order yet.', it.name; end if;
  if not public.uniform_item_allowed(it, _student_id) then
    raise exception '% is not available for your course.', it.name;
  end if;
  if cardinality(it.sizes) > 0 and not (coalesce(trim(_size), '') = any (it.sizes)) then
    raise exception 'Choose a size for %.', it.name;
  end if;
  if cardinality(it.colours) > 0 and not (coalesce(trim(_colour), '') = any (it.colours)) then
    raise exception 'Choose a colour for %.', it.name;
  end if;
  -- A colour meant for the other gender (e.g. pink golf shirt for males).
  select lower(left(coalesce(gender, ''), 1)) into g from public.students where id = _student_id;
  if g in ('f', 'm') and coalesce(it.colour_genders ->> trim(coalesce(_colour, '')), 'all') not in ('all', case g when 'f' then 'female' else 'male' end) then
    raise exception '% in % is not available for you.', it.name, _colour;
  end if;
  if it.personalised and coalesce(trim(_name_on_uniform), '') = '' then
    raise exception 'Type the name to put on %.', it.name;
  end if;
  if _quantity is null or _quantity < 1 or _quantity > 50 then
    raise exception 'Choose a quantity between 1 and 50.';
  end if;
  unit := public.uniform_item_price(it, _size);
  if unit <= 0 then raise exception 'The price for % has not been set yet. Please ask the office.', it.name; end if;
  return round(unit * _quantity, 2);
end;
$$;
revoke all on function public.uniform_order_quote(uuid, uuid, text, text, int, text) from public, anon, authenticated;
grant execute on function public.uniform_order_quote(uuid, uuid, text, text, int, text) to service_role;

-- A whole order (several lines): [{item_id, size, colour, quantity, name_on_uniform}, ...]
create or replace function public.uniform_order_total(_student_id uuid, _lines jsonb)
returns numeric
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  l jsonb;
  total numeric := 0;
begin
  if jsonb_typeof(_lines) <> 'array' or jsonb_array_length(_lines) = 0 then raise exception 'Add at least one uniform to your order.'; end if;
  if jsonb_array_length(_lines) > 20 then raise exception 'Order at most 20 different items at a time.'; end if;
  for l in select * from jsonb_array_elements(_lines) loop
    total := total + public.uniform_order_quote(_student_id, nullif(l ->> 'item_id', '')::uuid, nullif(l ->> 'size', ''),
      nullif(l ->> 'colour', ''), coalesce((l ->> 'quantity')::int, 1), nullif(l ->> 'name_on_uniform', ''));
  end loop;
  return total;
end;
$$;
revoke all on function public.uniform_order_total(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.uniform_order_total(uuid, jsonb) to service_role;

-- Insert the order lines (inside the caller's transaction).
create or replace function public.insert_uniform_lines(_student_id uuid, _lines jsonb, _status text, _request uuid, _notes text)
returns setof public.uniform_orders
language plpgsql
security definer
set search_path = public
as $$
declare
  l jsonb;
  o public.uniform_orders;
begin
  perform set_config('cns.uniform_order', 'on', true);
  for l in select * from jsonb_array_elements(_lines) loop
    insert into public.uniform_orders (student_id, item_id, size, colour, quantity, name_on_uniform, status, payment_request_id, notes)
    values (_student_id, (l ->> 'item_id')::uuid, nullif(l ->> 'size', ''), nullif(l ->> 'colour', ''),
            coalesce((l ->> 'quantity')::int, 1), nullif(l ->> 'name_on_uniform', ''), _status, _request, _notes)
    returning * into o;
    return next o;
  end loop;
  perform set_config('cns.uniform_order', 'off', true);
end;
$$;
revoke all on function public.insert_uniform_lines(uuid, jsonb, text, uuid, text) from public, anon, authenticated;
grant execute on function public.insert_uniform_lines(uuid, jsonb, text, uuid, text) to service_role;

-- PayFast confirmed a uniform payment: create the order(s), already paid.
drop function if exists public.record_payfast_uniform_order(uuid);
create or replace function public.record_payfast_uniform_order(_pf uuid)
returns table (order_id uuid, track_token text)
language plpgsql
security definer
set search_path = public
as $$
declare
  rec public.payfast_payments;
  d jsonb;
  lines jsonb;
  first_id uuid;
begin
  select * into rec from public.payfast_payments where id = _pf for update;
  if rec.id is null or rec.kind <> 'uniform' then raise exception 'Not a uniform payment'; end if;
  if rec.uniform_order_id is not null then
    return query select u.id, u.track_token from public.uniform_orders u
      where u.notes = 'Paid online with PayFast (' || rec.id || ')' or u.id = rec.uniform_order_id;
    return;
  end if;
  d := coalesce(rec.details, '{}'::jsonb);
  lines := case when jsonb_typeof(d -> 'lines') = 'array' then d -> 'lines' else jsonb_build_array(d) end;
  select min(x.id::text)::uuid into first_id
  from public.insert_uniform_lines(rec.student_id, lines, 'ordered', null, 'Paid online with PayFast (' || rec.id || ')') x;
  update public.payfast_payments set uniform_order_id = first_id where id = rec.id;
  return query select u.id, u.track_token from public.uniform_orders u where u.notes = 'Paid online with PayFast (' || rec.id || ')';
end;
$$;
revoke all on function public.record_payfast_uniform_order(uuid) from public, anon, authenticated;
grant execute on function public.record_payfast_uniform_order(uuid) to service_role;

-- Paid by EFT / at the bank with a POP: one payment for Management to approve,
-- and the order lines waiting for that approval.
create or replace function public.place_uniform_order_with_pop(_student_id uuid, _lines jsonb, _payment jsonb)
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
  pop text := nullif(trim(coalesce(_payment ->> 'pop_path', '')), '');
begin
  if pop is null or pop !~ '^[0-9a-f-]{36}/' then raise exception 'Attach your proof of payment (POP).'; end if;
  total := public.uniform_order_total(_student_id, _lines);
  select concat_ws(' ', first_names, surname) || ' (' || student_number || ')' into label from public.students where id = _student_id;
  if label is null then raise exception 'Learner not found'; end if;
  select string_agg(i.name || coalesce(' – ' || nullif(l ->> 'colour', ''), '') || coalesce(', size ' || nullif(l ->> 'size', ''), '')
                    || case when coalesce((l ->> 'quantity')::int, 1) > 1 then ' × ' || (l ->> 'quantity') else '' end, '; ')
    into what
  from jsonb_array_elements(_lines) l join public.uniform_items i on i.id = (l ->> 'item_id')::uuid;

  insert into public.payment_requests (student_id, payer_label, category, amount, payment_date, method, reference, notes, pop_path, status, requested_by)
  values (_student_id, label, 'uniform', total,
          coalesce(nullif(_payment ->> 'payment_date', '')::date, current_date),
          coalesce(nullif(_payment ->> 'method', ''), 'eft')::public.payment_method,
          nullif(trim(coalesce(_payment ->> 'reference', '')), ''),
          left('Uniform order sent by the learner: ' || coalesce(what, ''), 1000), pop, 'pending', null)
  returning id into req;

  perform public.insert_uniform_lines(_student_id, _lines, 'awaiting_payment', req, 'Ordered by the learner (POP uploaded)');
  return jsonb_build_object('status', 'awaiting_payment', 'request_id', req, 'total', total);
end;
$$;
revoke all on function public.place_uniform_order_with_pop(uuid, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.place_uniform_order_with_pop(uuid, jsonb, jsonb) to service_role;

notify pgrst, 'reload schema';
