-- =====================================================================
-- Update 155: facilitators can no longer SEE or SIGN forms (Forms & signatures).
-- Only Management and Admin sign forms with learners; a learner still sees their own signed forms.
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- =====================================================================

-- Signed forms: no longer readable by facilitators.
drop policy if exists "Signed forms: facilitators read own learners" on public.signed_forms;

-- Signing: Management and Admin only (always witnessed by the person signed in).
drop policy if exists "Signed forms: staff record" on public.signed_forms;
create policy "Signed forms: staff record" on public.signed_forms for insert to authenticated
  with check (witnessed_by = auth.uid() and public.is_staff_admin(auth.uid()));

-- Form templates: Management, Admin and learners (to re-read e.g. the code of conduct) – not facilitators.
drop policy if exists "Form templates: signed-in read" on public.form_templates;
create policy "Form templates: signed-in read" on public.form_templates for select to authenticated
  using (public.is_staff_admin(auth.uid()) or public.has_role(auth.uid(), 'student'));

notify pgrst, 'reload schema';
