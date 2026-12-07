-- =====================================================================
-- CNS-IMS · Migration 048 – no second request for the same application
-- An application Management already approved (it is provisionally
-- accepted or approved, or Management approved a request for it) is
-- never sent to Management again: the administrator's next step
-- (approve, enrol) is done at once, even if "Send to Management" is used.
-- The same payment or uniform order cannot be sent to Management twice.
-- Run after 047. Safe to run more than once.
-- =====================================================================

alter table public.action_requests drop constraint if exists action_requests_approved_with_check;
alter table public.action_requests add constraint action_requests_approved_with_check
  check (approved_with in ('management', 'key', 'earlier'));

create or replace function public.how_approved(_with text)
returns text
language sql
immutable
as $$
  select case _with
    when 'key' then 'Manager on site – security code typed'
    when 'management' then 'Done by Management'
    when 'earlier' then 'Management already approved this application'
    else 'Sent to Management for approval' end;
$$;

create or replace function public.application_cleared(_application_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
           select 1 from public.action_requests
           where target_id = _application_id
             and kind in ('application_status', 'application_enrol')
             and status = 'approved')
      or exists (
           select 1 from public.applications
           where id = _application_id and status in ('provisionally_accepted', 'approved'));
$$;
revoke execute on function public.application_cleared(uuid) from public, anon;
grant execute on function public.application_cleared(uuid) to authenticated;

-- request_action: a cleared application goes ahead at once.
do $$
declare
  d text;
begin
  d := pg_get_functiondef('public.request_action(text, uuid, jsonb, text)'::regprocedure);
  if position('application_cleared' in d) = 0 then
    d := replace(d,
      $old$  if coalesce(_key, '') <> '' then
    _check := public.check_management_key(_key);$old$,
      $new$  if _kind in ('application_status', 'application_enrol') and public.application_cleared(_target_id) then
    _with := 'earlier';
  elsif coalesce(_key, '') <> '' then
    _check := public.check_management_key(_key);$new$);
    if position('application_cleared' in d) = 0 then
      raise exception 'Could not update request_action – run 045 first';
    end if;
    execute d;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- The same payment cannot be sent twice (waiting or already approved).
-- ---------------------------------------------------------------------
create or replace function public.guard_duplicate_payment_request()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  d public.payment_requests;
begin
  if new.category::text = 'uniform' then return new; end if; -- each uniform order is checked on its own
  select * into d from public.payment_requests r
  where r.id <> new.id
    and r.status in ('pending', 'approved')
    and r.category = new.category
    and r.amount = new.amount
    and r.payment_date = new.payment_date
    and coalesce(lower(trim(r.reference)), '') = coalesce(lower(trim(new.reference)), '')
    and (r.student_id = new.student_id or r.application_id = new.application_id)
  limit 1;
  if found then
    if d.status = 'pending' then
      raise exception 'This payment (R%, %) was already sent to Management and is waiting for approval. There is no need to send it again.',
        to_char(new.amount, 'FM999G990D00'), to_char(new.payment_date, 'DD Mon YYYY');
    else
      raise exception 'This payment (R%, %) was already approved by Management and is on the account. If it really is a second payment, give it its own reference.',
        to_char(new.amount, 'FM999G990D00'), to_char(new.payment_date, 'DD Mon YYYY');
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists payment_requests_no_duplicate on public.payment_requests;
create trigger payment_requests_no_duplicate before insert on public.payment_requests
  for each row execute function public.guard_duplicate_payment_request();

-- The same uniform order cannot be captured twice while it waits for payment approval.
create or replace function public.guard_duplicate_uniform_order()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (select 1 from public.uniform_orders o
             where o.student_id = new.student_id and o.item_id = new.item_id
               and o.size is not distinct from new.size and o.colour is not distinct from new.colour
               and o.status = 'awaiting_payment') then
    raise exception 'This uniform order (%) is already waiting for Management to approve the payment. There is no need to send it again.',
      concat_ws(' ', coalesce(new.item_name, (select name from public.uniform_items where id = new.item_id)), 'size ' || new.size, new.colour);
  end if;
  return new;
end;
$$;
drop trigger if exists uniform_orders_no_duplicate on public.uniform_orders;
create trigger uniform_orders_no_duplicate before insert on public.uniform_orders
  for each row execute function public.guard_duplicate_uniform_order();

notify pgrst, 'reload schema';
