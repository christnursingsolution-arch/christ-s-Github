-- =====================================================================
-- 110 · Council licence for Social Auxiliary Worker learners
--   * Only learners on a Social Auxiliary Worker course can upload their
--     licence / registration from the council (SACSSP).
--   * Administrators and Management approve or decline it (a reason is
--     needed to decline). The learner is told either way and can upload
--     again after a decline.
--   * Files go to a private storage bucket "council-licences".
--   * Everything is written to History.
-- =====================================================================

-- Is this learner on a Social Auxiliary Worker course (main course or an extra course)?
create or replace function public.is_saw_learner(_student_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.students s
    join public.qualifications q on q.id = s.qualification_id
    where s.id = _student_id and q.title ilike '%social auxiliary%'
  ) or exists (
    select 1 from public.student_courses sc
    join public.qualifications q on q.id = sc.qualification_id
    where sc.student_id = _student_id and sc.status <> 'deregistered' and q.title ilike '%social auxiliary%'
  );
$$;
revoke execute on function public.is_saw_learner(uuid) from public, anon;
grant execute on function public.is_saw_learner(uuid) to authenticated;

create table if not exists public.council_licences (
  id                   uuid primary key default gen_random_uuid(),
  student_id           uuid not null references public.students (id) on delete cascade,
  council              text not null default 'SACSSP',
  registration_number  text check (registration_number is null or length(trim(registration_number)) between 1 and 60),
  expiry_date          date,
  file_path            text not null,
  file_name            text,
  status               text not null default 'pending' check (status in ('pending', 'approved', 'declined')),
  decline_reason       text,
  reviewed_by          uuid references auth.users (id) on delete set null,
  reviewed_by_name     text,
  reviewed_at          timestamptz,
  uploaded_by          uuid references auth.users (id) on delete set null default auth.uid(),
  created_at           timestamptz not null default now()
);
create index if not exists council_licences_student_idx on public.council_licences (student_id, created_at desc);
create index if not exists council_licences_pending_idx on public.council_licences (created_at) where status = 'pending';

alter table public.council_licences enable row level security;

drop policy if exists "Council licences: read" on public.council_licences;
create policy "Council licences: read" on public.council_licences
  for select to authenticated using (
    public.is_staff_admin(auth.uid())
    or exists (select 1 from public.students s where s.id = student_id and s.user_id = auth.uid()));

-- The learner (Social Auxiliary Worker courses only) or an administrator adds it.
drop policy if exists "Council licences: add" on public.council_licences;
create policy "Council licences: add" on public.council_licences
  for insert to authenticated with check (
    public.is_saw_learner(student_id)
    and (public.is_staff_admin(auth.uid())
         or exists (select 1 from public.students s where s.id = student_id and s.user_id = auth.uid())));

-- The learner may take back one that is still waiting; Management may delete any.
drop policy if exists "Council licences: delete" on public.council_licences;
create policy "Council licences: delete" on public.council_licences
  for delete to authenticated using (
    public.has_role(auth.uid(), 'super_admin')
    or (status = 'pending' and exists (select 1 from public.students s where s.id = student_id and s.user_id = auth.uid())));
-- No update policy: approving / declining goes through review_council_licence().

-- A new upload always starts as "waiting"; tell the administrators.
create or replace function public.council_licence_new()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  who text;
  r record;
begin
  new.status := 'pending';
  new.decline_reason := null; new.reviewed_by := null; new.reviewed_by_name := null; new.reviewed_at := null;
  new.uploaded_by := auth.uid();
  new.council := coalesce(nullif(trim(new.council), ''), 'SACSSP');
  select s.first_names || ' ' || s.surname into who from public.students s where s.id = new.student_id;
  perform public.record_event('registrations', 'submit', 'council_licence', new.id::text, who,
    'Council licence uploaded' || coalesce(' · reg. no. ' || new.registration_number, ''));
  for r in select distinct ur.user_id from public.user_roles ur where ur.role in ('super_admin', 'admin') loop
    perform public.notify_user(r.user_id, 'licence', 'Council licence to check',
      coalesce(who, 'A learner') || ' uploaded a council licence. Approve or decline it.', '/licences', new.id);
  end loop;
  return new;
end;
$$;
drop trigger if exists council_licences_new on public.council_licences;
create trigger council_licences_new before insert on public.council_licences
  for each row execute function public.council_licence_new();

create or replace function public.review_council_licence(_id uuid, _approve boolean, _reason text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  l public.council_licences;
  who text;
  learner_user uuid;
  me text;
begin
  if not public.is_staff_admin(auth.uid()) then
    raise exception 'Only administrators and Management can approve or decline a licence';
  end if;
  select * into l from public.council_licences where id = _id for update;
  if not found then raise exception 'Licence not found'; end if;
  if not _approve and coalesce(trim(_reason), '') = '' then
    raise exception 'Please say why the licence is declined';
  end if;
  select coalesce(nullif(p.full_name, ''), 'Staff') into me from public.profiles p where p.id = auth.uid();
  update public.council_licences
     set status = case when _approve then 'approved' else 'declined' end,
         decline_reason = case when _approve then null else trim(_reason) end,
         reviewed_by = auth.uid(), reviewed_by_name = me, reviewed_at = now()
   where id = _id;
  select s.first_names || ' ' || s.surname, s.user_id into who, learner_user from public.students s where s.id = l.student_id;
  perform public.record_event('registrations', case when _approve then 'approve' else 'reject' end, 'council_licence', _id::text, who,
    case when _approve then 'Council licence approved' else 'Council licence declined: ' || trim(_reason) end);
  perform public.notify_user(learner_user, 'licence',
    case when _approve then 'Your council licence is approved' else 'Your council licence was declined' end,
    case when _approve then 'Thank you. Your licence is on your file.' else 'Reason: ' || trim(_reason) || '. Please upload it again.' end,
    '/my-file', _id);
  -- The "to check" notices for this licence are done.
  update public.notifications set read_at = now() where ref_id = _id and category = 'licence' and read_at is null and user_id <> coalesce(learner_user, '00000000-0000-0000-0000-000000000000'::uuid);
end;
$$;
revoke execute on function public.review_council_licence(uuid, boolean, text) from public, anon;
grant execute on function public.review_council_licence(uuid, boolean, text) to authenticated;

-- Private bucket: <student id>/<file>
insert into storage.buckets (id, name, public)
values ('council-licences', 'council-licences', false)
on conflict (id) do nothing;

drop policy if exists "Council licences files: staff read" on storage.objects;
create policy "Council licences files: staff read" on storage.objects
  for select to authenticated using (bucket_id = 'council-licences' and public.is_staff_admin(auth.uid()));
drop policy if exists "Council licences files: own read" on storage.objects;
create policy "Council licences files: own read" on storage.objects
  for select to authenticated using (bucket_id = 'council-licences' and exists (
    select 1 from public.students s where s.user_id = auth.uid() and s.id::text = (storage.foldername(name))[1]));
drop policy if exists "Council licences files: upload" on storage.objects;
create policy "Council licences files: upload" on storage.objects
  for insert to authenticated with check (bucket_id = 'council-licences' and exists (
    select 1 from public.students s where s.id::text = (storage.foldername(name))[1]
      and public.is_saw_learner(s.id)
      and (s.user_id = auth.uid() or public.is_staff_admin(auth.uid()))));
drop policy if exists "Council licences files: delete" on storage.objects;
create policy "Council licences files: delete" on storage.objects
  for delete to authenticated using (bucket_id = 'council-licences' and public.has_role(auth.uid(), 'super_admin'));

notify pgrst, 'reload schema';
