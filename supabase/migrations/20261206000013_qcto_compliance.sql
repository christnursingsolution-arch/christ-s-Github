-- =====================================================================
-- CNS-IMS · Migration 013 · QCTO Compliance: accreditation & documents
--   * provider (SDP) accreditation: number, dates and accreditation letter
--   * accreditation per course (qualification), with expiry and letter
--   * compliance documents checklist (policies, legal, premises, health &
--     safety …) with uploads, issue / expiry dates and status
--   * private storage bucket "compliance-files"
--   * daily email to the office when something is about to expire
--     (sent by the Application-email function's daily run)
--
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- (Migrations 001-012 must already have been run.)
-- =====================================================================

alter table public.institution_settings
  add column if not exists accreditation_body text not null default 'QCTO',
  add column if not exists accreditation_type text,
  add column if not exists accreditation_start_date date,
  add column if not exists accreditation_expiry_date date,
  add column if not exists accreditation_letter_path text,
  add column if not exists compliance_warning_days integer not null default 60
    check (compliance_warning_days between 1 and 365),
  add column if not exists compliance_alerts_enabled boolean not null default true;

-- ---------------------------------------------------------------------
-- Accreditation per course
-- ---------------------------------------------------------------------
create table public.qualification_accreditations (
  id                    uuid primary key default gen_random_uuid(),
  qualification_id      uuid not null unique references public.qualifications (id) on delete cascade,
  accreditation_number  text,
  start_date            date,
  expiry_date           date,
  learner_capacity      integer check (learner_capacity >= 0),
  delivery_sites        text,
  letter_path           text,
  notes                 text,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);
create trigger qualification_accreditations_updated_at before update on public.qualification_accreditations
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------
-- Compliance documents checklist
-- ---------------------------------------------------------------------
create table public.compliance_documents (
  id           uuid primary key default gen_random_uuid(),
  category     text not null default 'Other',
  title        text not null,
  description  text,
  is_required  boolean not null default true,
  has_expiry   boolean not null default false,   -- expires, or must be reviewed by a date
  issue_date   date,
  expiry_date  date,
  file_path    text,
  file_name    text,
  notes        text,
  sort_order   integer not null default 0,
  is_custom    boolean not null default true,
  uploaded_by  uuid references auth.users (id) on delete set null,
  uploaded_at  timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create trigger compliance_documents_updated_at before update on public.compliance_documents
  for each row execute function public.set_updated_at();

-- Log of expiry warnings emailed to the office (so each is sent once).
create table public.compliance_alerts (
  id           uuid primary key default gen_random_uuid(),
  item_key     text not null,     -- e.g. doc:<id>:30  or  provider:0
  sent_on      date not null default current_date,
  to_email     text,
  success      boolean not null default true,
  error        text,
  created_at   timestamptz not null default now(),
  unique (item_key, sent_on)
);

-- The usual QCTO accreditation / site-visit documents. Edit, add or remove any.
insert into public.compliance_documents (category, title, description, has_expiry, sort_order, is_custom) values
  ('Legal & tax', 'Company registration (CIPC) certificate', 'CoR14.3 or equivalent registration documents.', false, 10, false),
  ('Legal & tax', 'SARS tax compliance status (TCS PIN)', 'Valid tax compliance status letter.', true, 20, false),
  ('Legal & tax', 'B-BBEE certificate or sworn affidavit', 'Renew every year.', true, 30, false),
  ('Legal & tax', 'Bank confirmation letter', null, false, 40, false),
  ('Legal & tax', 'Public liability insurance', 'Policy schedule showing cover dates.', true, 50, false),
  ('Premises', 'Lease agreement or proof of ownership', 'For every delivery site.', true, 110, false),
  ('Premises', 'Floor plan of the training site', 'Classrooms, practical room, ablutions, emergency exits.', false, 120, false),
  ('Premises', 'Inventory of training equipment and resources', 'Practical equipment, manikins, consumables, library / learning materials.', false, 130, false),
  ('Premises', 'Municipal / fire safety compliance certificate', null, true, 140, false),
  ('Health & safety', 'Occupational health & safety (OHS) policy', 'Review every year.', true, 210, false),
  ('Health & safety', 'Fire extinguisher service certificate', 'Serviced every year.', true, 220, false),
  ('Health & safety', 'First aid certificate(s) of staff', null, true, 230, false),
  ('Health & safety', 'Emergency evacuation plan', 'Displayed at the site.', false, 240, false),
  ('Policies', 'Quality management system (QMS) policy', 'Review every year.', true, 310, false),
  ('Policies', 'Learner admission & selection policy', 'Review every year.', true, 320, false),
  ('Policies', 'Learner support policy', 'Review every year.', true, 330, false),
  ('Policies', 'Assessment policy', 'Review every year.', true, 340, false),
  ('Policies', 'Moderation policy', 'Review every year.', true, 350, false),
  ('Policies', 'Appeals policy', 'Review every year.', true, 360, false),
  ('Policies', 'Recognition of prior learning (RPL) policy', 'Review every year.', true, 370, false),
  ('Policies', 'Complaints & grievance policy', 'Review every year.', true, 380, false),
  ('Policies', 'Learner code of conduct & disciplinary policy', 'Review every year.', true, 390, false),
  ('Policies', 'Learner records & POPIA (privacy) policy', 'Review every year.', true, 400, false),
  ('Policies', 'Fees & refund policy', 'Review every year.', true, 410, false),
  ('Policies', 'Staff selection, appraisal & development policy', 'Review every year.', true, 420, false),
  ('Policies', 'Workplace-based learning (work experience) policy', 'Review every year.', true, 430, false),
  ('Teaching & learning', 'Learning programme & curriculum alignment matrix', 'Shows how your material covers the QCTO curriculum (KM, PM, WM).', false, 510, false),
  ('Teaching & learning', 'Learner guides and facilitator guides', null, false, 520, false),
  ('Teaching & learning', 'Workplace agreements (MoUs) for work experience', 'Signed agreements with clinics, care homes or hospitals.', true, 530, false),
  ('Accreditation', 'Quarterly learner data submission to QCTO', 'Required by your accreditation letter: submit learner information every quarter, quoting your accreditation number. Upload the proof of submission and set the date the next one is due.', true, 5, false);

-- ---------------------------------------------------------------------
-- Your accreditation letter (03-QCTO/AC-TTC200726131716, 17 Jul 2026 – 16 Jul 2031).
-- Only fills in details that are still empty. Upload the letter itself on the
-- QCTO Compliance page.
-- ---------------------------------------------------------------------
update public.institution_settings set
  accreditation_number      = coalesce(nullif(accreditation_number, ''), '03-QCTO/AC-TTC200726131716'),
  accreditation_type        = coalesce(accreditation_type, 'Assessment Centre (AC) / Trade Test Centre (TTC)'),
  accreditation_start_date  = coalesce(accreditation_start_date, date '2026-07-17'),
  accreditation_expiry_date = coalesce(accreditation_expiry_date, date '2031-07-16'),
  physical_address          = coalesce(nullif(physical_address, ''), '16 Market Street, City Hall, Kimberley, Northern Cape, 8301');

-- The four accredited courses: link them to the matching course under Courses & fees
-- (by QCTO / SAQA code, or by name); a course that is not there yet is added.
do $$
declare
  c record;
  _qid uuid;
begin
  for c in select * from (values
    ('104779', 'Occupational Certificate: Home Based Personal Care Assistant', 2, 68),
    ('98890',  'Occupational Certificate: Social Auxiliary Worker',            5, 129),
    ('104792', 'Occupational Certificate: Home Based Personal Care Worker',    3, 135),
    ('94597',  'Occupational Certificate: Health Promotion Officer',           3, 163)
  ) as v(code, title, nqf, credits) loop
    select q.id into _qid from public.qualifications q
    where q.qcto_code = c.code or q.saqa_id = c.code
    limit 1;
    if _qid is null then
      select q.id into _qid from public.qualifications q
      where case c.code
        when '104779' then q.title ilike '%care%' and q.title ilike '%assistant%'
        when '98890'  then q.title ilike '%social%' and q.title ilike '%auxiliary%'
        when '104792' then q.title ilike '%care%' and q.title ilike '%worker%' and q.title not ilike '%social%'
        else q.title ilike '%health%' and q.title ilike '%promotion%'
      end
      order by q.created_at
      limit 1;
    end if;
    if _qid is null then
      insert into public.qualifications (title, qcto_code, saqa_id, nqf_level, credits)
      values (c.title, c.code, c.code, c.nqf, c.credits)
      returning id into _qid;
    else
      update public.qualifications set
        qcto_code = coalesce(nullif(qcto_code, ''), c.code),
        saqa_id   = coalesce(nullif(saqa_id, ''), c.code),
        nqf_level = coalesce(nqf_level, c.nqf),
        credits   = coalesce(credits, c.credits)
      where id = _qid;
    end if;
    insert into public.qualification_accreditations (qualification_id, accreditation_number, start_date, expiry_date, delivery_sites)
    values (_qid, '03-QCTO/AC-TTC200726131716', date '2026-07-17', date '2031-07-16', '16 Market Street, City Hall, Kimberley')
    on conflict (qualification_id) do nothing;
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- Row-level security: administrators only
-- ---------------------------------------------------------------------
alter table public.qualification_accreditations enable row level security;
alter table public.compliance_documents enable row level security;
alter table public.compliance_alerts enable row level security;

create policy "Course accreditation: admins manage" on public.qualification_accreditations for all to authenticated
  using (public.is_staff_admin(auth.uid())) with check (public.is_staff_admin(auth.uid()));
create policy "Compliance documents: admins manage" on public.compliance_documents for all to authenticated
  using (public.is_staff_admin(auth.uid())) with check (public.is_staff_admin(auth.uid()));
create policy "Compliance alerts: admins read" on public.compliance_alerts for select to authenticated
  using (public.is_staff_admin(auth.uid()));

grant select, insert, update, delete on public.qualification_accreditations, public.compliance_documents to authenticated;
grant select on public.compliance_alerts to authenticated;

-- ---------------------------------------------------------------------
-- Private storage for compliance files:  compliance/<file>, accreditation/<file>
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('compliance-files', 'compliance-files', false)
on conflict (id) do nothing;

create policy "Compliance files: admins manage" on storage.objects
  for all to authenticated
  using (bucket_id = 'compliance-files' and public.is_staff_admin(auth.uid()))
  with check (bucket_id = 'compliance-files' and public.is_staff_admin(auth.uid()));

notify pgrst, 'reload schema';
