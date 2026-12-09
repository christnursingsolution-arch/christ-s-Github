-- =====================================================================
-- CNS-IMS · Update 072 · 2027 intake: start / orientation dates "to be confirmed"
-- The enrolment letter shows "Commencement: To be confirmed" when the
-- learner's class has no start date yet (new intakes). Learners who
-- registered before October 2026 keep their registration date as before.
-- =====================================================================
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
    -- New intakes (2027 onwards): no class start date yet -> "To be confirmed" on the letter.
    -- Existing learners keep their registration date.
    'commencement', coalesce(g.start_date, case when s.registration_date < date '2026-10-01' then s.registration_date end),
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
