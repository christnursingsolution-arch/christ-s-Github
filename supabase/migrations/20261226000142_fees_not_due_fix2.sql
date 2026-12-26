-- Update 142: stronger fix of update 139. A learner who has ALREADY PAID school fees, or whose
-- school fees started before 2027, is never "not due yet" – whatever the class start date says.
update public.students s set fees_not_due = false
where s.fees_not_due = true
  and (
    exists (select 1 from public.payments x where x.student_id = s.id and x.category = 'tuition')
    or exists (select 1 from public.student_fee_plans p where p.student_id = s.id and p.first_month < date '2027-01-01')
  );
notify pgrst, 'reload schema';
