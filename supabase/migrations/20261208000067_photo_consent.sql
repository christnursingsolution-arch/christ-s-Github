-- =====================================================================
-- CNS-IMS · Migration 067 · POPIA consent for the learner's photograph
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
--   * once a learner is enrolled, their portal asks them to read the
--     POPIA notice, give consent and upload their own photograph
--   * a second, optional tick for using photos on the website / social media
--   * the learner can withdraw consent at any time (the photo is removed)
--   * the office is notified and every step is kept in the history
-- =====================================================================

alter table public.students
  add column if not exists photo_consent_at            timestamptz,
  add column if not exists photo_consent_text          text,
  add column if not exists photo_marketing_consent     boolean not null default false,
  add column if not exists photo_consent_withdrawn_at  timestamptz;

-- The wording the learner agrees to (kept with their consent, so it is clear
-- what they agreed to even if the wording changes later).
create or replace function public.photo_consent_wording()
returns text language sql immutable as $$
  select 'POPIA consent (version 1): I agree that Christ Nursing Solution Academy may collect and keep my photograph '
      || 'and use it only for my learner file, my student card, identifying me at the gate, in class and in assessments, '
      || 'and for records required by the QCTO and other education authorities. It is stored securely and only staff '
      || 'who need it can see it. It is kept for as long as the law requires for learner records. I may withdraw this '
      || 'consent at any time in my student portal, and I may ask to see or correct my information.'
$$;

-- Learner gives consent (step 1, before uploading).
create or replace function public.give_photo_consent(_marketing boolean default false)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  s public.students;
begin
  select * into s from public.students where user_id = auth.uid() for update;
  if s.id is null then raise exception 'Your learner file is not linked to your login yet. Please contact our office.'; end if;
  update public.students
     set photo_consent_at = now(), photo_consent_text = public.photo_consent_wording(),
         photo_marketing_consent = coalesce(_marketing, false), photo_consent_withdrawn_at = null
   where id = s.id;
  perform public.record_event('registrations', 'record', 'learner', s.id::text,
    trim(s.first_names || ' ' || s.surname),
    'POPIA photo consent given' || case when _marketing then ' (also for the website / social media)' else '' end);
end;
$$;
revoke all on function public.give_photo_consent(boolean) from public, anon;
grant execute on function public.give_photo_consent(boolean) to authenticated;

-- Learner sets the photograph they uploaded (step 2).
create or replace function public.set_my_photo(_path text)
returns void
language plpgsql security definer set search_path = public, storage
as $$
declare
  s public.students;
begin
  select * into s from public.students where user_id = auth.uid() for update;
  if s.id is null then raise exception 'Your learner file is not linked to your login yet. Please contact our office.'; end if;
  if s.photo_consent_at is null then raise exception 'Please give your POPIA consent first.'; end if;
  if _path is null or _path not like s.id::text || '/my-photo-%'
     or not exists (select 1 from storage.objects o where o.bucket_id = 'student-files' and o.name = _path) then
    raise exception 'The photograph was not uploaded. Please try again.';
  end if;
  update public.students set photo_path = _path where id = s.id;
  perform public.record_event('registrations', 'record', 'learner', s.id::text,
    trim(s.first_names || ' ' || s.surname), 'Learner uploaded their own photograph');
  perform public.notify_roles(array['admin', 'super_admin']::public.app_role[], 'registration',
    'Photograph uploaded: ' || trim(s.first_names || ' ' || s.surname),
    'The learner gave POPIA consent and uploaded their photograph. Check it is a clear passport-style photo.',
    '/students/' || s.id::text, s.id);
end;
$$;
revoke all on function public.set_my_photo(text) from public, anon;
grant execute on function public.set_my_photo(text) to authenticated;

-- Learner withdraws consent: the photograph is no longer used. Returns the
-- old photo path so the portal can delete the file.
create or replace function public.withdraw_photo_consent()
returns text
language plpgsql security definer set search_path = public
as $$
declare
  s public.students;
begin
  select * into s from public.students where user_id = auth.uid() for update;
  if s.id is null then raise exception 'Your learner file is not linked to your login yet. Please contact our office.'; end if;
  update public.students
     set photo_consent_at = null, photo_marketing_consent = false, photo_consent_withdrawn_at = now(), photo_path = null
   where id = s.id;
  perform public.record_event('registrations', 'record', 'learner', s.id::text,
    trim(s.first_names || ' ' || s.surname), 'POPIA photo consent withdrawn – photograph removed');
  perform public.notify_roles(array['admin', 'super_admin']::public.app_role[], 'registration',
    'Photo consent withdrawn: ' || trim(s.first_names || ' ' || s.surname),
    'The learner withdrew POPIA consent. Their photograph was removed from the system.',
    '/students/' || s.id::text, s.id);
  return s.photo_path;
end;
$$;
revoke all on function public.withdraw_photo_consent() from public, anon;
grant execute on function public.withdraw_photo_consent() to authenticated;

-- Storage: a learner may upload and delete only their own "my-photo-" files,
-- and only once they have given consent.
drop policy if exists "Student files: learner uploads own photo" on storage.objects;
create policy "Student files: learner uploads own photo" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'student-files'
    and name like '%/my-photo-%'
    and exists (
      select 1 from public.students s
      where s.user_id = auth.uid() and s.id::text = (storage.foldername(name))[1] and s.photo_consent_at is not null
    )
  );

drop policy if exists "Student files: learner removes own photo" on storage.objects;
create policy "Student files: learner removes own photo" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'student-files'
    and name like '%/my-photo-%'
    and exists (
      select 1 from public.students s
      where s.user_id = auth.uid() and s.id::text = (storage.foldername(name))[1]
    )
  );
