-- =====================================================================
-- CNS-IMS update 094: give learners already in a class the class's fees
--   Classes & intakes → "Learners & fees": the learners already registered
--   in the class get the class's monthly fee / months / full fee on their
--   payment plan (what they see on their portal). Learners without a plan
--   get one. Management only, with the security code; every change is
--   logged (before / after). Payments already made stay as they are.
-- Safe to run more than once. Run after 20261214000093.
-- =====================================================================

alter table public.learner_groups add column if not exists registration_fee numeric(10,2);
alter table public.learner_groups add column if not exists course_fee       numeric(10,2);
alter table public.learner_groups add column if not exists monthly_fee      numeric(10,2);
alter table public.learner_groups add column if not exists monthly_payments integer;

create table if not exists public.fee_plan_changes (
  id          uuid primary key default gen_random_uuid(),
  student_id  uuid references public.students (id) on delete cascade,
  group_id    uuid,
  before      jsonb,
  after       jsonb not null,
  reason      text not null,
  changed_by  uuid default auth.uid(),
  changed_at  timestamptz not null default now()
);
create index if not exists fee_plan_changes_student_idx on public.fee_plan_changes (student_id);
alter table public.fee_plan_changes enable row level security;
drop policy if exists "Fee plan changes: admins read" on public.fee_plan_changes;
create policy "Fee plan changes: admins read" on public.fee_plan_changes for select to authenticated
  using (public.is_staff_admin(auth.uid()));
grant select on public.fee_plan_changes to authenticated;

-- Returns { status: 'done' | 'key_required' | 'wrong_key' | 'locked' | 'no_key_set', count }.
create or replace function public.apply_class_fees(_group_id uuid, _student_ids uuid[], _key text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  g public.learner_groups;
  q public.qualifications;
  s public.students;
  p public.student_fee_plans;
  n public.student_fee_plans;
  _check text;
  _monthly numeric;
  _months int;
  _full numeric;
  _count int := 0;
begin
  if not public.has_role(auth.uid(), 'super_admin') then
    raise exception 'Only Management can change learners'' fees';
  end if;
  select * into g from public.learner_groups where id = _group_id;
  if g.id is null then raise exception 'Class not found'; end if;
  select * into q from public.qualifications where id = g.qualification_id;
  if coalesce(_key, '') = '' then return jsonb_build_object('status', 'key_required'); end if;
  _check := public.check_management_key(_key);
  if _check = 'not_set' then return jsonb_build_object('status', 'no_key_set'); end if;
  if _check = 'locked' then return jsonb_build_object('status', 'locked'); end if;
  if _check = 'wrong' then return jsonb_build_object('status', 'wrong_key'); end if;

  -- The class's fees, or the course's where the class has none.
  _monthly := coalesce(g.monthly_fee, nullif(q.monthly_fee, 0));
  _months  := coalesce(g.monthly_payments, q.monthly_payments);
  _full    := coalesce(g.course_fee, nullif(q.course_fee, 0));

  for s in select * from public.students st where st.group_id = _group_id and st.id = any (coalesce(_student_ids, '{}')) loop
    select * into p from public.student_fee_plans where student_id = s.id;
    if p.id is not null then
      update public.student_fee_plans set
        monthly_amount = case when plan = 'monthly' and _monthly > 0 then _monthly else monthly_amount end,
        months         = case when plan = 'monthly' and _months > 0 then _months else months end,
        total_amount   = case when plan = 'full' and _full > 0 then _full else total_amount end
      where id = p.id
      returning * into n;
      if to_jsonb(n) - 'updated_at' is distinct from to_jsonb(p) - 'updated_at' then
        insert into public.fee_plan_changes (student_id, group_id, before, after, reason)
        values (s.id, g.id, to_jsonb(p), to_jsonb(n), 'Class fees of ' || g.name);
        _count := _count + 1;
      end if;
    elsif _monthly > 0 and _months > 0 then
      insert into public.student_fee_plans (student_id, plan, total_amount, monthly_amount, months, first_month)
      values (s.id, 'monthly', 0, _monthly, _months,
              date_trunc('month', coalesce(g.start_date, s.registration_date, current_date))::date)
      returning * into n;
      insert into public.fee_plan_changes (student_id, group_id, before, after, reason)
      values (s.id, g.id, null, to_jsonb(n), 'Class fees of ' || g.name || ' (new plan)');
      _count := _count + 1;
    elsif _full > 0 then
      insert into public.student_fee_plans (student_id, plan, total_amount, monthly_amount, months, first_month)
      values (s.id, 'full', _full, 0, null,
              date_trunc('month', coalesce(g.start_date, s.registration_date, current_date))::date)
      returning * into n;
      insert into public.fee_plan_changes (student_id, group_id, before, after, reason)
      values (s.id, g.id, null, to_jsonb(n), 'Class fees of ' || g.name || ' (new plan)');
      _count := _count + 1;
    end if;
  end loop;
  return jsonb_build_object('status', 'done', 'count', _count);
end;
$$;
revoke execute on function public.apply_class_fees(uuid, uuid[], text) from public, anon;
grant execute on function public.apply_class_fees(uuid, uuid[], text) to authenticated;

notify pgrst, 'reload schema';
