-- =====================================================================
-- CNS-IMS: Confirmation of enrolment letter, new student numbers
--   * New student numbers look like SN988123: "SN" and a RANDOM number
--     from 988000 up (not in order). No two learners get the same one.
--     Existing learners keep their numbers.
--   * Every learner gets a private link to their Confirmation of
--     Enrolment letter (emailed when they are enrolled; also on the
--     learner file and in the learner portal).
--   * Letter settings: contact person, signatory, website and the
--     stamp-and-signature picture (Management uploads it in Settings).
-- Run after 20261207000043.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Random student numbers: SN988000 – SN999999, then 7 digits if ever full.
-- ---------------------------------------------------------------------
create or replace function public.assign_student_number()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  _try   integer := 0;
  _cand  text;
begin
  if new.student_number is null or new.student_number = '' then
    loop
      _try := _try + 1;
      if _try <= 200 then
        _cand := 'SN' || (988000 + floor(random() * 12000))::integer;
      else
        _cand := 'SN' || (1000000 + floor(random() * 9000000))::integer;
      end if;
      exit when not exists (select 1 from public.students where student_number = _cand);
      if _try > 1000 then raise exception 'Could not find a free student number. Please try again.'; end if;
    end loop;
    new.student_number := _cand;
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------
-- Letter link and settings
-- ---------------------------------------------------------------------
alter table public.students
  add column if not exists letter_token text not null default replace(gen_random_uuid()::text, '-', '');
create unique index if not exists students_letter_token_idx on public.students (letter_token);

alter table public.institution_settings
  add column if not exists letter_contact_name text default 'Merrill Nxedlana',
  add column if not exists letter_signatory text default 'M.C Nxedlana',
  add column if not exists letter_website text default 'christnursingsolution.co.za',
  add column if not exists letter_signature_path text;

-- ---------------------------------------------------------------------
-- Everything the letter needs. Used by the public letter link (token),
-- by staff (learner file) and by the learner (portal).
-- ---------------------------------------------------------------------
create or replace function public.enrolment_letter(_token text default null, _student_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  s   public.students;
  q   public.qualifications;
  g   public.learner_groups;
  st  public.institution_settings;
  w   record;
  acc text;
begin
  if _token is not null and length(_token) >= 20 then
    select * into s from public.students where letter_token = _token;
  elsif _student_id is not null then
    select * into s from public.students where id = _student_id
      and (public.is_staff_admin(auth.uid()) or user_id = auth.uid());
  end if;
  if s.id is null then return jsonb_build_object('found', false); end if;

  select * into q from public.qualifications where id = s.qualification_id;
  select * into g from public.learner_groups where id = s.group_id;
  select * into st from public.institution_settings limit 1;
  select wc.accreditation_no, wc.saqa_id, wc.duration into w
    from public.website_courses wc where wc.qualification_id = s.qualification_id
    order by wc.published desc limit 1;
  select nullif(trim(a.accreditation_number), '') into acc
    from public.qualification_accreditations a where a.qualification_id = s.qualification_id;

  return jsonb_build_object(
    'found', true,
    'student_number', s.student_number,
    'first_names', s.first_names,
    'surname', s.surname,
    'id_number', s.id_number,
    'status', s.status,
    'course', q.title,
    'course_type', coalesce(q.course_type, 'qcto'),
    'nqf_level', q.nqf_level,
    'saqa_id', coalesce(nullif(trim(w.saqa_id), ''), nullif(trim(q.saqa_id), '')),
    'accreditation_number', coalesce(nullif(trim(w.accreditation_no), ''), acc),
    'cpd_accredited_by', q.cpd_accredited_by,
    'duration', coalesce(nullif(trim(q.duration_text), ''), nullif(trim(w.duration), ''),
                         case when q.monthly_payments is not null then q.monthly_payments || ' Months' end),
    'commencement', coalesce(g.start_date, s.registration_date),
    'issued', current_date,
    'institution', st.institution_name,
    'reg_number', coalesce(nullif(trim(st.company_registration_number), ''), '2019/069752/07'),
    'contact_name', st.letter_contact_name,
    'phone', st.contact_phone,
    'email', st.contact_email,
    'website', st.letter_website,
    'address', st.physical_address,
    'signatory', st.letter_signatory,
    'signature_path', st.letter_signature_path);
end;
$$;
revoke all on function public.enrolment_letter(text, uuid) from public;
grant execute on function public.enrolment_letter(text, uuid) to anon, authenticated;

notify pgrst, 'reload schema';
