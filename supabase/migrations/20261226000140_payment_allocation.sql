-- Update 140: each school fees payment and how it was split over the months
-- (same rules as student_fee_schedule_detail: a payment for a month goes to that month first,
-- the rest goes to the oldest unpaid month).
create or replace function public.student_payment_allocation(_student_id uuid)
returns table (
  payment_id     uuid,
  payment_date   date,
  payment_amount numeric,
  reference      text,
  instalment     integer,      -- null = more than all the school fees (credit)
  month_start    date,
  allocated      numeric,
  month_total    numeric,      -- fee + late fee of that month
  month_penalty  numeric,
  month_left     numeric       -- still owing on that month after this payment
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  p          public.student_fee_plans;
  n          integer := 0;
  k          integer;
  i          integer;
  a_month    date[] := '{}';
  a_total    numeric[] := '{}';
  a_pen      numeric[] := '{}';
  a_paid     numeric[] := '{}';
  pool_id    uuid[] := '{}';
  pool_amt   numeric[] := '{}';
  pay        record;
  r          record;
  take       numeric;
  left_amt   numeric;
begin
  if not (coalesce(auth.role(), '') = 'service_role'
          or public.is_staff_admin(auth.uid())
          or exists (select 1 from public.students s where s.id = _student_id and s.user_id = auth.uid())) then
    raise exception 'Not allowed';
  end if;
  select * into p from public.student_fee_plans where student_id = _student_id;
  if p.id is null then return; end if;

  for r in select d.instalment, d.total_due, d.penalty from public.student_fee_schedule_detail(_student_id) d order by d.instalment loop
    n := n + 1;
    a_month[n] := date_trunc('month', (p.first_month + make_interval(months => r.instalment - 1)))::date;
    a_total[n] := r.total_due;
    a_pen[n]   := r.penalty;
    a_paid[n]  := 0;
  end loop;

  -- 1. Payments for a chosen month go there first.
  for pay in select x.id, x.amount, x.payment_date, x.for_month, x.reference from public.payments x
             where x.student_id = _student_id and x.category = 'tuition'
             order by x.payment_date, x.created_at loop
    left_amt := pay.amount;
    if pay.for_month is not null then
      i := array_position(a_month, date_trunc('month', pay.for_month)::date);
      if i is not null then
        take := least(left_amt, a_total[i] - a_paid[i]);
        if take > 0 then
          a_paid[i] := a_paid[i] + take;
          left_amt := left_amt - take;
          payment_id := pay.id; payment_date := pay.payment_date; payment_amount := pay.amount; reference := pay.reference;
          instalment := i; month_start := a_month[i]; allocated := take; month_total := a_total[i]; month_penalty := a_pen[i];
          month_left := a_total[i] - a_paid[i];
          return next;
        end if;
      end if;
    end if;
    if left_amt > 0 then
      pool_id := pool_id || pay.id;
      pool_amt := pool_amt || left_amt;
    end if;
  end loop;

  -- 2. The rest goes to the oldest unpaid month, then the next, …
  for pay in select t.pid, t.a, x.payment_date, x.amount, x.reference
             from unnest(pool_id, pool_amt) with ordinality as t(pid, a, o)
             join public.payments x on x.id = t.pid
             order by x.payment_date, t.o loop
    left_amt := pay.a;
    for k in 1..n loop
      exit when left_amt <= 0;
      take := least(left_amt, a_total[k] - a_paid[k]);
      if take > 0 then
        a_paid[k] := a_paid[k] + take;
        left_amt := left_amt - take;
        payment_id := pay.pid; payment_date := pay.payment_date; payment_amount := pay.amount; reference := pay.reference;
        instalment := k; month_start := a_month[k]; allocated := take; month_total := a_total[k]; month_penalty := a_pen[k];
        month_left := a_total[k] - a_paid[k];
        return next;
      end if;
    end loop;
    if left_amt > 0 then
      payment_id := pay.pid; payment_date := pay.payment_date; payment_amount := pay.amount; reference := pay.reference;
      instalment := null; month_start := null; allocated := left_amt; month_total := null; month_penalty := null; month_left := null;
      return next;
    end if;
  end loop;
end;
$$;
revoke all on function public.student_payment_allocation(uuid) from public;
grant execute on function public.student_payment_allocation(uuid) to authenticated, service_role;
notify pgrst, 'reload schema';
