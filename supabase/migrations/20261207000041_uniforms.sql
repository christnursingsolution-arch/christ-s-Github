-- =====================================================================
-- CNS-IMS: Uniforms
--   * Management sets the uniform items, their sizes and prices.
--   * Administrators (and Management) take orders for learners, record the
--     size and quantity, and mark orders ready / collected.
--   * An order's price is added to what the learner owes. Uniform payments
--     are recorded as payments with type "Uniform" (POP + Management
--     approval, as for all payments) and reduce that amount.
--   * Uniform orders appear on the learner's invoice and in their portal.
-- Run after 20261207000040.
-- =====================================================================

create table if not exists public.uniform_items (
  id           uuid primary key default gen_random_uuid(),
  name         text not null check (length(trim(name)) > 0),
  description  text,
  sizes        text[] not null default '{}',
  price        numeric(10,2) not null default 0 check (price >= 0),
  active       boolean not null default true,
  sort_order   integer not null default 0,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

drop trigger if exists uniform_items_updated_at on public.uniform_items;
create trigger uniform_items_updated_at before update on public.uniform_items
  for each row execute function public.set_updated_at();

create table if not exists public.uniform_orders (
  id             uuid primary key default gen_random_uuid(),
  student_id     uuid not null references public.students (id) on delete cascade,
  item_id        uuid references public.uniform_items (id) on delete set null,
  item_name      text not null default '',
  size           text,
  quantity       integer not null default 1 check (quantity between 1 and 50),
  unit_price     numeric(10,2) not null default 0 check (unit_price >= 0),
  total          numeric(10,2) generated always as (quantity * unit_price) stored,
  status         text not null default 'ordered' check (status in ('ordered', 'ready', 'collected', 'cancelled')),
  notes          text,
  ordered_by     uuid references auth.users (id) on delete set null default auth.uid(),
  created_at     timestamptz not null default now(),
  ready_at       timestamptz,
  collected_at   timestamptz,
  collected_by   uuid references auth.users (id) on delete set null,
  cancelled_at   timestamptz,
  cancelled_by   uuid references auth.users (id) on delete set null,
  cancel_reason  text
);
create index if not exists uniform_orders_student_idx on public.uniform_orders (student_id);
create index if not exists uniform_orders_status_idx on public.uniform_orders (status);

-- ---------------------------------------------------------------------
-- Rules for orders: the price always comes from the item list, sizes must
-- be one of the item's sizes, and only Management can change a price,
-- undo a collection or re-open a cancelled order.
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
begin
  if tg_op = 'INSERT' then
    select * into it from public.uniform_items where id = new.item_id;
    if it.id is null then raise exception 'Choose a uniform item.'; end if;
    if not it.active then raise exception 'This uniform item is no longer available.'; end if;
    new.item_name  := it.name;
    new.unit_price := it.price;
    new.status     := 'ordered';
    new.ordered_by := auth.uid();
    new.ready_at := null; new.collected_at := null; new.collected_by := null;
    new.cancelled_at := null; new.cancelled_by := null; new.cancel_reason := null;
  else
    if new.student_id is distinct from old.student_id or new.item_id is distinct from old.item_id
       or new.ordered_by is distinct from old.ordered_by or new.created_at is distinct from old.created_at then
      raise exception 'Cancel this order and add a new one instead.';
    end if;
    new.item_name := old.item_name;
    if new.unit_price is distinct from old.unit_price and not mgmt then
      raise exception 'Only Management can change a uniform price.';
    end if;
    if (new.size is distinct from old.size or new.quantity is distinct from old.quantity)
       and old.status <> 'ordered' and not mgmt then
      raise exception 'The size and quantity can only be changed while the order is still "Ordered".';
    end if;
    if old.status = 'cancelled' and new.status <> 'cancelled' and not mgmt then
      raise exception 'Only Management can re-open a cancelled order.';
    end if;
    if old.status = 'collected' and new.status <> 'collected' and not mgmt then
      raise exception 'This uniform has been collected. Only Management can change that.';
    end if;
    if new.status = 'cancelled' and old.status <> 'cancelled' then
      if coalesce(trim(new.cancel_reason), '') = '' then raise exception 'Give a reason for cancelling.'; end if;
      new.cancelled_at := now(); new.cancelled_by := auth.uid();
    elsif new.status <> 'cancelled' then
      new.cancelled_at := null; new.cancelled_by := null; new.cancel_reason := null;
    end if;
    if new.status in ('ready', 'collected') and old.status not in ('ready', 'collected') then
      new.ready_at := coalesce(old.ready_at, now());
    elsif new.status = 'ordered' then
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

drop trigger if exists uniform_orders_guard on public.uniform_orders;
create trigger uniform_orders_guard before insert or update on public.uniform_orders
  for each row execute function public.guard_uniform_order();

-- ---------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------
alter table public.uniform_items enable row level security;
alter table public.uniform_orders enable row level security;

drop policy if exists "Uniform items: signed-in read" on public.uniform_items;
create policy "Uniform items: signed-in read" on public.uniform_items for select to authenticated using (true);
drop policy if exists "Uniform items: management manage" on public.uniform_items;
create policy "Uniform items: management manage" on public.uniform_items for all to authenticated
  using (public.has_role(auth.uid(), 'super_admin')) with check (public.has_role(auth.uid(), 'super_admin'));

drop policy if exists "Uniform orders: admins read" on public.uniform_orders;
create policy "Uniform orders: admins read" on public.uniform_orders for select to authenticated
  using (public.is_staff_admin(auth.uid()));
drop policy if exists "Uniform orders: admins add" on public.uniform_orders;
create policy "Uniform orders: admins add" on public.uniform_orders for insert to authenticated
  with check (public.is_staff_admin(auth.uid()));
drop policy if exists "Uniform orders: admins update" on public.uniform_orders;
create policy "Uniform orders: admins update" on public.uniform_orders for update to authenticated
  using (public.is_staff_admin(auth.uid())) with check (public.is_staff_admin(auth.uid()));
drop policy if exists "Uniform orders: management delete" on public.uniform_orders;
create policy "Uniform orders: management delete" on public.uniform_orders for delete to authenticated
  using (public.has_role(auth.uid(), 'super_admin'));
drop policy if exists "Uniform orders: learner reads own" on public.uniform_orders;
create policy "Uniform orders: learner reads own" on public.uniform_orders for select to authenticated
  using (exists (select 1 from public.students s where s.id = student_id and s.user_id = auth.uid()));

grant select, insert, update, delete on public.uniform_items, public.uniform_orders to authenticated;

-- ---------------------------------------------------------------------
-- What a learner owes for uniforms.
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
                   where o.student_id = _student_id and o.status <> 'cancelled'), 0),
         coalesce((select sum(p.amount) from public.payments p
                   where p.student_id = _student_id and p.category = 'uniform'), 0)
    into charged, paid;
  outstanding := greatest(charged - paid, 0);
  return next;
end;
$$;

revoke all on function public.uniform_account(uuid) from public;
grant execute on function public.uniform_account(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Invoices now include uniform orders and uniform payments. A learner
-- with uniforms but no tuition plan can also be invoiced.
-- ---------------------------------------------------------------------
create or replace function public.create_invoice(_student_id uuid, _notes text default null)
returns public.invoices
language plpgsql
security definer
set search_path = public
as $$
declare
  s        public.students;
  q        public.qualifications;
  p        public.student_fee_plans;
  r        record;
  _lines   jsonb := '[]'::jsonb;
  _charges numeric := 0;
  _paid    numeric := 0;
  _pay_by  date;
  _upaid   numeric;
  inv      public.invoices;
begin
  if not public.is_staff_admin(auth.uid()) then
    raise exception 'Only administrators can create invoices';
  end if;

  select * into s from public.students where id = _student_id;
  if s.id is null then raise exception 'Learner not found'; end if;
  select * into p from public.student_fee_plans where student_id = _student_id;
  if p.id is null and not exists (select 1 from public.uniform_orders o where o.student_id = _student_id and o.status <> 'cancelled') then
    raise exception 'This learner has no payment plan yet. Set one up under Tuition fees first.';
  end if;
  select * into q from public.qualifications where id = s.qualification_id;

  if p.id is not null then
    for r in select * from public.student_fee_schedule(_student_id) order by instalment loop
      -- Include every month whose payment window has opened (and a full-fee plan always).
      if r.window_opens <= current_date or p.plan = 'full' then
        _lines := _lines || jsonb_build_object(
          'description', case when p.plan = 'full'
            then 'Full tuition fee' || coalesce(' – ' || q.title, '')
            else 'Tuition fee – month ' || r.instalment || ' (pay ' || to_char(r.window_opens, 'DD Mon YYYY') || ' – ' || to_char(r.due_date, 'DD Mon YYYY') || ')' end,
          'amount', r.amount);
        _charges := _charges + r.amount;
        if r.penalty > 0 then
          _lines := _lines || jsonb_build_object(
            'description', 'Late payment fee – month ' || r.instalment || ' (not paid in full by ' || to_char(r.due_date, 'DD Mon YYYY') || ')',
            'amount', r.penalty);
          _charges := _charges + r.penalty;
        end if;
        _paid := _paid + r.paid;
        if r.balance > 0 then _pay_by := r.due_date; end if;  -- latest month still owing
      end if;
    end loop;
  end if;

  for r in select * from public.uniform_orders o where o.student_id = _student_id and o.status <> 'cancelled' order by o.created_at loop
    _lines := _lines || jsonb_build_object(
      'description', 'Uniform – ' || r.item_name || coalesce(' (size ' || r.size || ')', '') || case when r.quantity > 1 then ' × ' || r.quantity else '' end,
      'amount', r.total);
    _charges := _charges + r.total;
  end loop;
  select coalesce(sum(amount), 0) into _upaid from public.payments where student_id = _student_id and category = 'uniform';
  _paid := _paid + _upaid;

  if _lines = '[]'::jsonb then
    raise exception 'Nothing to invoice yet: the first payment window has not opened.';
  end if;

  insert into public.invoices (invoice_number, student_id, student_snapshot, pay_by_date, lines, total_charges, total_paid, amount_due, notes)
  values ('', s.id,
    jsonb_build_object(
      'student_number', s.student_number, 'first_names', s.first_names, 'surname', s.surname,
      'id_number', s.id_number, 'phone', s.phone, 'email', s.email,
      'address', concat_ws(', ', nullif(s.address_line1, ''), nullif(s.address_line2, ''), nullif(s.city, ''), nullif(s.province, ''), nullif(s.postal_code, '')),
      'course', q.title, 'plan', p.plan),
    case when _charges - _paid > 0 then greatest(coalesce(_pay_by, current_date), current_date) end,
    _lines, _charges, _paid, greatest(_charges - _paid, 0), nullif(trim(coalesce(_notes, '')), ''))
  returning * into inv;
  return inv;
end;
$$;

revoke all on function public.create_invoice(uuid, text) from public;
grant execute on function public.create_invoice(uuid, text) to authenticated;

notify pgrst, 'reload schema';
