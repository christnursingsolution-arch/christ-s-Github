-- =====================================================================
-- CNS-IMS migration 039: Website, Communication (SMS) and QCTO Compliance
-- are for Management only. Administrators keep reading course accreditation
-- numbers (they show on forms), but cannot change them.
-- Safe to run more than once.
-- =====================================================================

-- Website
drop policy if exists "Website settings: admins update" on public.website_settings;
create policy "Website settings: admins update" on public.website_settings for update to authenticated
  using (public.has_role(auth.uid(), 'super_admin')) with check (public.has_role(auth.uid(), 'super_admin'));
drop policy if exists "Website courses: admins manage" on public.website_courses;
create policy "Website courses: admins manage" on public.website_courses for all to authenticated
  using (public.has_role(auth.uid(), 'super_admin')) with check (public.has_role(auth.uid(), 'super_admin'));
drop policy if exists "Website posts: admins manage" on public.website_posts;
create policy "Website posts: admins manage" on public.website_posts for all to authenticated
  using (public.has_role(auth.uid(), 'super_admin')) with check (public.has_role(auth.uid(), 'super_admin'));
drop policy if exists "Website enquiries: admins manage" on public.website_enquiries;
create policy "Website enquiries: admins manage" on public.website_enquiries for all to authenticated
  using (public.has_role(auth.uid(), 'super_admin')) with check (public.has_role(auth.uid(), 'super_admin'));
drop policy if exists "Website FAQ: admins manage" on public.website_faqs;
create policy "Website FAQ: admins manage" on public.website_faqs for all to authenticated
  using (public.has_role(auth.uid(), 'super_admin')) with check (public.has_role(auth.uid(), 'super_admin'));
drop policy if exists "Website reviews: admins manage" on public.website_testimonials;
create policy "Website reviews: admins manage" on public.website_testimonials for all to authenticated
  using (public.has_role(auth.uid(), 'super_admin')) with check (public.has_role(auth.uid(), 'super_admin'));
drop policy if exists "Website gallery: admins manage" on public.website_gallery;
create policy "Website gallery: admins manage" on public.website_gallery for all to authenticated
  using (public.has_role(auth.uid(), 'super_admin')) with check (public.has_role(auth.uid(), 'super_admin'));
drop policy if exists "Website files: admins manage" on storage.objects;
create policy "Website files: admins manage" on storage.objects for all to authenticated
  using (bucket_id = 'website' and public.has_role(auth.uid(), 'super_admin')) with check (bucket_id = 'website' and public.has_role(auth.uid(), 'super_admin'));

-- Communication: sent SMS lists (sending is checked by the email function)
drop policy if exists "SMS batches: admins read" on public.sms_batches;
create policy "SMS batches: admins read" on public.sms_batches for select to authenticated using (public.has_role(auth.uid(), 'super_admin'));
drop policy if exists "SMS recipients: admins read" on public.sms_recipients;
create policy "SMS recipients: admins read" on public.sms_recipients for select to authenticated using (public.has_role(auth.uid(), 'super_admin'));

-- QCTO Compliance
drop policy if exists "Course accreditation: admins manage" on public.qualification_accreditations;
create policy "Course accreditation: admins manage" on public.qualification_accreditations for all to authenticated
  using (public.has_role(auth.uid(), 'super_admin')) with check (public.has_role(auth.uid(), 'super_admin'));
drop policy if exists "Course accreditation: admins read" on public.qualification_accreditations;
create policy "Course accreditation: admins read" on public.qualification_accreditations
  for select to authenticated using (public.is_staff_admin(auth.uid()));
drop policy if exists "Compliance documents: admins manage" on public.compliance_documents;
create policy "Compliance documents: admins manage" on public.compliance_documents for all to authenticated
  using (public.has_role(auth.uid(), 'super_admin')) with check (public.has_role(auth.uid(), 'super_admin'));
drop policy if exists "Compliance alerts: admins read" on public.compliance_alerts;
create policy "Compliance alerts: admins read" on public.compliance_alerts for select to authenticated using (public.has_role(auth.uid(), 'super_admin'));

drop policy if exists "Compliance files: admins manage" on storage.objects;
create policy "Compliance files: admins manage" on storage.objects for all to authenticated
  using (bucket_id = 'compliance-files' and public.has_role(auth.uid(), 'super_admin'))
  with check (bucket_id = 'compliance-files' and public.has_role(auth.uid(), 'super_admin'));

notify pgrst, 'reload schema';
