-- =====================================================================
-- CNS-IMS · Update 077 · Hold a class's dates ("To be confirmed")
-- Each class (group / cohort) gets a switch "Dates on hold". While it is
-- on, applicants and learners in that class see "To be confirmed" for the
-- starting date and orientation (emails, "Track my application" page and
-- enrolment letter), even if dates are already filled in for planning.
-- Classes starting in 2027 or later (or named 2027…) start on hold.
-- =====================================================================
alter table public.learner_groups add column if not exists dates_on_hold boolean not null default false;

update public.learner_groups set dates_on_hold = true
 where not dates_on_hold and (start_date >= date '2027-01-01' or name ~ '2027');

create or replace function public.track_application(
  p_token uuid default null,
  p_reference text default null,
  p_id_number text default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  a     public.applications;
  g     public.learner_groups;
  st    public.institution_settings;
  files text[];
  onboarding jsonb := null;
  provisional jsonb := null;
begin
  if p_token is not null then
    select * into a from public.applications where tracking_token = p_token;
  elsif coalesce(trim(p_reference), '') <> '' and coalesce(trim(p_id_number), '') <> '' then
    select * into a from public.applications
    where upper(reference_number) = upper(trim(p_reference))
      and replace(id_number, ' ', '') = replace(trim(p_id_number), ' ', '');
  end if;

  if a.id is null then
    return null;
  end if;

  select array_agg(split_part(o.name, '/', 2)) into files
  from storage.objects o
  where o.bucket_id = 'application-files' and o.name like a.id::text || '/%';

  if a.status in ('approved', 'enrolled') then
    select * into g from public.learner_groups where id = coalesce(a.group_id,
      (select s.group_id from public.students s where s.id = a.student_id));
    -- Update 077: the class dates are on hold -> show "To be confirmed".
    if g.dates_on_hold then
      g.start_date := null; g.end_date := null; g.orientation_date := null; g.orientation_time := null;
    end if;
    select * into st from public.institution_settings limit 1;
    onboarding := jsonb_build_object(
      'upload_key', a.id,
      'class_name', g.name,
      'start_date', g.start_date,
      'orientation_date', g.orientation_date,
      'orientation_time', g.orientation_time,
      'class_start_time', g.class_start_time,
      'class_end_time', g.class_end_time,
      'class_days', g.class_days,
      'venue_address', coalesce(g.venue_address, st.physical_address),
      'uniform_info', st.uniform_info,
      'deadline', case when g.start_date is not null
        then public.business_days_before(g.start_date, coalesce(st.onboarding_lead_business_days, 5)) end,
      'documents', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', d.id, 'title', d.title, 'description', d.description, 'file_path', d.file_path,
          'requires_signature', d.requires_signature,
          'submitted', exists (select 1 from unnest(coalesce(files, '{}')) f where f like 'signed-' || d.id::text || '.%'))
          order by d.sort_order, d.title)
        from public.onboarding_documents d where d.is_active), '[]'::jsonb)
    );
  end if;

  -- Provisionally accepted: why, what is still needed, and where to upload it.
  if a.status::text = 'provisionally_accepted' then
    provisional := jsonb_build_object(
      'upload_key', a.id,
      'reason', a.provisional_reason,
      'requirements', a.provisional_requirements,
      'due', a.provisional_due,
      'uploads', coalesce((
        select jsonb_agg(f order by f) from unnest(coalesce(files, '{}')) f where f like 'extra-%'
      ), '[]'::jsonb)
    );
  end if;

  return jsonb_build_object(
    'reference_number', a.reference_number,
    'first_names', a.first_names,
    'surname', a.surname,
    'course', (select q.title from public.qualifications q where q.id = a.qualification_id),
    'learning_mode', a.learning_mode,
    'status', a.status,
    'submitted_at', a.created_at,
    'reviewed_at', a.reviewed_at,
    'decision_reason', case when a.status = 'rejected' then a.decision_reason end,
    'registration_fee_due', a.registration_fee_due,
    'amount_paid', public.application_amount_paid(a.id),
    'student_number', (select s.student_number from public.students s where s.id = a.student_id),
    'documents', coalesce((
      select jsonb_agg(split_part(f, '.', 1) order by f) from unnest(files) f where f not like 'signed-%' and f not like 'extra-%'
    ), '[]'::jsonb),
    'onboarding', onboarding,
    'provisional', provisional
  );
end;
$$;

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
  -- Update 077: the class dates are on hold -> show "To be confirmed".
  if g.dates_on_hold then
    g.start_date := null; g.end_date := null; g.orientation_date := null; g.orientation_time := null;
  end if;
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
    'commencement', coalesce(g.start_date, case when s.registration_date < date '2026-10-01' and not coalesce(g.dates_on_hold, false) then s.registration_date end),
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

notify pgrst, 'reload schema';
