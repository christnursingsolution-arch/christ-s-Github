-- 096: Forms learners sign on the signature pad (Wacom STU) or on screen:
-- early departure, warnings, code of conduct, terms and conditions, or any other form.
-- A signed form can never be changed: it keeps the exact text the learner signed.

create table if not exists public.form_templates (
  id          uuid primary key default gen_random_uuid(),
  kind        text not null default 'other'
              check (kind in ('early_departure', 'warning', 'code_of_conduct', 'terms', 'other')),
  title       text not null,
  body        text not null default '',
  is_active   boolean not null default true,
  sort_order  integer not null default 0,
  created_by  uuid references auth.users (id) on delete set null default auth.uid(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table if not exists public.signed_forms (
  id            uuid primary key default gen_random_uuid(),
  student_id    uuid not null references public.students (id) on delete cascade,
  template_id   uuid references public.form_templates (id) on delete set null,
  kind          text not null default 'other',
  title         text not null,
  body          text not null default '',
  details       jsonb not null default '{}'::jsonb,
  signature     text not null check (signature like 'data:image/png;base64,%' and length(signature) < 600000),
  signed_with   text not null default 'screen' check (signed_with in ('pad', 'screen')),
  signed_at     timestamptz not null default now(),
  witnessed_by  uuid references auth.users (id) on delete set null default auth.uid(),
  witness_name  text,
  created_at    timestamptz not null default now()
);
create index if not exists signed_forms_student_idx on public.signed_forms (student_id, signed_at desc);

alter table public.form_templates enable row level security;
alter table public.signed_forms enable row level security;

-- Templates: everyone signed in may read them (learners can re-read the code of conduct); admins manage.
drop policy if exists "Form templates: signed-in read" on public.form_templates;
create policy "Form templates: signed-in read" on public.form_templates for select to authenticated using (true);
drop policy if exists "Form templates: admins manage" on public.form_templates;
create policy "Form templates: admins manage" on public.form_templates for all to authenticated
  using (public.is_staff_admin(auth.uid())) with check (public.is_staff_admin(auth.uid()));

-- Signed forms: admins see all; facilitators their own learners; a learner sees their own.
drop policy if exists "Signed forms: admins read" on public.signed_forms;
create policy "Signed forms: admins read" on public.signed_forms for select to authenticated
  using (public.is_staff_admin(auth.uid()));
drop policy if exists "Signed forms: facilitators read own learners" on public.signed_forms;
create policy "Signed forms: facilitators read own learners" on public.signed_forms for select to authenticated
  using (public.has_role(auth.uid(), 'facilitator') and public.facilitates_student(auth.uid(), student_id));
drop policy if exists "Signed forms: learner reads own" on public.signed_forms;
create policy "Signed forms: learner reads own" on public.signed_forms for select to authenticated
  using (exists (select 1 from public.students s where s.id = student_id and s.user_id = auth.uid()));

-- Signing: admins for anyone, facilitators for their own learners. Always witnessed by the person signed in.
drop policy if exists "Signed forms: staff record" on public.signed_forms;
create policy "Signed forms: staff record" on public.signed_forms for insert to authenticated
  with check (
    witnessed_by = auth.uid()
    and (public.is_staff_admin(auth.uid())
      or (public.has_role(auth.uid(), 'facilitator') and public.facilitates_student(auth.uid(), student_id)))
  );
-- No update policy: a signed form cannot be changed. Only Management may delete one.
drop policy if exists "Signed forms: Management delete" on public.signed_forms;
create policy "Signed forms: Management delete" on public.signed_forms for delete to authenticated
  using (public.has_role(auth.uid(), 'super_admin'));

grant select, insert, update, delete on public.form_templates to authenticated;
grant select, insert, delete on public.signed_forms to authenticated;

-- Starting forms. Edit the wording under Forms & signatures → Form templates.
insert into public.form_templates (kind, title, body, sort_order)
select * from (values
  ('early_departure', 'Early departure form',
   'I confirm that I am leaving class / the institution before the end of the day for the reason given above.
I understand that:
- the time I miss is recorded as part of my attendance and counts towards my required hours;
- I am responsible for catching up on the work I miss;
- leaving early without permission may lead to disciplinary action.', 1),
  ('warning', 'Written warning',
   'I acknowledge that I have received this warning for the reason given above, and that it has been explained to me.
I understand that:
- this warning is kept on my learner file;
- a further offence may lead to a final written warning, suspension or deregistration;
- signing this form confirms that I received the warning, not that I agree with it. I may give my side in writing to the office within 3 working days.', 2),
  ('code_of_conduct', 'Student code of conduct',
   'I have read and understand the Christ Nursing Solution Academy student code of conduct, and I agree to follow it. In particular I will:
- attend all classes and practicals on time and in full uniform;
- treat staff, fellow learners, patients and clients with respect and dignity;
- keep patient and client information confidential;
- not use alcohol or drugs, or bring weapons, at the institution or at practical sites;
- not cheat, copy or hand in someone else''s work;
- carry my student card and show it on request;
- look after the academy''s equipment and property.
I understand that breaking the code of conduct may lead to a warning, suspension or deregistration.', 3),
  ('terms', 'Terms and conditions',
   'I have read and accept the Christ Nursing Solution Academy terms and conditions, including that:
- fees are paid on time, using my name and surname as the payment reference, and fee questions are handled only at the admin desk or on my portal;
- the registration fee is non-refundable;
- I must meet the minimum attendance and complete all assessments and practicals to qualify;
- the academy may use my personal information only for my studies and as required by law (POPIA).', 4)
) as v(kind, title, body, sort_order)
where not exists (select 1 from public.form_templates);
