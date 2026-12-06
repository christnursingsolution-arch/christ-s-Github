-- =====================================================================
-- CNS-IMS · Migration 007 · Applicants can track their application
--   * every application gets a secret tracking code (used in the link
--     that is emailed to the applicant)
--   * track_application(): the public status page can look up ONE
--     application, either with that secret code or with the reference
--     number together with the applicant's ID number. It returns only
--     progress information, never internal notes.
--
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- =====================================================================

alter table public.applications
  add column tracking_token uuid not null default gen_random_uuid();
create unique index applications_tracking_token_idx on public.applications (tracking_token);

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
  a public.applications;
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

  return jsonb_build_object(
    'reference_number', a.reference_number,
    'first_names', a.first_names,
    'surname', a.surname,
    'course', (select q.title from public.qualifications q where q.id = a.qualification_id),
    'learning_mode', a.learning_mode,
    'status', a.status,
    'submitted_at', a.created_at,
    'reviewed_at', a.reviewed_at,
    'registration_fee_due', a.registration_fee_due,
    'amount_paid', public.application_amount_paid(a.id),
    'student_number', (select s.student_number from public.students s where s.id = a.student_id),
    'documents', coalesce((
      select jsonb_agg(split_part(split_part(o.name, '/', 2), '.', 1) order by o.name)
      from storage.objects o
      where o.bucket_id = 'application-files' and o.name like a.id::text || '/%'
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.track_application(uuid, text, text) from public;
grant execute on function public.track_application(uuid, text, text) to anon, authenticated;
