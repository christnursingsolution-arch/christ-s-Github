-- =====================================================================
-- CNS-IMS · 054 · Bursaries / sponsors
--
-- * On the online application the applicant can say their studies are
--   paid by a bursary or sponsor, give the details and upload the
--   bursary documents (stored with the application:
--   application-files/<application id>/bursary/...).
-- * Administrators see the bursary on the application and on the
--   learner's file, can mark it confirmed or declined, and can add a
--   bursary for an existing learner (documents in "bursary-files").
--
-- Safe to run more than once.
-- =====================================================================

create table if not exists public.bursaries (
  id              uuid primary key default gen_random_uuid(),
  application_id  uuid unique references public.applications (id) on delete cascade,
  student_id      uuid references public.students (id) on delete cascade,
  provider        text not null check (length(trim(provider)) between 1 and 200),
  contact_name    text,
  contact_phone   text,
  contact_email   text,
  reference       text,
  covers          text[] not null default '{}',     -- registration_fee, tuition, uniform, books, other
  amount          numeric(10,2) check (amount is null or amount >= 0),
  notes           text,
  status          text not null default 'not_checked' check (status in ('not_checked', 'confirmed', 'declined')),
  checked_by      uuid references auth.users (id) on delete set null,
  checked_at      timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  check (application_id is not null or student_id is not null)
);
create index if not exists bursaries_student_idx on public.bursaries (student_id);

drop trigger if exists bursaries_updated_at on public.bursaries;
create trigger bursaries_updated_at before update on public.bursaries
  for each row execute function public.set_updated_at();

alter table public.bursaries enable row level security;
drop policy if exists "Bursaries: admins manage" on public.bursaries;
create policy "Bursaries: admins manage" on public.bursaries
  for all to authenticated
  using (public.is_staff_admin(auth.uid())) with check (public.is_staff_admin(auth.uid()));
drop policy if exists "Bursaries: learner reads own" on public.bursaries;
create policy "Bursaries: learner reads own" on public.bursaries
  for select to authenticated
  using (student_id in (select s.id from public.students s where s.user_id = auth.uid()));

-- When an applicant becomes a learner, the bursary follows them.
create or replace function public.bursary_follow_student()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.student_id is not null then
    update public.bursaries set student_id = new.student_id
    where application_id = new.id and student_id is distinct from new.student_id;
  end if;
  return null;
end; $$;
drop trigger if exists applications_bursary_follow on public.applications;
create trigger applications_bursary_follow after update of student_id on public.applications
  for each row execute function public.bursary_follow_student();

-- Documents for bursaries added by staff (applicants' documents stay with the application).
insert into storage.buckets (id, name, public, file_size_limit)
values ('bursary-files', 'bursary-files', false, 10485760)
on conflict (id) do nothing;
drop policy if exists "Bursary files: admins manage" on storage.objects;
create policy "Bursary files: admins manage" on storage.objects for all to authenticated
  using (bucket_id = 'bursary-files' and public.is_staff_admin(auth.uid()))
  with check (bucket_id = 'bursary-files' and public.is_staff_admin(auth.uid()));

-- ---------------------------------------------------------------------
-- The online application form: same as before, plus an optional
-- "bursary" object: { provider, contact_name, contact_phone,
-- contact_email, reference, covers: [...], amount, notes }
-- ---------------------------------------------------------------------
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

grant execute on function public.submit_application(jsonb) to anon, authenticated;
