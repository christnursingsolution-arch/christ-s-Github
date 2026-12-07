-- =====================================================================
-- CNS-IMS migration 038: what Administrators may NOT see or change.
-- Only Management (super_admin) may:
--   * change System Settings: institution & banking, courses & fees,
--     classes & intakes, document types, new-student documents, SMS and
--     accreditation settings (admins can still READ them; the forms need them);
--   * see the History (activity log);
--   * see and manage staff files, staff documents, the staff register,
--     staff messages and work (everyone still sees their OWN staff record).
-- Safe to run more than once.
-- =====================================================================

-- System settings: Management changes them.
drop policy if exists "Institution settings: admins update" on public.institution_settings;
create policy "Institution settings: admins update" on public.institution_settings
  for update to authenticated
  using (public.has_role(auth.uid(), 'super_admin')) with check (public.has_role(auth.uid(), 'super_admin'));

drop policy if exists "Qualifications: admins manage" on public.qualifications;
create policy "Qualifications: admins manage" on public.qualifications
  for all to authenticated
  using (public.has_role(auth.uid(), 'super_admin')) with check (public.has_role(auth.uid(), 'super_admin'));

drop policy if exists "Groups: admins manage" on public.learner_groups;
create policy "Groups: admins manage" on public.learner_groups
  for all to authenticated
  using (public.has_role(auth.uid(), 'super_admin')) with check (public.has_role(auth.uid(), 'super_admin'));
-- Admins still need to READ every class (registers, learner files, timetables).
drop policy if exists "Groups: admins read" on public.learner_groups;
create policy "Groups: admins read" on public.learner_groups
  for select to authenticated using (public.is_staff_admin(auth.uid()));
drop policy if exists "Qualifications: admins read" on public.qualifications;
create policy "Qualifications: admins read" on public.qualifications
  for select to authenticated using (public.is_staff_admin(auth.uid()));

drop policy if exists "Document types: admins manage" on public.document_types;
create policy "Document types: admins manage" on public.document_types
  for all to authenticated
  using (public.has_role(auth.uid(), 'super_admin')) with check (public.has_role(auth.uid(), 'super_admin'));

drop policy if exists "Onboarding documents: admins manage" on public.onboarding_documents;
create policy "Onboarding documents: admins manage" on public.onboarding_documents
  for all to authenticated
  using (public.has_role(auth.uid(), 'super_admin')) with check (public.has_role(auth.uid(), 'super_admin'));
drop policy if exists "Onboarding documents: admins read" on public.onboarding_documents;
create policy "Onboarding documents: admins read" on public.onboarding_documents
  for select to authenticated using (public.is_staff_admin(auth.uid()));

-- History: Management only.
drop policy if exists "Activity log: admins read" on public.activity_log;
create policy "Activity log: admins read" on public.activity_log
  for select to authenticated using (public.has_role(auth.uid(), 'super_admin'));

-- Staff files: Management only (own record stays readable by the person).
drop policy if exists "Staff: admins manage" on public.staff_members;
create policy "Staff: admins manage" on public.staff_members for all to authenticated
  using (public.has_role(auth.uid(), 'super_admin')) with check (public.has_role(auth.uid(), 'super_admin'));
drop policy if exists "Staff documents: admins manage" on public.staff_documents;
create policy "Staff documents: admins manage" on public.staff_documents for all to authenticated
  using (public.has_role(auth.uid(), 'super_admin')) with check (public.has_role(auth.uid(), 'super_admin'));
drop policy if exists "Staff register: admins manage" on public.staff_timesheets;
create policy "Staff register: admins manage" on public.staff_timesheets for all to authenticated
  using (public.has_role(auth.uid(), 'super_admin')) with check (public.has_role(auth.uid(), 'super_admin'));
drop policy if exists "Staff messages: admins manage" on public.staff_messages;
create policy "Staff messages: admins manage" on public.staff_messages for all to authenticated
  using (public.has_role(auth.uid(), 'super_admin')) with check (public.has_role(auth.uid(), 'super_admin'));
drop policy if exists "Staff work: admins manage" on public.staff_submissions;
create policy "Staff work: admins manage" on public.staff_submissions for all to authenticated
  using (public.has_role(auth.uid(), 'super_admin')) with check (public.has_role(auth.uid(), 'super_admin'));

-- Staff files in storage: staff-files bucket, and compliance-files/staff/...
drop policy if exists "Staff files: admins manage" on storage.objects;
create policy "Staff files: admins manage" on storage.objects for all to authenticated
  using (bucket_id = 'staff-files' and public.has_role(auth.uid(), 'super_admin'))
  with check (bucket_id = 'staff-files' and public.has_role(auth.uid(), 'super_admin'));

drop policy if exists "Compliance files: admins manage" on storage.objects;
create policy "Compliance files: admins manage" on storage.objects for all to authenticated
  using (bucket_id = 'compliance-files' and public.is_staff_admin(auth.uid())
         and ((storage.foldername(name))[1] is distinct from 'staff' or public.has_role(auth.uid(), 'super_admin')))
  with check (bucket_id = 'compliance-files' and public.is_staff_admin(auth.uid())
         and ((storage.foldername(name))[1] is distinct from 'staff' or public.has_role(auth.uid(), 'super_admin')));

notify pgrst, 'reload schema';
