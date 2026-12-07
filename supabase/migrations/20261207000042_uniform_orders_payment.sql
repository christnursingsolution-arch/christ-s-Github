-- =====================================================================
-- CNS-IMS: Uniform orders are paid first, with a POP
--   * Uniform items get colours (with a picture per colour), a course and
--     an order note (e.g. "No refunds or exchanges").
--   * An order can only be captured WITH its payment and POP. The order
--     waits as "Awaiting payment approval" until Management approves the
--     payment; then it becomes "Ordered". A rejected payment cancels it.
--   * Every order has a tracking link the learner gets by email.
--   * The Social Auxiliary Worker golf shirt (pink / green, XS–XXXL) is
--     added. Management must set its price and switch it on.
-- Run after 20261207000041.
-- =====================================================================

alter table public.uniform_items
  add column if not exists colours text[] not null default '{}',
  add column if not exists images text[] not null default '{}',
  add column if not exists order_note text,
  -- Which courses may order it: all, only the listed courses, or all except them.
  add column if not exists audience text not null default 'all' check (audience in ('all', 'only', 'except')),
  add column if not exists qualification_ids uuid[] not null default '{}',
  -- A different price for some sizes, e.g. {"XXL": 550, "XXXL": 550}.
  add column if not exists size_prices jsonb not null default '{}'::jsonb,
  -- The learner's name is printed / embroidered on it.
  add column if not exists personalised boolean not null default false;

alter table public.uniform_orders
  add column if not exists colour text,
  add column if not exists name_on_uniform text,
  add column if not exists payment_request_id uuid references public.payment_requests (id) on delete set null,
  add column if not exists track_token text not null default replace(gen_random_uuid()::text, '-', '');
create unique index if not exists uniform_orders_track_token_idx on public.uniform_orders (track_token);
create index if not exists uniform_orders_payment_idx on public.uniform_orders (payment_request_id);

alter table public.uniform_orders drop constraint if exists uniform_orders_status_check;
alter table public.uniform_orders add constraint uniform_orders_status_check
  check (status in ('awaiting_payment', 'ordered', 'ready', 'collected', 'cancelled'));

-- Pictures that Management uploads for uniform items (shown to everyone).
insert into storage.buckets (id, name, public) values ('uniform-images', 'uniform-images', true)
  on conflict (id) do update set public = true;
drop policy if exists "Uniform images: management manage" on storage.objects;
create policy "Uniform images: management manage" on storage.objects for all to authenticated
  using (bucket_id = 'uniform-images' and public.has_role(auth.uid(), 'super_admin'))
  with check (bucket_id = 'uniform-images' and public.has_role(auth.uid(), 'super_admin'));
drop policy if exists "Uniform images: everyone reads" on storage.objects;
create policy "Uniform images: everyone reads" on storage.objects for select to anon, authenticated
  using (bucket_id = 'uniform-images');

-- Price of an item in a size.
create or replace function public.uniform_item_price(_item public.uniform_items, _size text)
returns numeric
language sql
immutable
as $$
  select coalesce(nullif(_item.size_prices ->> coalesce(trim(_size), ''), '')::numeric, _item.price);
$$;

-- The learner's main course and any other active course.
create or replace function public.learner_course_ids(_student_id uuid)
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select qualification_id from public.students where id = _student_id and qualification_id is not null
  union
  select qualification_id from public.student_courses
  where student_id = _student_id and status = 'active' and qualification_id is not null;
$$;

-- May this learner order this item (by their course or courses)?
create or replace function public.uniform_item_allowed(_item public.uniform_items, _student_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select case _item.audience
    when 'all' then true
    when 'only' then exists (select 1 from public.learner_course_ids(_student_id) c where c = any (_item.qualification_ids))
    else not exists (select 1 from public.learner_course_ids(_student_id) c where c = any (_item.qualification_ids))
  end;
$$;

-- ---------------------------------------------------------------------
-- Order rules (replaces the version from 041)
-- ---------------------------------------------------------------------
create or replace function public.guard_uniform_order()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  it    public.uniform_items;
  mgmt  boolean := public.has_role(auth.uid(), 'super_admin') or auth.uid() is null;
  paid  boolean := coalesce(current_setting('cns.uniform_payment', true), '') = 'on';
begin
  if tg_op = 'INSERT' then
    if coalesce(current_setting('cns.uniform_order', true), '') <> 'on' then
      raise exception 'Uniform orders are captured with their payment on the order form.';
    end if;
    select * into it from public.uniform_items where id = new.item_id;
    if it.id is null then raise exception 'Choose a uniform item.'; end if;
    if not it.active then raise exception 'This uniform item is not available to order yet.'; end if;
    if not public.uniform_item_allowed(it, new.student_id) then
      raise exception '% is not available for this learner''s course.', it.name;
    end if;
    new.item_name  := it.name;
    new.unit_price := public.uniform_item_price(it, new.size);
    if new.unit_price <= 0 then raise exception 'Management has not set a price for this item yet.'; end if;
    if it.personalised then
      if coalesce(trim(new.name_on_uniform), '') = '' then raise exception 'Type the name to put on the uniform.'; end if;
      new.name_on_uniform := left(trim(new.name_on_uniform), 40);
    else
      new.name_on_uniform := null;
    end if;
    new.status     := case when new.status = 'ordered' then 'ordered' else 'awaiting_payment' end;
    new.ordered_by := auth.uid();
    new.track_token := replace(gen_random_uuid()::text, '-', '');
    new.ready_at := null; new.collected_at := null; new.collected_by := null;
    new.cancelled_at := null; new.cancelled_by := null; new.cancel_reason := null;
    if cardinality(it.colours) > 0 then
      if coalesce(trim(new.colour), '') = '' then raise exception 'Choose a colour for %.', it.name; end if;
      if not (trim(new.colour) = any (it.colours)) then raise exception '"%" is not a colour for %.', new.colour, it.name; end if;
      new.colour := trim(new.colour);
    else
      new.colour := null;
    end if;
  else
    if new.student_id is distinct from old.student_id or new.item_id is distinct from old.item_id
       or new.ordered_by is distinct from old.ordered_by or new.created_at is distinct from old.created_at
       or new.track_token is distinct from old.track_token or new.payment_request_id is distinct from old.payment_request_id then
      raise exception 'Cancel this order and add a new one instead.';
    end if;
    new.item_name := old.item_name;
    if new.unit_price is distinct from old.unit_price and not mgmt then
      raise exception 'Only Management can change a uniform price.';
    end if;
    if new.colour is distinct from old.colour and not mgmt and old.status not in ('awaiting_payment', 'ordered') then
      raise exception 'The colour can only be changed before the uniform is ready.';
    end if;
    if new.size is distinct from old.size and not mgmt then
      select * into it from public.uniform_items where id = new.item_id;
      if it.id is not null and public.uniform_item_price(it, new.size) <> old.unit_price then
        raise exception 'Size % has a different price. Cancel this order and capture a new one.', new.size;
      end if;
    end if;
    if new.name_on_uniform is distinct from old.name_on_uniform and old.status not in ('awaiting_payment', 'ordered') and not mgmt then
      raise exception 'The name can only be changed before the uniform is ready.';
    end if;
    if (new.size is distinct from old.size or new.quantity is distinct from old.quantity)
       and old.status not in ('awaiting_payment', 'ordered') and not mgmt then
      raise exception 'The size and quantity can only be changed before the uniform is ready.';
    end if;
    if new.quantity is distinct from old.quantity and not mgmt then
      raise exception 'The quantity was paid for. Cancel and capture a new order to change it.';
    end if;
    if old.status = 'awaiting_payment' and new.status not in ('awaiting_payment', 'cancelled') and not paid then
      raise exception 'This order is waiting for Management to approve the payment.';
    end if;
    if old.status = 'cancelled' and new.status <> 'cancelled' and not mgmt then
      raise exception 'Only Management can re-open a cancelled order.';
    end if;
    if old.status = 'collected' and new.status <> 'collected' and not mgmt then
      raise exception 'This uniform has been collected. Only Management can change that.';
    end if;
    if new.status = 'cancelled' and old.status <> 'cancelled' then
      if coalesce(trim(new.cancel_reason), '') = '' then raise exception 'Give a reason for cancelling.'; end if;
      if old.status not in ('awaiting_payment', 'ordered') and not mgmt then
        raise exception 'Only Management can cancel an order that is ready or collected.';
      end if;
      new.cancelled_at := now(); new.cancelled_by := auth.uid();
    elsif new.status <> 'cancelled' then
      new.cancelled_at := null; new.cancelled_by := null; new.cancel_reason := null;
    end if;
    if new.status in ('ready', 'collected') and old.status not in ('ready', 'collected') then
      new.ready_at := coalesce(old.ready_at, now());
    elsif new.status in ('ordered', 'awaiting_payment') then
      new.ready_at := null;
    end if;
    if new.status = 'collected' and old.status <> 'collected' then
      new.collected_at := now(); new.collected_by := auth.uid();
    elsif new.status <> 'collected' then
      new.collected_at := null; new.collected_by := null;
    end if;
  end if;

  select * into it from public.uniform_items where id = new.item_id;
  if it.id is not null and cardinality(it.sizes) > 0 then
    if coalesce(trim(new.size), '') = '' then raise exception 'Choose a size for %.', it.name; end if;
    if not (trim(new.size) = any (it.sizes)) then raise exception '"%" is not a size for %.', new.size, it.name; end if;
    new.size := trim(new.size);
  elsif it.id is not null then
    new.size := nullif(trim(coalesce(new.size, '')), '');
  end if;
  return new;
end;
$$;

-- Cancelling an order that is still waiting for payment approval also
-- withdraws that payment.
create or replace function public.uniform_order_after_cancel()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'cancelled' and old.status = 'awaiting_payment' and new.payment_request_id is not null then
    update public.payment_requests set status = 'cancelled', decided_by = auth.uid(), decided_at = now(),
      decision_note = coalesce(decision_note, 'Uniform order cancelled: ' || new.cancel_reason)
    where id = new.payment_request_id and status = 'pending';
  end if;
  return null;
end;
$$;
drop trigger if exists uniform_orders_after_cancel on public.uniform_orders;
create trigger uniform_orders_after_cancel after update of status on public.uniform_orders
  for each row execute function public.uniform_order_after_cancel();

-- When Management decides the payment, the order moves on.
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
    update public.uniform_orders set status = 'ordered'
    where payment_request_id = new.id and status = 'awaiting_payment';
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
drop trigger if exists payment_requests_uniform on public.payment_requests;
create trigger payment_requests_uniform after update of status on public.payment_requests
  for each row execute function public.uniform_payment_decided();

-- Orders are only added through place_uniform_order().
drop policy if exists "Uniform orders: admins add" on public.uniform_orders;

-- ---------------------------------------------------------------------
-- Capture an order together with its payment.
-- _payment: { amount?, payment_date, method, reference, notes, pop_path }
-- Returns { status: 'ordered' | 'awaiting_payment' | 'wrong_key' | 'locked'
--           | 'no_key_set' | 'key_required', order_id }.
-- ---------------------------------------------------------------------
create or replace function public.place_uniform_order(
  _student_id uuid, _item_id uuid, _size text, _colour text, _quantity integer,
  _notes text, _payment jsonb, _key text default null, _name_on_uniform text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  it      public.uniform_items;
  _qty    integer := greatest(coalesce(_quantity, 1), 1);
  _total  numeric;
  _label  text;
  res     jsonb;
  _order  uuid;
begin
  if not public.is_staff_admin(auth.uid()) then
    raise exception 'Only administrators can capture uniform orders';
  end if;
  select * into it from public.uniform_items where id = _item_id;
  if it.id is null then raise exception 'Choose a uniform item.'; end if;
  if not it.active then raise exception 'This uniform item is not available to order yet.'; end if;
  if not exists (select 1 from public.students where id = _student_id) then raise exception 'Learner not found'; end if;
  if not public.uniform_item_allowed(it, _student_id) then
    raise exception '% is not available for this learner''s course.', it.name;
  end if;
  if cardinality(it.sizes) > 0 and not (coalesce(trim(_size), '') = any (it.sizes)) then raise exception 'Choose a size for %.', it.name; end if;
  if cardinality(it.colours) > 0 and not (coalesce(trim(_colour), '') = any (it.colours)) then raise exception 'Choose a colour for %.', it.name; end if;
  if it.personalised and coalesce(trim(_name_on_uniform), '') = '' then raise exception 'Type the name to put on the uniform.'; end if;
  if public.uniform_item_price(it, _size) <= 0 then raise exception 'Management has not set a price for this item yet.'; end if;
  if _qty > 50 then raise exception 'Order at most 50 at a time.'; end if;
  _total := public.uniform_item_price(it, _size) * _qty;

  _label := it.name || coalesce(' – ' || nullif(trim(_colour), ''), '') || coalesce(', size ' || nullif(trim(_size), ''), '')
            || case when _qty > 1 then ' × ' || _qty else '' end;

  res := public.submit_payment(
    coalesce(_payment, '{}'::jsonb) || jsonb_build_object(
      'student_id', _student_id, 'category', 'uniform', 'amount', _total, 'application_id', null,
      'notes', trim(both ' ' from concat_ws(' · ', 'Uniform: ' || _label, nullif(trim(coalesce(_payment ->> 'notes', '')), '')))),
    _key);
  if res ->> 'status' not in ('recorded', 'pending') then
    return res;
  end if;

  perform set_config('cns.uniform_order', 'on', true);
  insert into public.uniform_orders (student_id, item_id, size, colour, quantity, notes, status, payment_request_id, name_on_uniform)
  values (_student_id, _item_id, _size, _colour, _qty, nullif(trim(coalesce(_notes, '')), ''),
          case when res ->> 'status' = 'recorded' then 'ordered' else 'awaiting_payment' end,
          (res ->> 'request_id')::uuid, _name_on_uniform)
  returning id into _order;
  perform set_config('cns.uniform_order', 'off', true);

  return jsonb_build_object('status', case when res ->> 'status' = 'recorded' then 'ordered' else 'awaiting_payment' end,
                            'order_id', _order);
end;
$$;
revoke all on function public.place_uniform_order(uuid, uuid, text, text, integer, text, jsonb, text, text) from public, anon;
grant execute on function public.place_uniform_order(uuid, uuid, text, text, integer, text, jsonb, text, text) to authenticated;

-- ---------------------------------------------------------------------
-- What a learner owes: orders still waiting for payment approval are not
-- counted yet (their payment is not counted either).
-- ---------------------------------------------------------------------
create or replace function public.uniform_account(_student_id uuid)
returns table (charged numeric, paid numeric, outstanding numeric)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not (public.is_staff_admin(auth.uid())
          or exists (select 1 from public.students s where s.id = _student_id and s.user_id = auth.uid())) then
    raise exception 'Not allowed';
  end if;
  select coalesce((select sum(o.total) from public.uniform_orders o
                   where o.student_id = _student_id and o.status not in ('cancelled', 'awaiting_payment')), 0),
         coalesce((select sum(p.amount) from public.payments p
                   where p.student_id = _student_id and p.category = 'uniform'), 0)
    into charged, paid;
  outstanding := greatest(charged - paid, 0);
  return next;
end;
$$;

-- ---------------------------------------------------------------------
-- Public order tracking (the link in the learner's email).
-- ---------------------------------------------------------------------
create or replace function public.track_uniform_order(_token text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select case when o.id is null then jsonb_build_object('found', false)
  else jsonb_build_object(
    'found', true,
    'first_name', s.first_names,
    'student_number', s.student_number,
    'item', o.item_name, 'colour', o.colour, 'name_on_uniform', o.name_on_uniform, 'size', o.size, 'quantity', o.quantity, 'total', o.total,
    'status', o.status, 'ordered_at', o.created_at, 'ready_at', o.ready_at, 'collected_at', o.collected_at,
    'cancel_reason', o.cancel_reason,
    'image', (select case when cardinality(i.images) = 0 then null
                          else coalesce(i.images[array_position(i.colours, o.colour)], i.images[1]) end
              from public.uniform_items i where i.id = o.item_id),
    'institution', st.institution_name, 'phone', st.contact_phone)
  end
  from (select 1) one
  left join public.uniform_orders o on o.track_token = _token and length(coalesce(_token, '')) >= 20
  left join public.students s on s.id = o.student_id
  left join public.institution_settings st on true;
$$;
revoke all on function public.track_uniform_order(text) from public;
grant execute on function public.track_uniform_order(text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Invoices: orders waiting for payment approval are not invoiced yet.
-- ---------------------------------------------------------------------
do $$
declare d text;
begin
  select pg_get_functiondef('public.create_invoice(uuid, text)'::regprocedure) into d;
  d := replace(d, 'o.student_id = _student_id and o.status <> ''cancelled''', 'o.student_id = _student_id and o.status not in (''cancelled'', ''awaiting_payment'')');
  if position('r.colour' in d) = 0 then
    d := replace(d, '''Uniform – '' || r.item_name ||', '''Uniform – '' || r.item_name || coalesce('' – '' || r.colour, '''') ||');
  end if;
  execute d;
end $$;

-- ---------------------------------------------------------------------
-- The uniforms from the order forms.
--   * Social Auxiliary Worker golf shirt: Social Auxiliary Worker only
--     (price still to be set by Management).
--   * Female / male scrubs (R650, name + emblem): every course EXCEPT
--     Social Auxiliary Worker.
--   * Female / male fleece jackets (R450 XS–XL, R550 XXL–XXXL, name):
--     every course.
-- ---------------------------------------------------------------------
do $$
declare
  saw  uuid[] := coalesce((select array_agg(id) from public.qualifications where title ilike '%Social Auxiliary%'), '{}');
  sz   text[] := array['XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL'];
  note text := 'No refunds or exchanges will be allowed.';
begin
  insert into public.uniform_items (name, description, sizes, colours, images, price, size_prices, active, sort_order, audience, qualification_ids, personalised, order_note)
  select v.* from (values
    ('Social Auxiliary Worker golf shirt', 'Golf shirt with the academy emblem. For females and males.', sz,
      array['Pink', 'Green'], array['/uniforms/saw-shirt-pink.jpg', '/uniforms/saw-shirt-green.jpg'],
      0::numeric, '{}'::jsonb, false, 1, 'only', saw, false, 'This uniform is for Females & Males. Kindly indicate your size and colour when ordering. ' || note),
    ('Female scrubs', 'Berry scrub top and pants with your name and the school emblem. 2026 academic year.', sz,
      '{}'::text[], array['/uniforms/scrubs-female.jpg'],
      650::numeric, '{}'::jsonb, true, 2, 'except', saw, true, 'This is for the female uniform. Kindly indicate your size when ordering. ' || note),
    ('Male scrubs', 'Green scrub top and pants with your name and the school emblem. 2026 academic year.', sz,
      '{}'::text[], array['/uniforms/scrubs-male.jpg'],
      650::numeric, '{}'::jsonb, true, 3, 'except', saw, true, 'This is for the male uniform. Kindly indicate your size when ordering. ' || note),
    ('Female jacket', 'Grey fleece jacket with your name. 2026 academic year.', sz,
      '{}'::text[], array['/uniforms/jacket-female.jpg'],
      450::numeric, '{"XXL": 550, "XXXL": 550}'::jsonb, true, 4, 'all', '{}'::uuid[], true, 'R450 for XS to XL and R550 for XXL to XXXL. Kindly indicate your size when ordering. ' || note),
    ('Male jacket', 'Grey fleece jacket with your name. 2026 academic year.', sz,
      '{}'::text[], array['/uniforms/jacket-male.jpg'],
      450::numeric, '{"XXL": 550, "XXXL": 550}'::jsonb, true, 5, 'all', '{}'::uuid[], true, 'R450 for XS to XL and R550 for XXL to XXXL. Kindly indicate your size when ordering. ' || note)
  ) as v(name, description, sizes, colours, images, price, size_prices, active, sort_order, audience, qualification_ids, personalised, order_note)
  where not exists (select 1 from public.uniform_items u where u.name = v.name);
end $$;

notify pgrst, 'reload schema';
