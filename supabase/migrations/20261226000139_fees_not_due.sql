-- Update 139: "School fees not due yet" – no payment reminders until the office confirms the fees are due.
alter table public.students add column if not exists fees_not_due boolean not null default false;

-- Learners registered for 2027 (2027 class, class starting in 2027, or first school fees month in 2027 or later).
update public.students s set fees_not_due = true
where s.fees_not_due = false
  and (
    s.group_id in (select g.id from public.learner_groups g where g.start_date >= date '2027-01-01' or g.name ilike '%2027%')
    or s.id in (select p.student_id from public.student_fee_plans p where p.first_month >= date '2027-01-01')
  );
notify pgrst, 'reload schema';
