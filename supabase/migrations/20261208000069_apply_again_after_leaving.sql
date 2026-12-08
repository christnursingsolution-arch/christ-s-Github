-- =====================================================================
-- CNS-IMS · Migration 069 · Applying again after leaving
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run (after 068)
-- The one-application rule (062) now only blocks someone who
--   * has an application that is still being handled (new, under review,
--     provisionally accepted or approved), or
--   * is a learner with us (active, pending or completed).
-- So a deleted learner, a learner who is deregistered / no longer a student,
-- and an applicant who was not successful or withdrew can apply again with
-- the same details. When the new application is enrolled, their old learner
-- file is used again (the old course stays in their history) and their
-- portal access comes back.
-- Safe to run more than once.
-- =====================================================================

create or replace function public.submit_application(application jsonb)
returns table (id uuid, reference_number text)
language plpgsql
security definer
set search_path = public
as $$
declare
  a jsonb := application;
  b jsonb := application -> 'bursary';
  _new public.applications;
  _txt text;
  _covers text[];
  _id_norm text;
  _email text;
begin
  if coalesce(trim(a ->> 'first_names'), '') = '' or coalesce(trim(a ->> 'surname'), '') = '' then
    raise exception 'First name(s) and surname are required';
  end if;
  if coalesce(trim(a ->> 'id_number'), '') = '' then
    raise exception 'ID or passport number is required';
  end if;
  if coalesce(trim(a ->> 'phone'), '') = '' then
    raise exception 'A cellphone number is required';
  end if;
  if coalesce((a ->> 'consent_given')::boolean, false) is not true then
    raise exception 'Consent is required to submit an application';
  end if;
  -- One application per person: the same ID / passport number or email address cannot apply again.
  _id_norm := upper(regexp_replace(a ->> 'id_number', '[\s-]', '', 'g'));
  _email := nullif(lower(trim(a ->> 'email')), '');
  perform pg_advisory_xact_lock(hashtext('cns-apply:' || _id_norm));
  -- Blocked only while the person has an application still being handled, or
  -- is a learner with us. Deleted learners, and learners who are deregistered /
  -- no longer a student, may apply again (update 069).
  if exists (select 1 from public.applications x
             where upper(regexp_replace(coalesce(x.id_number, ''), '[\s-]', '', 'g')) = _id_norm
               and x.status in ('submitted', 'under_review', 'provisionally_accepted', 'approved'))
     or exists (select 1 from public.students s
             where upper(regexp_replace(coalesce(s.id_number, ''), '[\s-]', '', 'g')) = _id_norm
               and s.status <> 'withdrawn') then
    raise exception 'CNS_DUPLICATE_ID: There is already an application in process (or a current learner) with this ID or passport number. Use "Track my application" to see its progress, or contact our office.';
  end if;
  if _email is not null and (
       exists (select 1 from public.applications x where lower(trim(x.email)) = _email
               and x.status in ('submitted', 'under_review', 'provisionally_accepted', 'approved'))
    or exists (select 1 from public.students s where lower(trim(s.email)) = _email and s.status <> 'withdrawn')) then
    raise exception 'CNS_DUPLICATE_EMAIL: There is already an application in process (or a current learner) with this email address. Use "Track my application" to see its progress, or contact our office.';
  end if;

  -- Guard against oversized submissions.
  for _txt in select value from jsonb_each_text(a - 'bursary') loop
    if length(_txt) > 2000 then
      raise exception 'One of the answers is too long';
    end if;
  end loop;
  if b is not null and jsonb_typeof(b) = 'object' then
    if coalesce(trim(b ->> 'provider'), '') = '' then
      raise exception 'Give the name of the bursary or sponsor';
    end if;
    for _txt in select value from jsonb_each_text(b) loop
      if length(_txt) > 1000 then raise exception 'One of the bursary answers is too long'; end if;
    end loop;
  else
    b := null;
  end if;

  insert into public.applications (
    first_names, surname, id_number, date_of_birth, gender,
    nationality, home_language, population_group, disability, employment_status,
    email, phone, alternative_phone,
    address_line1, address_line2, city, province, postal_code,
    emergency_contact_name, emergency_contact_relationship, emergency_contact_phone,
    qualification_id, learning_mode, highest_grade, school_name, how_heard, motivation, consent_given
  ) values (
    trim(a ->> 'first_names'), trim(a ->> 'surname'), trim(a ->> 'id_number'),
    nullif(a ->> 'date_of_birth', '')::date, nullif(a ->> 'gender', ''),
    nullif(trim(a ->> 'nationality'), ''), nullif(trim(a ->> 'home_language'), ''),
    nullif(a ->> 'population_group', ''), nullif(a ->> 'disability', ''), nullif(a ->> 'employment_status', ''),
    nullif(trim(a ->> 'email'), ''), trim(a ->> 'phone'), nullif(trim(a ->> 'alternative_phone'), ''),
    nullif(trim(a ->> 'address_line1'), ''), nullif(trim(a ->> 'address_line2'), ''),
    nullif(trim(a ->> 'city'), ''), nullif(a ->> 'province', ''), nullif(trim(a ->> 'postal_code'), ''),
    nullif(trim(a ->> 'emergency_contact_name'), ''), nullif(trim(a ->> 'emergency_contact_relationship'), ''),
    nullif(trim(a ->> 'emergency_contact_phone'), ''),
    (select q.id from public.qualifications q where q.id::text = a ->> 'qualification_id' and q.is_active),
    coalesce(nullif(a ->> 'learning_mode', ''), 'face_to_face')::public.learning_mode,
    nullif(trim(a ->> 'highest_grade'), ''), nullif(trim(a ->> 'school_name'), ''),
    nullif(trim(a ->> 'how_heard'), ''), nullif(trim(a ->> 'motivation'), ''), true
  )
  returning * into _new;

  if b is not null then
    select coalesce(array_agg(x), '{}') into _covers
    from jsonb_array_elements_text(case when jsonb_typeof(b -> 'covers') = 'array' then b -> 'covers' else '[]'::jsonb end) x
    where x in ('registration_fee', 'tuition', 'uniform', 'books', 'other');
    insert into public.bursaries (application_id, provider, contact_name, contact_phone, contact_email, reference, covers, amount, notes)
    values (_new.id, trim(b ->> 'provider'), nullif(trim(b ->> 'contact_name'), ''), nullif(trim(b ->> 'contact_phone'), ''),
            nullif(lower(trim(b ->> 'contact_email')), ''), nullif(trim(b ->> 'reference'), ''), _covers,
            nullif(regexp_replace(coalesce(b ->> 'amount', ''), '[^0-9.]', '', 'g'), '')::numeric,
            nullif(trim(b ->> 'notes'), ''));
  end if;

  return query select _new.id, _new.reference_number;
end;
$$;

-- Office tool: which records use this ID number / email? (Admissions -> "Check an ID number")
create or replace function public.check_applicant(_id_number text, _email text default null)
returns table (found_in text, record_id uuid, ref text, name text, status text, blocks boolean)
language plpgsql stable security definer set search_path = public
as $$
declare
  _id text := upper(regexp_replace(coalesce(_id_number, ''), '[\s-]', '', 'g'));
  _em text := nullif(lower(trim(coalesce(_email, ''))), '');
begin
  if not public.is_staff_admin(auth.uid()) then raise exception 'Only administrators can do this'; end if;
  return query
    select 'application'::text, x.id, x.reference_number::text, trim(x.first_names || ' ' || x.surname), x.status::text,
           x.status::text in ('submitted', 'under_review', 'provisionally_accepted', 'approved')
    from public.applications x
    where (_id <> '' and upper(regexp_replace(coalesce(x.id_number, ''), '[\s-]', '', 'g')) = _id)
       or (_em is not null and lower(trim(x.email)) = _em)
    union all
    select 'learner'::text, s.id, s.student_number::text, trim(s.first_names || ' ' || s.surname), s.status::text,
           s.status::text <> 'withdrawn'
    from public.students s
    where (_id <> '' and upper(regexp_replace(coalesce(s.id_number, ''), '[\s-]', '', 'g')) = _id)
       or (_em is not null and lower(trim(s.email)) = _em);
end;
$$;
revoke all on function public.check_applicant(text, text) from public, anon;
grant execute on function public.check_applicant(text, text) to authenticated;
