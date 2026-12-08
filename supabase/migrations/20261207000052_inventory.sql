-- =====================================================================
-- CNS-IMS · Migration 052 – Inventory
--   * Stores (the main store, and a second store that opens later).
--   * Items: learning materials, practical equipment, consumables and
--     uniform stock. Equipment can be tracked one by one (asset numbers).
--   * Administrators hand items out to learners and staff, take them back,
--     record consumables used and report items lost or damaged.
--   * Management buys stock in, moves it between stores, counts it
--     (stock-take), writes it off and approves charges to learners for
--     lost or damaged items (with the management security code).
--   * Approved charges are added to the learner's next invoice.
-- Run after 051. Safe to run more than once.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------
create table if not exists public.inventory_stores (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (length(trim(name)) > 0),
  address     text,
  is_open     boolean not null default true,
  sort_order  integer not null default 0,
  created_at  timestamptz not null default now()
);

insert into public.inventory_stores (name, address, is_open, sort_order)
select 'Main store', '16 Market Street, Kimberley', true, 0
where not exists (select 1 from public.inventory_stores);
insert into public.inventory_stores (name, address, is_open, sort_order)
select 'Second store', null, false, 1
where (select count(*) from public.inventory_stores) = 1;

create table if not exists public.inventory_items (
  id                 uuid primary key default gen_random_uuid(),
  name               text not null check (length(trim(name)) > 0),
  category           text not null check (category in ('learning_material', 'equipment', 'consumable', 'uniform')),
  unit               text not null default 'each',
  track_each         boolean not null default false,   -- equipment with its own asset number
  returnable         boolean not null default true,    -- must come back (books on loan, equipment)
  replacement_price  numeric(10,2) not null default 0 check (replacement_price >= 0),
  reorder_level      integer not null default 0 check (reorder_level >= 0),
  qualification_id   uuid references public.qualifications (id) on delete set null,
  uniform_item_id    uuid references public.uniform_items (id) on delete set null,
  uniform_size       text,
  notes              text,
  active             boolean not null default true,
  created_at         timestamptz not null default now()
);
create index if not exists inventory_items_category_idx on public.inventory_items (category, name);

create table if not exists public.inventory_stock (
  item_id   uuid not null references public.inventory_items (id) on delete cascade,
  store_id  uuid not null references public.inventory_stores (id) on delete cascade,
  quantity  integer not null default 0,
  primary key (item_id, store_id)
);

create table if not exists public.inventory_assets (
  id             uuid primary key default gen_random_uuid(),
  item_id        uuid not null references public.inventory_items (id) on delete cascade,
  asset_number   text not null unique,
  serial_number  text,
  store_id       uuid references public.inventory_stores (id) on delete set null,
  status         text not null default 'in_store' check (status in ('in_store', 'out', 'repair', 'lost', 'written_off')),
  notes          text,
  created_at     timestamptz not null default now()
);
create index if not exists inventory_assets_item_idx on public.inventory_assets (item_id, status);

create table if not exists public.inventory_loans (
  id           uuid primary key default gen_random_uuid(),
  item_id      uuid not null references public.inventory_items (id) on delete cascade,
  asset_id     uuid references public.inventory_assets (id) on delete set null,
  store_id     uuid references public.inventory_stores (id) on delete set null,
  student_id   uuid references public.students (id) on delete set null,
  staff_id     uuid references auth.users (id) on delete set null,
  quantity     integer not null default 1 check (quantity > 0),
  status       text not null default 'out' check (status in ('out', 'kept', 'returned', 'lost', 'damaged')),
  due_back     date,
  note         text,
  issued_by    uuid references auth.users (id) on delete set null default auth.uid(),
  issued_at    timestamptz not null default now(),
  closed_by    uuid references auth.users (id) on delete set null,
  closed_at    timestamptz,
  close_note   text,
  check (student_id is not null or staff_id is not null)
);
create index if not exists inventory_loans_student_idx on public.inventory_loans (student_id, status);
create index if not exists inventory_loans_status_idx on public.inventory_loans (status, issued_at desc);

create table if not exists public.inventory_movements (
  id          uuid primary key default gen_random_uuid(),
  item_id     uuid not null references public.inventory_items (id) on delete cascade,
  asset_id    uuid references public.inventory_assets (id) on delete set null,
  store_id    uuid references public.inventory_stores (id) on delete set null,
  kind        text not null check (kind in ('receive', 'issue', 'return', 'use', 'transfer_out', 'transfer_in', 'count', 'write_off', 'lost', 'damaged')),
  change      integer not null default 0,     -- + into the store, - out of the store
  unit_cost   numeric(10,2),
  loan_id     uuid references public.inventory_loans (id) on delete set null,
  student_id  uuid references public.students (id) on delete set null,
  staff_id    uuid references auth.users (id) on delete set null,
  note        text,
  done_by     uuid references auth.users (id) on delete set null default auth.uid(),
  done_at     timestamptz not null default now()
);
create index if not exists inventory_movements_item_idx on public.inventory_movements (item_id, done_at desc);
create index if not exists inventory_movements_when_idx on public.inventory_movements (done_at desc);

create table if not exists public.inventory_charges (
  id             uuid primary key default gen_random_uuid(),
  student_id     uuid not null references public.students (id) on delete cascade,
  loan_id        uuid references public.inventory_loans (id) on delete set null,
  item_id        uuid references public.inventory_items (id) on delete set null,
  description    text not null,
  amount         numeric(10,2) not null check (amount >= 0),
  status         text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  requested_by   uuid references auth.users (id) on delete set null default auth.uid(),
  requested_at   timestamptz not null default now(),
  decided_by     uuid references auth.users (id) on delete set null,
  decided_at     timestamptz,
  decision_note  text
);
create index if not exists inventory_charges_student_idx on public.inventory_charges (student_id, status);

-- ---------------------------------------------------------------------
-- Who can see what. All stock changes go through the functions below.
-- ---------------------------------------------------------------------
alter table public.inventory_stores    enable row level security;
alter table public.inventory_items     enable row level security;
alter table public.inventory_stock     enable row level security;
alter table public.inventory_assets    enable row level security;
alter table public.inventory_loans     enable row level security;
alter table public.inventory_movements enable row level security;
alter table public.inventory_charges   enable row level security;

do $$
declare t text;
begin
  foreach t in array array['inventory_stores', 'inventory_items', 'inventory_stock', 'inventory_assets',
                           'inventory_loans', 'inventory_movements', 'inventory_charges'] loop
    execute format('drop policy if exists "Inventory: staff admins read" on public.%I', t);
    execute format('create policy "Inventory: staff admins read" on public.%I for select to authenticated using (public.is_staff_admin(auth.uid()))', t);
  end loop;
end $$;

-- Management sets up stores and items.
drop policy if exists "Inventory: management stores" on public.inventory_stores;
create policy "Inventory: management stores" on public.inventory_stores for all to authenticated
  using (public.has_role(auth.uid(), 'super_admin')) with check (public.has_role(auth.uid(), 'super_admin'));
drop policy if exists "Inventory: management items" on public.inventory_items;
create policy "Inventory: management items" on public.inventory_items for all to authenticated
  using (public.has_role(auth.uid(), 'super_admin')) with check (public.has_role(auth.uid(), 'super_admin'));

-- A learner sees what they have received.
drop policy if exists "Inventory: learner own loans" on public.inventory_loans;
create policy "Inventory: learner own loans" on public.inventory_loans for select to authenticated
  using (exists (select 1 from public.students s where s.id = student_id and s.user_id = auth.uid()));
drop policy if exists "Inventory: learner own items" on public.inventory_items;
create policy "Inventory: learner own items" on public.inventory_items for select to authenticated
  using (exists (select 1 from public.inventory_loans l join public.students s on s.id = l.student_id
                 where l.item_id = inventory_items.id and s.user_id = auth.uid()));

grant select on public.inventory_stores, public.inventory_items, public.inventory_stock, public.inventory_assets,
  public.inventory_loans, public.inventory_movements, public.inventory_charges to authenticated;
grant insert, update, delete on public.inventory_stores, public.inventory_items to authenticated;

-- ---------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------
create or replace function public.inv_require_admin()
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_staff_admin(auth.uid()) then raise exception 'Only administrators and Management can do this'; end if;
end; $$;

create or replace function public.inv_require_management(_key text)
returns text language plpgsql security definer set search_path = public as $$
declare _check text;
begin
  if not public.has_role(auth.uid(), 'super_admin') then raise exception 'Only Management can do this'; end if;
  if coalesce(_key, '') = '' then return 'key_required'; end if;
  _check := public.check_management_key(_key);
  if _check = 'not_set' then return 'no_key_set'; end if;
  if _check in ('locked', 'wrong') then return case when _check = 'wrong' then 'wrong_key' else 'locked' end; end if;
  return 'ok';
end; $$;

create or replace function public.inv_change_stock(_item uuid, _store uuid, _change integer)
returns integer language plpgsql security definer set search_path = public as $$
declare _q integer;
begin
  insert into public.inventory_stock (item_id, store_id, quantity) values (_item, _store, _change)
  on conflict (item_id, store_id) do update set quantity = public.inventory_stock.quantity + excluded.quantity
  returning quantity into _q;
  return _q;
end; $$;

create or replace function public.inv_on_hand(_item uuid, _store uuid)
returns integer language sql stable security definer set search_path = public as $$
  select coalesce((select quantity from public.inventory_stock where item_id = _item and store_id = _store), 0);
$$;

create or replace function public.inv_low_stock_check(_item uuid)
returns void language plpgsql security definer set search_path = public as $$
declare it public.inventory_items; _total integer;
begin
  select * into it from public.inventory_items where id = _item;
  if it.reorder_level <= 0 then return; end if;
  select coalesce(sum(quantity), 0) into _total from public.inventory_stock where item_id = _item;
  if _total <= it.reorder_level then
    begin
      delete from public.notifications where category = 'inventory' and ref_id = _item and read_at is null;
      perform public.notify_roles(array['super_admin']::public.app_role[], 'inventory',
        'Low stock: ' || it.name, 'Only ' || _total || ' ' || it.unit || ' left (re-order at ' || it.reorder_level || ').',
        '/inventory', _item);
    exception when others then null;
    end;
  end if;
end; $$;

revoke all on function public.inv_require_admin() from public, anon;
revoke all on function public.inv_require_management(text) from public, anon;
revoke all on function public.inv_change_stock(uuid, uuid, integer) from public, anon, authenticated;
revoke all on function public.inv_on_hand(uuid, uuid) from public, anon;
revoke all on function public.inv_low_stock_check(uuid) from public, anon, authenticated;
grant execute on function public.inv_on_hand(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Management: stock bought in (with asset numbers for equipment)
-- ---------------------------------------------------------------------
create or replace function public.inv_receive(_item uuid, _store uuid, _quantity integer,
  _unit_cost numeric default null, _note text default null, _asset_numbers text[] default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare it public.inventory_items; _n text; _count integer := 0; _aid uuid;
begin
  if not public.has_role(auth.uid(), 'super_admin') then raise exception 'Only Management can add stock'; end if;
  select * into it from public.inventory_items where id = _item;
  if it.id is null then raise exception 'Item not found'; end if;
  if not exists (select 1 from public.inventory_stores where id = _store) then raise exception 'Choose a store'; end if;
  if it.track_each then
    if coalesce(array_length(_asset_numbers, 1), 0) = 0 then raise exception 'Type the asset number of each %', it.name; end if;
    foreach _n in array _asset_numbers loop
      _n := upper(trim(_n));
      continue when _n = '';
      if exists (select 1 from public.inventory_assets where asset_number = _n) then raise exception 'Asset number % is already used', _n; end if;
      insert into public.inventory_assets (item_id, asset_number, store_id) values (_item, _n, _store) returning id into _aid;
      insert into public.inventory_movements (item_id, asset_id, store_id, kind, change, unit_cost, note)
      values (_item, _aid, _store, 'receive', 1, _unit_cost, nullif(trim(coalesce(_note, '')), ''));
      _count := _count + 1;
    end loop;
  else
    if coalesce(_quantity, 0) <= 0 then raise exception 'Enter how many came in'; end if;
    _count := _quantity;
    insert into public.inventory_movements (item_id, store_id, kind, change, unit_cost, note)
    values (_item, _store, 'receive', _count, _unit_cost, nullif(trim(coalesce(_note, '')), ''));
  end if;
  perform public.inv_change_stock(_item, _store, _count);
  return jsonb_build_object('status', 'done', 'added', _count);
end; $$;

-- ---------------------------------------------------------------------
-- Administrators: hand out, use, take back, report lost / damaged
-- ---------------------------------------------------------------------
create or replace function public.inv_issue(_item uuid, _store uuid, _quantity integer default 1,
  _student uuid default null, _staff uuid default null, _asset uuid default null,
  _due_back date default null, _keep boolean default null, _note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare it public.inventory_items; st public.inventory_stores; a public.inventory_assets; _loan uuid; _status text;
begin
  perform public.inv_require_admin();
  select * into it from public.inventory_items where id = _item;
  if it.id is null or not it.active then raise exception 'This item is not available'; end if;
  select * into st from public.inventory_stores where id = _store;
  if st.id is null then raise exception 'Choose a store'; end if;
  if not st.is_open then raise exception '% is not open yet', st.name; end if;
  if (_student is null) = (_staff is null) then raise exception 'Choose the learner or staff member who receives it'; end if;
  if _staff is not null and not exists (select 1 from public.user_roles where user_id = _staff) then raise exception 'Staff member not found'; end if;
  if it.category = 'consumable' and _student is null and _staff is null then raise exception 'Use "Record use" for consumables'; end if;

  if it.track_each then
    select * into a from public.inventory_assets where id = _asset and item_id = _item for update;
    if a.id is null then raise exception 'Choose which % (asset number)', it.name; end if;
    if a.status <> 'in_store' or a.store_id is distinct from _store then raise exception '% is not in %', a.asset_number, st.name; end if;
    _quantity := 1;
    update public.inventory_assets set status = 'out' where id = a.id;
  else
    if coalesce(_quantity, 0) <= 0 then raise exception 'Enter how many'; end if;
    if public.inv_on_hand(_item, _store) < _quantity then
      raise exception 'Only % % of % in %', public.inv_on_hand(_item, _store), it.unit, it.name, st.name;
    end if;
  end if;

  _status := case when coalesce(_keep, not it.returnable) then 'kept' else 'out' end;
  insert into public.inventory_loans (item_id, asset_id, store_id, student_id, staff_id, quantity, status, due_back, note)
  values (_item, a.id, _store, _student, _staff, _quantity, _status,
          case when _status = 'out' then _due_back end, nullif(trim(coalesce(_note, '')), ''))
  returning id into _loan;
  insert into public.inventory_movements (item_id, asset_id, store_id, kind, change, loan_id, student_id, staff_id, note)
  values (_item, a.id, _store, 'issue', -_quantity, _loan, _student, _staff, nullif(trim(coalesce(_note, '')), ''));
  perform public.inv_change_stock(_item, _store, -_quantity);
  perform public.inv_low_stock_check(_item);
  return jsonb_build_object('status', 'done', 'loan_id', _loan);
end; $$;

create or replace function public.inv_use(_item uuid, _store uuid, _quantity integer, _note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare it public.inventory_items; st public.inventory_stores;
begin
  perform public.inv_require_admin();
  select * into it from public.inventory_items where id = _item;
  select * into st from public.inventory_stores where id = _store;
  if it.id is null or st.id is null then raise exception 'Choose the item and the store'; end if;
  if it.category <> 'consumable' then raise exception 'Only consumables can be recorded as used'; end if;
  if coalesce(_quantity, 0) <= 0 then raise exception 'Enter how many were used'; end if;
  if public.inv_on_hand(_item, _store) < _quantity then
    raise exception 'Only % % of % in %', public.inv_on_hand(_item, _store), it.unit, it.name, st.name;
  end if;
  if coalesce(trim(_note), '') = '' then raise exception 'Say what it was used for'; end if;
  insert into public.inventory_movements (item_id, store_id, kind, change, note) values (_item, _store, 'use', -_quantity, trim(_note));
  perform public.inv_change_stock(_item, _store, -_quantity);
  perform public.inv_low_stock_check(_item);
  return jsonb_build_object('status', 'done');
end; $$;

-- _outcome: 'returned' (back in the store), 'damaged' or 'lost'.
-- For a learner, damaged / lost can send a charge to Management.
create or replace function public.inv_close_loan(_loan uuid, _outcome text, _note text default null, _charge boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare l public.inventory_loans; it public.inventory_items; _who text; _charge_id uuid;
begin
  perform public.inv_require_admin();
  select * into l from public.inventory_loans where id = _loan for update;
  if l.id is null then raise exception 'Not found'; end if;
  if l.status not in ('out', 'kept') then raise exception 'This has already been closed'; end if;
  if _outcome not in ('returned', 'damaged', 'lost') then raise exception 'Unknown outcome'; end if;
  if _outcome = 'returned' and l.status = 'kept' then raise exception 'This was given to keep – it does not come back'; end if;
  if _outcome <> 'returned' and coalesce(trim(_note), '') = '' then raise exception 'Say what happened'; end if;
  select * into it from public.inventory_items where id = l.item_id;

  update public.inventory_loans set status = _outcome, closed_by = auth.uid(), closed_at = now(),
    close_note = nullif(trim(coalesce(_note, '')), '') where id = l.id;

  if _outcome = 'returned' then
    perform public.inv_change_stock(l.item_id, l.store_id, l.quantity);
    if l.asset_id is not null then update public.inventory_assets set status = 'in_store', store_id = l.store_id where id = l.asset_id; end if;
  elsif l.asset_id is not null then
    update public.inventory_assets set status = case when _outcome = 'lost' then 'lost' else 'repair' end where id = l.asset_id;
  end if;
  insert into public.inventory_movements (item_id, asset_id, store_id, kind, change, loan_id, student_id, staff_id, note)
  values (l.item_id, l.asset_id, l.store_id, case when _outcome = 'returned' then 'return' else _outcome end,
          case when _outcome = 'returned' then l.quantity else 0 end, l.id, l.student_id, l.staff_id,
          nullif(trim(coalesce(_note, '')), ''));

  if _charge and _outcome <> 'returned' and l.student_id is not null then
    insert into public.inventory_charges (student_id, loan_id, item_id, description, amount)
    values (l.student_id, l.id, l.item_id,
            initcap(_outcome) || ' item – ' || it.name || case when l.quantity > 1 then ' × ' || l.quantity else '' end,
            it.replacement_price * l.quantity)
    returning id into _charge_id;
    select concat_ws(' ', first_names, surname) || ' (' || student_number || ')' into _who from public.students where id = l.student_id;
    begin
      perform public.notify_roles(array['super_admin']::public.app_role[], 'approval',
        'Charge to approve: ' || initcap(_outcome) || ' ' || it.name || ' – ' || coalesce(_who, 'learner'),
        'Replacement price ' || to_char(it.replacement_price * l.quantity, 'FM999G990D00') || ' · ' || trim(_note),
        '/inventory?tab=charges', _charge_id);
    exception when others then null;
    end;
  end if;
  return jsonb_build_object('status', 'done', 'charge_id', _charge_id);
end; $$;

-- ---------------------------------------------------------------------
-- Management (with the security code)
-- ---------------------------------------------------------------------
create or replace function public.inv_decide_charge(_charge uuid, _decision text, _amount numeric default null, _note text default null, _key text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c public.inventory_charges; _ok text;
begin
  if _decision = 'cancel' then
    perform public.inv_require_admin();
    update public.inventory_charges set status = 'cancelled', decided_by = auth.uid(), decided_at = now(),
      decision_note = nullif(trim(coalesce(_note, '')), '')
    where id = _charge and status = 'pending' and (requested_by = auth.uid() or public.has_role(auth.uid(), 'super_admin'));
    if not found then raise exception 'Only the person who sent it can cancel this charge'; end if;
    perform public.close_notifications(_charge);
    return jsonb_build_object('status', 'done');
  end if;
  _ok := public.inv_require_management(_key);
  if _ok <> 'ok' then return jsonb_build_object('status', _ok); end if;
  select * into c from public.inventory_charges where id = _charge for update;
  if c.id is null then raise exception 'Charge not found'; end if;
  if c.status <> 'pending' then raise exception 'This charge has already been handled'; end if;
  if _decision not in ('approve', 'reject') then raise exception 'Unknown decision'; end if;
  if _decision = 'reject' and coalesce(trim(_note), '') = '' then raise exception 'Please say why the charge is rejected'; end if;
  if _amount is not null and _amount < 0 then raise exception 'The amount cannot be negative'; end if;
  update public.inventory_charges set
    status = case when _decision = 'approve' then 'approved' else 'rejected' end,
    amount = coalesce(_amount, amount),
    decided_by = auth.uid(), decided_at = now(), decision_note = nullif(trim(coalesce(_note, '')), '')
  where id = c.id;
  begin
    perform public.close_notifications(c.id);
    perform public.notify_user(c.requested_by, 'decision',
      'Management ' || case when _decision = 'approve' then 'approved' else 'rejected' end || ': ' || c.description,
      nullif(trim(coalesce(_note, '')), ''), '/students/' || c.student_id, null);
  exception when others then null;
  end;
  return jsonb_build_object('status', 'done');
end; $$;

create or replace function public.inv_transfer(_item uuid, _from uuid, _to uuid, _quantity integer default null,
  _asset uuid default null, _note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare it public.inventory_items; a public.inventory_assets;
begin
  if not public.has_role(auth.uid(), 'super_admin') then raise exception 'Only Management can move stock between stores'; end if;
  if _from = _to then raise exception 'Choose two different stores'; end if;
  select * into it from public.inventory_items where id = _item;
  if it.id is null then raise exception 'Item not found'; end if;
  if it.track_each then
    select * into a from public.inventory_assets where id = _asset and item_id = _item and status = 'in_store' and store_id = _from for update;
    if a.id is null then raise exception 'Choose an asset that is in the store'; end if;
    _quantity := 1;
    update public.inventory_assets set store_id = _to where id = a.id;
  elsif coalesce(_quantity, 0) <= 0 or public.inv_on_hand(_item, _from) < _quantity then
    raise exception 'Not enough % in that store', it.name;
  end if;
  perform public.inv_change_stock(_item, _from, -_quantity);
  perform public.inv_change_stock(_item, _to, _quantity);
  insert into public.inventory_movements (item_id, asset_id, store_id, kind, change, note) values
    (_item, a.id, _from, 'transfer_out', -_quantity, nullif(trim(coalesce(_note, '')), '')),
    (_item, a.id, _to, 'transfer_in', _quantity, nullif(trim(coalesce(_note, '')), ''));
  return jsonb_build_object('status', 'done');
end; $$;

-- Stock-take: set what was counted on the shelf.
create or replace function public.inv_count(_item uuid, _store uuid, _counted integer, _note text default null, _key text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare it public.inventory_items; _ok text; _was integer;
begin
  _ok := public.inv_require_management(_key);
  if _ok <> 'ok' then return jsonb_build_object('status', _ok); end if;
  select * into it from public.inventory_items where id = _item;
  if it.id is null then raise exception 'Item not found'; end if;
  if it.track_each then raise exception 'Equipment with asset numbers is counted one by one: mark missing ones as written off'; end if;
  if _counted is null or _counted < 0 then raise exception 'Enter the number counted'; end if;
  _was := public.inv_on_hand(_item, _store);
  if _was = _counted then return jsonb_build_object('status', 'done', 'difference', 0); end if;
  perform public.inv_change_stock(_item, _store, _counted - _was);
  insert into public.inventory_movements (item_id, store_id, kind, change, note)
  values (_item, _store, 'count', _counted - _was,
          'Stock-take: system said ' || _was || ', counted ' || _counted || coalesce(' – ' || nullif(trim(_note), ''), ''));
  perform public.inv_low_stock_check(_item);
  return jsonb_build_object('status', 'done', 'difference', _counted - _was);
end; $$;

create or replace function public.inv_write_off(_item uuid, _store uuid, _quantity integer default null,
  _asset uuid default null, _reason text default null, _key text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare it public.inventory_items; a public.inventory_assets; _ok text;
begin
  _ok := public.inv_require_management(_key);
  if _ok <> 'ok' then return jsonb_build_object('status', _ok); end if;
  if coalesce(trim(_reason), '') = '' then raise exception 'Say why it is written off'; end if;
  select * into it from public.inventory_items where id = _item;
  if it.id is null then raise exception 'Item not found'; end if;
  if it.track_each then
    select * into a from public.inventory_assets where id = _asset and item_id = _item for update;
    if a.id is null or a.status in ('written_off', 'out') then raise exception 'Choose an asset in the store, in repair or lost'; end if;
    if a.status = 'in_store' then perform public.inv_change_stock(_item, a.store_id, -1); end if;
    insert into public.inventory_movements (item_id, asset_id, store_id, kind, change, note)
    values (_item, a.id, a.store_id, 'write_off', case when a.status = 'in_store' then -1 else 0 end, trim(_reason));
    update public.inventory_assets set status = 'written_off' where id = a.id;
  else
    if coalesce(_quantity, 0) <= 0 or public.inv_on_hand(_item, _store) < _quantity then raise exception 'Not enough % in that store', it.name; end if;
    perform public.inv_change_stock(_item, _store, -_quantity);
    insert into public.inventory_movements (item_id, store_id, kind, change, note) values (_item, _store, 'write_off', -_quantity, trim(_reason));
  end if;
  perform public.inv_low_stock_check(_item);
  return jsonb_build_object('status', 'done');
end; $$;

-- Back from repair into the store.
create or replace function public.inv_asset_repaired(_asset uuid, _store uuid, _note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a public.inventory_assets;
begin
  perform public.inv_require_admin();
  select * into a from public.inventory_assets where id = _asset for update;
  if a.id is null or a.status not in ('repair', 'lost') then raise exception 'Only items in repair or lost can come back'; end if;
  update public.inventory_assets set status = 'in_store', store_id = _store where id = a.id;
  perform public.inv_change_stock(a.item_id, _store, 1);
  insert into public.inventory_movements (item_id, asset_id, store_id, kind, change, note)
  values (a.item_id, a.id, _store, 'return', 1, coalesce(nullif(trim(_note), ''), case when a.status = 'lost' then 'Found' else 'Back from repair' end));
  return jsonb_build_object('status', 'done');
end; $$;

do $$
declare f text;
begin
  foreach f in array array['inv_receive(uuid, uuid, integer, numeric, text, text[])',
    'inv_issue(uuid, uuid, integer, uuid, uuid, uuid, date, boolean, text)',
    'inv_use(uuid, uuid, integer, text)', 'inv_close_loan(uuid, text, text, boolean)',
    'inv_decide_charge(uuid, text, numeric, text, text)', 'inv_transfer(uuid, uuid, uuid, integer, uuid, text)',
    'inv_count(uuid, uuid, integer, text, text)', 'inv_write_off(uuid, uuid, integer, uuid, text, text)',
    'inv_asset_repaired(uuid, uuid, text)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon';
    execute 'grant execute on function public.' || f || ' to authenticated';
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- Uniforms: a collected uniform order takes the item out of uniform stock
-- (when Management has set up a matching stock item).
-- ---------------------------------------------------------------------
create or replace function public.inv_uniform_collected()
returns trigger language plpgsql security definer set search_path = public as $$
declare it public.inventory_items; _store uuid;
begin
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
drop trigger if exists uniform_orders_inventory on public.uniform_orders;
create trigger uniform_orders_inventory after update of status on public.uniform_orders
  for each row execute function public.inv_uniform_collected();

-- ---------------------------------------------------------------------
-- Invoices: approved charges for lost / damaged items are added, and
-- payments of type "Other" count against them.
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
  if p.id is null
     and not exists (select 1 from public.uniform_orders o where o.student_id = _student_id and o.status <> 'cancelled')
     and not exists (select 1 from public.inventory_charges c where c.student_id = _student_id and c.status = 'approved') then
    raise exception 'This learner has no payment plan yet. Set one up under Tuition fees first.';
  end if;
  select * into q from public.qualifications where id = s.qualification_id;

  if p.id is not null then
    for r in select * from public.student_fee_schedule(_student_id) order by instalment loop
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
        if r.balance > 0 then _pay_by := r.due_date; end if;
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

  for r in select * from public.inventory_charges c where c.student_id = _student_id and c.status = 'approved' and c.amount > 0 order by c.decided_at loop
    _lines := _lines || jsonb_build_object('description', r.description, 'amount', r.amount);
    _charges := _charges + r.amount;
  end loop;
  if exists (select 1 from public.inventory_charges c where c.student_id = _student_id and c.status = 'approved') then
    select coalesce(sum(amount), 0) into _upaid from public.payments where student_id = _student_id and category = 'other';
    _paid := _paid + _upaid;
  end if;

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

-- Live updates on the Inventory page.
do $$
begin
  begin alter publication supabase_realtime add table public.inventory_stock; exception when others then null; end;
  begin alter publication supabase_realtime add table public.inventory_charges; exception when others then null; end;
end $$;

notify pgrst, 'reload schema';
