-- =====================================================================
-- CNS-IMS update 105: who collected a uniform.
--   When an order is marked Collected, the office records who picked it
--   up: the learner, or someone else (name and surname). It can also be
--   added later, e.g. for uniforms received before the system (update 092).
--   Taking an order back out of Collected clears it.
-- Safe to run more than once. Run after 20261214000092.
-- =====================================================================

alter table public.uniform_orders add column if not exists collected_by_name text;

create or replace function public.uniform_order_pickup_name()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.status <> 'collected' then
    new.collected_by_name := null;
  else
    new.collected_by_name := nullif(left(trim(coalesce(new.collected_by_name, '')), 80), '');
  end if;
  return new;
end;
$$;

drop trigger if exists uniform_orders_pickup_name on public.uniform_orders;
create trigger uniform_orders_pickup_name before update on public.uniform_orders
  for each row execute function public.uniform_order_pickup_name();
