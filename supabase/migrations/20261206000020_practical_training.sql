-- =====================================================================
-- CNS-IMS · Migration 020 · Practical Training
--   * workplaces (host sites: clinics, old-age homes, hospices …) with
--     contact person, QCTO workplace approval and agreement + expiry
--   * placements: learner -> workplace, module, workplace supervisor /
--     mentor, responsible facilitator, dates, hours required
--   * logbook: dated entries with hours, activities and evidence;
--     learners submit their own entries, facilitators / admins approve
--   * files in the private bucket "practical-files"
--
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- (Migrations 001-019 must already have been run.)
-- =====================================================================

-- ---------------------------------------------------------------------
-- Workplaces
-- ---------------------------------------------------------------------
create table public.workplaces (
  id                 uuid primary key default gen_random_uuid(),
  name               text not null,
  kind               text not null default 'clinic',   -- clinic, hospital, old_age_home, hospice, home_based_care, ngo, other
  contact_person     text,
  contact_position   text,
  contact_phone      text,
  contact_email      text,
  address            text,
  town               text,
  approval_number    text,          -- QCTO workplace approval number, if any
  agreement_start    date,
  agreement_expiry   date,
  agreement_path     text,          -- practical-files/workplaces/<id>/...
  max_learners       integer check (max_learners is null or max_learners >= 0),
  is_active          boolean not null default true,
  notes              text,
  created_by         uuid references auth.users (id) on delete set null default auth.uid(),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create trigger workplaces_updated_at before update on public.workplaces
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------
-- Placements
-- ---------------------------------------------------------------------
create table public.placements (
  id                  uuid primary key default gen_random_uuid(),
  student_id          uuid not null references public.students (id) on delete cascade,
  workplace_id        uuid not null references public.workplaces (id) on delete restrict,
  module_id           uuid references public.modules (id) on delete set null,
  placement_type      text not null default 'work_experience' check (placement_type in ('work_experience', 'practical')),
  supervisor_name     text,
  supervisor_position text,
  supervisor_phone    text,
  supervisor_email    text,
  facilitator_id      uuid references public.profiles (id) on delete set null,   -- responsible facilitator / assessor
  start_date          date not null,
  end_date            date,
  required_hours      numeric(7,2) check (required_hours is null or required_hours >= 0),
  status              text not null default 'planned' check (status in ('planned', 'active', 'completed', 'cancelled')),
  notes               text,
  created_by          uuid references auth.users (id) on delete set null default auth.uid(),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  check (end_date is null or end_date >= start_date)
);
create index placements_student_idx on public.placements (student_id);
create index placements_workplace_idx on public.placements (workplace_id);
create trigger placements_updated_at before update on public.placements
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------
-- Logbook
-- ---------------------------------------------------------------------
create table public.logbook_entries (
  id              uuid primary key default gen_random_uuid(),
  placement_id    uuid not null references public.placements (id) on delete cascade,
  student_id      uuid not null references public.students (id) on delete cascade,   -- set from the placement
  entry_date      date not null,
  hours           numeric(5,2) not null check (hours > 0 and hours <= 24),
  activities      text not null,
  evidence_path   text,
  evidence_name   text,
  status          text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  review_comment  text,
  reviewed_by     uuid references public.profiles (id) on delete set null,
  reviewed_at     timestamptz,
  created_by      uuid references auth.users (id) on delete set null default auth.uid(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index logbook_entries_placement_idx on public.logbook_entries (placement_id, entry_date);
create index logbook_entries_status_idx on public.logbook_entries (status);
create trigger logbook_entries_updated_at before update on public.logbook_entries
  for each row execute function public.set_updated_at();

-- Can this user approve the student's logbook (admin, or a facilitator of the learner)?
create or replace function public.can_review_logbook(_user_id uuid, _student_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_staff_admin(_user_id)
      or (public.has_role(_user_id, 'facilitator') and public.facilitates_student(_user_id, _student_id))
      or exists (select 1 from public.placements p where p.student_id = _student_id and p.facilitator_id = _user_id);
$$;

-- Learners may only submit "pending" entries and can't change reviewed ones;
-- reviewers are stamped automatically.
create or replace function public.protect_logbook_entry()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  _placement record;
begin
  select * into _placement from public.placements where id = new.placement_id;
  if not found then raise exception 'Placement not found.'; end if;
  new.student_id := _placement.student_id;

  if auth.uid() is not null and not public.can_review_logbook(auth.uid(), new.student_id) then
    if tg_op = 'UPDATE' and old.status = 'approved' then
      raise exception 'This logbook entry was approved and can no longer be changed.';
    end if;
    if _placement.status = 'cancelled' then
      raise exception 'This placement was cancelled.';
    end if;
    new.status := 'pending';
  end if;

  if new.status = 'pending' then
    new.reviewed_by := null;
    new.reviewed_at := null;
  elsif tg_op = 'INSERT' or old.status is distinct from new.status then
    new.reviewed_by := auth.uid();
    new.reviewed_at := now();
  end if;
  return new;
end;
$$;

create trigger logbook_entries_protect before insert or update on public.logbook_entries
  for each row execute function public.protect_logbook_entry();

-- Hours per placement (follows the reader's own access rules).
create view public.placement_progress with (security_invoker = true) as
select
  p.id as placement_id,
  coalesce(sum(e.hours) filter (where e.status = 'approved'), 0) as approved_hours,
  coalesce(sum(e.hours) filter (where e.status = 'pending'), 0)  as pending_hours,
  count(e.id) filter (where e.status = 'pending')                 as pending_entries,
  count(e.id)                                                      as entries,
  max(e.entry_date)                                                as last_entry
from public.placements p
left join public.logbook_entries e on e.placement_id = p.id
group by p.id;

-- ---------------------------------------------------------------------
-- Access
-- ---------------------------------------------------------------------
alter table public.workplaces enable row level security;
alter table public.placements enable row level security;
alter table public.logbook_entries enable row level security;

create policy "Workplaces: staff read" on public.workplaces for select to authenticated
  using (public.is_staff_admin(auth.uid()) or public.has_role(auth.uid(), 'facilitator'));
create policy "Workplaces: learners read own" on public.workplaces for select to authenticated
  using (exists (select 1 from public.placements p join public.students s on s.id = p.student_id
                 where p.workplace_id = workplaces.id and s.user_id = auth.uid()));
create policy "Workplaces: admins manage" on public.workplaces for all to authenticated
  using (public.is_staff_admin(auth.uid())) with check (public.is_staff_admin(auth.uid()));

create policy "Placements: admins manage" on public.placements for all to authenticated
  using (public.is_staff_admin(auth.uid())) with check (public.is_staff_admin(auth.uid()));
create policy "Placements: facilitators read" on public.placements for select to authenticated
  using (public.can_review_logbook(auth.uid(), student_id));
create policy "Placements: learners read own" on public.placements for select to authenticated
  using (exists (select 1 from public.students s where s.id = placements.student_id and s.user_id = auth.uid()));

create policy "Logbook: reviewers read" on public.logbook_entries for select to authenticated
  using (public.can_review_logbook(auth.uid(), student_id));
create policy "Logbook: learners read own" on public.logbook_entries for select to authenticated
  using (exists (select 1 from public.students s where s.id = logbook_entries.student_id and s.user_id = auth.uid()));
create policy "Logbook: add" on public.logbook_entries for insert to authenticated
  with check (exists (
    select 1 from public.placements p join public.students s on s.id = p.student_id
    where p.id = logbook_entries.placement_id
      and (s.user_id = auth.uid() or public.can_review_logbook(auth.uid(), p.student_id))));
create policy "Logbook: reviewers update" on public.logbook_entries for update to authenticated
  using (public.can_review_logbook(auth.uid(), student_id)) with check (public.can_review_logbook(auth.uid(), student_id));
create policy "Logbook: learners update own pending" on public.logbook_entries for update to authenticated
  using (status <> 'approved' and exists (select 1 from public.students s where s.id = logbook_entries.student_id and s.user_id = auth.uid()))
  with check (exists (select 1 from public.students s where s.id = logbook_entries.student_id and s.user_id = auth.uid()));
create policy "Logbook: delete" on public.logbook_entries for delete to authenticated
  using (public.is_staff_admin(auth.uid())
         or (status <> 'approved' and exists (select 1 from public.students s where s.id = logbook_entries.student_id and s.user_id = auth.uid())));

grant select, insert, update, delete on public.workplaces, public.placements, public.logbook_entries to authenticated;
grant select on public.placement_progress to authenticated;
grant select on public.workplaces, public.placements to service_role;

-- ---------------------------------------------------------------------
-- Files: practical-files/<student_id>/...  and  practical-files/workplaces/<id>/...
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('practical-files', 'practical-files', false)
on conflict (id) do nothing;

create policy "Practical files: admins manage" on storage.objects for all to authenticated
  using (bucket_id = 'practical-files' and public.is_staff_admin(auth.uid()))
  with check (bucket_id = 'practical-files' and public.is_staff_admin(auth.uid()));
create policy "Practical files: facilitators read workplaces" on storage.objects for select to authenticated
  using (bucket_id = 'practical-files' and (storage.foldername(name))[1] = 'workplaces' and public.has_role(auth.uid(), 'facilitator'));
create policy "Practical files: reviewers read" on storage.objects for select to authenticated
  using (bucket_id = 'practical-files' and exists (
    select 1 from public.students s where s.id::text = (storage.foldername(name))[1] and public.can_review_logbook(auth.uid(), s.id)));
create policy "Practical files: reviewers upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'practical-files' and exists (
    select 1 from public.students s where s.id::text = (storage.foldername(name))[1] and public.can_review_logbook(auth.uid(), s.id)));
create policy "Practical files: learner reads own" on storage.objects for select to authenticated
  using (bucket_id = 'practical-files' and exists (
    select 1 from public.students s where s.user_id = auth.uid() and s.id::text = (storage.foldername(name))[1]));
create policy "Practical files: learner uploads own" on storage.objects for insert to authenticated
  with check (bucket_id = 'practical-files' and exists (
    select 1 from public.students s where s.user_id = auth.uid() and s.id::text = (storage.foldername(name))[1]));

notify pgrst, 'reload schema';
