-- CNS-IMS · Migration 034: CPD-accredited skills programmes
-- A course is either a QCTO occupational qualification (SAQA/QCTO codes,
-- KM/PM/WM modules and credits) or a CPD-accredited skills programme
-- (no codes or modules). The accreditation number of every course stays in
-- qualification_accreditations (also shown on the QCTO Compliance page).
-- Safe to run more than once.

alter table public.qualifications
  add column if not exists course_type text not null default 'qcto',
  add column if not exists cpd_accredited_by text,
  add column if not exists cpd_points numeric(6, 1),
  add column if not exists duration_text text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'qualifications_course_type_check') then
    alter table public.qualifications
      add constraint qualifications_course_type_check check (course_type in ('qcto', 'cpd'));
  end if;
end $$;

notify pgrst, 'reload schema';
