-- =====================================================================
-- CNS-IMS update 086: learners order AND pay for their uniform online
--   * PayFast can now take uniform payments (kind 'uniform').
--   * The learner chooses the uniform, colour and size on the portal
--     (My Home -> My Uniform) and pays with PayFast. When PayFast confirms
--     the payment, the order is created as "Ordered" automatically and the
--     payment shows under Finance (category Uniform).
--   * The learner follows the order on the same page.
-- Safe to run more than once. Run after 20261212000085.
-- =====================================================================

alter table public.payfast_payments drop constraint if exists payfast_payments_kind_check;
alter table public.payfast_payments add constraint payfast_payments_kind_check
  check (kind in ('registration_fee', 'tuition', 'uniform'));

alter table public.payfast_payments
  add column if not exists details jsonb,
  add column if not exists uniform_order_id uuid references public.uniform_orders (id) on delete set null;

-- What a uniform order costs, after checking every rule the order form checks.
-- Used by the online payment before the learner goes to PayFast.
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
begin
  select * into it from public.uniform_items where id = _item_id;
  if it.id is null then raise exception 'Choose a uniform item.'; end if;
  if not it.active then raise exception 'This uniform item is not available to order yet.'; end if;
  if not public.uniform_item_allowed(it, _student_id) then
    raise exception '% is not available for your course.', it.name;
  end if;
  if cardinality(it.sizes) > 0 and not (coalesce(trim(_size), '') = any (it.sizes)) then
    raise exception 'Choose a size for %.', it.name;
  end if;
  if cardinality(it.colours) > 0 and not (coalesce(trim(_colour), '') = any (it.colours)) then
    raise exception 'Choose a colour for %.', it.name;
  end if;
  if it.personalised and coalesce(trim(_name_on_uniform), '') = '' then
    raise exception 'Type the name to put on the uniform.';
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

-- PayFast confirmed a uniform payment: create the order (already paid).
create or replace function public.record_payfast_uniform_order(_pf uuid)
returns table (order_id uuid, track_token text)
language plpgsql
security definer
set search_path = public
as $$
declare
  rec public.payfast_payments;
  d jsonb;
  o public.uniform_orders;
begin
  select * into rec from public.payfast_payments where id = _pf for update;
  if rec.id is null or rec.kind <> 'uniform' then raise exception 'Not a uniform payment'; end if;
  if rec.uniform_order_id is not null then
    return query select u.id, u.track_token from public.uniform_orders u where u.id = rec.uniform_order_id;
    return;
  end if;
  d := coalesce(rec.details, '{}'::jsonb);
  perform set_config('cns.uniform_order', 'on', true);
  insert into public.uniform_orders (student_id, item_id, size, colour, quantity, name_on_uniform, status, notes)
  values (rec.student_id, (d ->> 'item_id')::uuid, nullif(d ->> 'size', ''), nullif(d ->> 'colour', ''),
          coalesce((d ->> 'quantity')::int, 1), nullif(d ->> 'name_on_uniform', ''), 'ordered',
          'Paid online with PayFast')
  returning * into o;
  perform set_config('cns.uniform_order', 'off', true);
  update public.payfast_payments set uniform_order_id = o.id where id = rec.id;
  return query select o.id, o.track_token;
end;
$$;
revoke all on function public.record_payfast_uniform_order(uuid) from public, anon, authenticated;
grant execute on function public.record_payfast_uniform_order(uuid) to service_role;

notify pgrst, 'reload schema';
