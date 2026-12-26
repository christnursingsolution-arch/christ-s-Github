-- Update 141: fix update 139. It also put learners on hold whose class NAME contains "2027"
-- (e.g. a class from 2026 into 2027) although they started paying in 2026.
-- Take them off hold: anyone whose school fees started before 2027 or who has paid school fees,
-- unless their class really starts in 2027.
update public.students s set fees_not_due = false
where s.fees_not_due = true
  and not exists (
    select 1 from public.learner_groups g where g.id = s.group_id and g.start_date >= date '2027-01-01'
  )
  and (
    exists (select 1 from public.student_fee_plans p where p.student_id = s.id and p.first_month < date '2027-01-01')
    or exists (select 1 from public.payments x where x.student_id = s.id and x.category = 'tuition')
  );
notify pgrst, 'reload schema';
