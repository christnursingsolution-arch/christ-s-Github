-- Update 131: school fees expected for a month (Management, Finance -> Money received).
-- "The month" is the month in which the payment window opens (e.g. December fees: 25 Dec – 7 Jan),
-- the same as on the learner's school fees statement.
create or replace function public.expected_fees_month(_month date)
returns table (
  student_id          uuid,
  expected            numeric,   -- school fees of that month (without late fees)
  late_fees           numeric,   -- late fees on that month
  paid                numeric,   -- paid towards that month
  balance             numeric,   -- still to pay for that month
  earlier_outstanding numeric    -- still owing from months before it
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  r record;
  m_start date := date_trunc('month', _month)::date;
  m_end   date := (date_trunc('month', _month) + interval '1 month - 1 day')::date;
begin
  if not public.has_role(auth.uid(), 'super_admin') then
    raise exception 'Only Management can see the academy totals';
  end if;
  -- Learners whose class only starts after this month are not counted (no school fees yet).
  for r in select fp.student_id as sid
             from public.student_fee_plans fp
             join public.students st on st.id = fp.student_id
             left join public.learner_groups g on g.id = st.group_id
            where fp.first_month <= m_end
              and (g.start_date is null or g.start_date <= m_end) loop
    select r.sid,
           coalesce(sum(s.amount)  filter (where s.window_opens between m_start and m_end), 0),
           coalesce(sum(s.penalty) filter (where s.window_opens between m_start and m_end), 0),
           coalesce(sum(s.paid)    filter (where s.window_opens between m_start and m_end), 0),
           coalesce(sum(s.balance) filter (where s.window_opens between m_start and m_end), 0),
           coalesce(sum(s.balance) filter (where s.window_opens < m_start and s.status = 'overdue'), 0)
      into student_id, expected, late_fees, paid, balance, earlier_outstanding
    from public.student_fee_schedule(r.sid) s;
    if expected > 0 or earlier_outstanding > 0 then
      return next;
    end if;
  end loop;
end;
$$;
revoke all on function public.expected_fees_month(date) from public;
grant execute on function public.expected_fees_month(date) to authenticated;
notify pgrst, 'reload schema';
