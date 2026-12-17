-- =====================================================================
-- CNS-IMS update 107: early departures count under Class attendance
--   Early departure forms signed under Forms (last 12 months) now take
--   5 points each off the learner's Class attendance score (before: 3 points
--   off Attitude & discipline), and they show in the attendance line:
--   "left early 2 time(s)". A learner with early departures but no
--   registers yet still gets an attendance score.
-- Run after update 106. Safe to run more than once.
-- =====================================================================

create or replace function public.learner_score(_student_id uuid)
returns jsonb
language plpgsql

security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  is_self boolean;
  pay_n int := 0; pay_pts numeric := 0;
  att_n int := 0; att_pts numeric := 0; att_present int := 0; att_late int := 0; att_absent int := 0; att_excused int := 0;
  wrk_n int := 0; wrk_pts numeric := 0;
  con numeric := 100;
  r record;
  parts jsonb := '[]'::jsonb;
  total_w numeric := 0; total numeric := 0;
  pay_s numeric; att_s numeric; wrk_s numeric;
  late_months int := 0; unpaid_months int := 0; ontime_months int := 0;
  n_warn int := 0; n_early int := 0; n_concern int := 0; n_good int := 0;
  n_tasks int := 0; n_missed int := 0; n_assess int := 0;
  score int; band text;
begin
  select exists (select 1 from public.students s where s.id = _student_id and s.user_id = me) into is_self;
  if not (public.is_staff_admin(me) or is_self
          or (public.has_role(me, 'facilitator') and public.facilitates_student(me, _student_id))) then
    raise exception 'Not allowed';
  end if;

  -- Payments: the months whose due date has passed.
  begin
    perform set_config('cns.card_check', 'on', true);  -- lets the fee schedule be read for this score only
    for r in select * from public.student_fee_schedule_detail(_student_id) d where d.due_date < current_date loop
      pay_n := pay_n + 1;
      if r.status = 'paid' and not coalesce(r.late, false) then pay_pts := pay_pts + 100; ontime_months := ontime_months + 1;
      elsif r.status = 'paid' then pay_pts := pay_pts + 50; late_months := late_months + 1;
      elsif coalesce(r.paid, 0) > 0 then pay_pts := pay_pts + 25; unpaid_months := unpaid_months + 1;
      else unpaid_months := unpaid_months + 1;
      end if;
    end loop;
    perform set_config('cns.card_check', 'off', true);
  exception when others then
    perform set_config('cns.card_check', 'off', true);
    pay_n := 0;
  end;

  -- Attendance: registers of classes held up to today.
  for r in select a.status::text as st from public.attendance a join public.class_sessions cs on cs.id = a.session_id
           where a.student_id = _student_id and cs.session_date <= current_date and coalesce(cs.status, 'held') <> 'cancelled' loop
    if r.st = 'excused' then att_excused := att_excused + 1; continue; end if;
    att_n := att_n + 1;
    if r.st = 'present' then att_pts := att_pts + 100; att_present := att_present + 1;
    elsif r.st = 'late' then att_pts := att_pts + 70; att_late := att_late + 1;
    else att_absent := att_absent + 1;
    end if;
  end loop;

  -- Work: assessments.
  for r in select ar.status::text as st, ar.outcome::text as oc from public.assessment_results ar where ar.student_id = _student_id loop
    if r.st = 'exempt' then continue; end if;
    wrk_n := wrk_n + 1; n_assess := n_assess + 1;
    if r.st = 'absent' then null;
    elsif r.oc = 'competent' then wrk_pts := wrk_pts + 100;
    elsif r.oc = 'not_yet_competent' then wrk_pts := wrk_pts + 50;
    else wrk_pts := wrk_pts + 75;  -- marked, no outcome yet
    end if;
  end loop;
  -- Work: online tasks of the learner's classes whose due date has passed (or that were handed in).
  for r in
    select i.due_date, sub.submitted_at
    from public.online_items i
    join public.students s on s.id = _student_id
    left join public.online_submissions sub on sub.item_id = i.id and sub.student_id = _student_id
    where i.kind = 'task' and i.published
      and (i.group_id = s.group_id
           or exists (select 1 from public.student_courses c where c.student_id = s.id and c.status = 'active' and c.group_id = i.group_id))
      and (sub.id is not null or (i.due_date is not null and i.due_date < current_date))
  loop
    wrk_n := wrk_n + 1; n_tasks := n_tasks + 1;
    if r.submitted_at is null then n_missed := n_missed + 1;
    elsif r.due_date is null or r.submitted_at::date <= r.due_date then wrk_pts := wrk_pts + 100;
    else wrk_pts := wrk_pts + 70;
    end if;
  end loop;

  -- Early departures (signed under Forms), last 12 months: they count under attendance.
  select count(*) into n_early from public.signed_forms f
  where f.student_id = _student_id and f.kind = 'early_departure' and f.signed_at > now() - interval '12 months';

  -- Conduct (attitude & discipline), last 12 months.
  for r in select f.kind, f.title, f.details::text as d from public.signed_forms f
           where f.student_id = _student_id and f.signed_at > now() - interval '12 months' loop
    if r.kind = 'warning' then
      n_warn := n_warn + 1;
      con := con - case when (r.title || ' ' || r.d) ilike '%final%' then 35
                        when (r.title || ' ' || r.d) ilike '%first written%' or (r.title || ' ' || r.d) ilike '%written warning%' then 20
                        else 10 end;
    end if;
  end loop;
  select count(*) filter (where kind = 'concern'), count(*) filter (where kind = 'good')
    into n_concern, n_good
  from public.learner_conduct_notes where student_id = _student_id and noted_on > current_date - 365;
  con := greatest(0, least(100, con - 10 * n_concern + 5 * n_good));

  -- Put it together.
  if pay_n > 0 then
    pay_s := round(pay_pts / pay_n);
    total := total + pay_s * 30; total_w := total_w + 30;
  end if;
  parts := parts || jsonb_build_object('key', 'payments', 'label', 'Payments', 'weight', 30, 'score', pay_s,
    'detail', case when pay_n = 0 then 'No payments due yet'
                   else format('%s of %s months paid on time%s%s', ontime_months, pay_n,
                               case when late_months > 0 then format(', %s paid late', late_months) else '' end,
                               case when unpaid_months > 0 then format(', %s not (fully) paid', unpaid_months) else '' end) end);

  if att_n > 0 or n_early > 0 then
    -- Each early departure: -5 (a learner who leaves early is not there for the whole class).
    att_s := greatest(0, round(case when att_n > 0 then att_pts / att_n else 100 end) - 5 * n_early);
    total := total + att_s * 30; total_w := total_w + 30;
  end if;
  parts := parts || jsonb_build_object('key', 'attendance', 'label', 'Class attendance', 'weight', 30, 'score', att_s,
    'detail', concat_ws(', ',
                case when att_n = 0 then 'No registers yet'
                     else format('Present %s, late %s, absent %s%s', att_present, att_late, att_absent,
                                 case when att_excused > 0 then format(' (%s excused)', att_excused) else '' end) end,
                case when n_early > 0 then format('left early %s time(s) (early departure forms, -5 each)', n_early) end));

  if wrk_n > 0 then
    wrk_s := round(wrk_pts / wrk_n);
    total := total + wrk_s * 20; total_w := total_w + 20;
  end if;
  parts := parts || jsonb_build_object('key', 'work', 'label', 'Work & assessments', 'weight', 20, 'score', wrk_s,
    'detail', case when wrk_n = 0 then 'No marks or tasks yet'
                   else concat_ws(', ',
                     case when n_assess > 0 then format('%s assessment(s)', n_assess) end,
                     case when n_tasks > 0 then format('%s task(s), %s not handed in', n_tasks, n_missed) end) end);

  total := total + con * 20; total_w := total_w + 20;
  parts := parts || jsonb_build_object('key', 'conduct', 'label', 'Attitude & discipline', 'weight', 20, 'score', con,
    'detail', case when n_warn + n_concern + n_good = 0 then 'No warnings or notes in the last 12 months'
                   else concat_ws(', ',
                     case when n_warn > 0 then format('%s warning(s)', n_warn) end,
                     case when n_concern > 0 then format('%s concern note(s)', n_concern) end,
                     case when n_good > 0 then format('%s good note(s)', n_good) end) end);

  score := round(total / total_w);
  band := case when score >= 85 then 'Excellent' when score >= 70 then 'Good' when score >= 50 then 'Fair' else 'Needs attention' end;
  return jsonb_build_object('score', score, 'band', band, 'parts', parts);
end;
$$;
notify pgrst, 'reload schema';
