-- =====================================================================
-- CNS-IMS · Migration 015 · Facilitator & Staff
--   * staff register: facilitators, assessors, moderators, office staff
--     (with or without a login), employment details
--   * professional (e.g. SANC), assessor and moderator registrations with
--     expiry dates
--   * staff documents (CV, ID, certificates, contract …) with expiry dates,
--     stored privately in the "compliance-files" bucket under staff/<id>/
--   * expiries are included in the daily compliance email to the office
--
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- (Migrations 001-014 must already have been run.)
-- =====================================================================

create table public.staff_members (
  id                       uuid primary key default gen_random_uuid(),
  user_id                  uuid unique references public.profiles (id) on delete set null,  -- their CNS-IMS login, if any
  first_names              text not null,
  surname                  text not null,
  id_number                text,
  email                    text,
  phone                    text,
  job_title                text,
  staff_roles              text[] not null default '{}',   -- facilitator, assessor, moderator, administration, management, support
  employment_type          text not null default 'full_time'
                             check (employment_type in ('full_time', 'part_time', 'contract', 'sessional', 'volunteer')),
  start_date               date,
  end_date                 date,
  is_active                boolean not null default true,
  highest_qualification    text,
  professional_body        text,       -- e.g. SANC
  professional_reg_number  text,
  professional_reg_expiry  date,
  assessor_reg_number      text,
  assessor_reg_expiry      date,
  moderator_reg_number     text,
  moderator_reg_expiry     date,
  emergency_contact        text,
  notes                    text,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now()
);
create trigger staff_members_updated_at before update on public.staff_members
  for each row execute function public.set_updated_at();

create table public.staff_documents (
  id           uuid primary key default gen_random_uuid(),
  staff_id     uuid not null references public.staff_members (id) on delete cascade,
  category     text not null default 'Other',
  title        text not null,
  file_path    text,
  file_name    text,
  issue_date   date,
  expiry_date  date,
  notes        text,
  uploaded_by  uuid references auth.users (id) on delete set null default auth.uid(),
  uploaded_at  timestamptz not null default now()
);
create index staff_documents_staff_idx on public.staff_documents (staff_id);

alter table public.staff_members enable row level security;
alter table public.staff_documents enable row level security;

create policy "Staff: admins manage" on public.staff_members for all to authenticated
  using (public.is_staff_admin(auth.uid())) with check (public.is_staff_admin(auth.uid()));
create policy "Staff: read own record" on public.staff_members for select to authenticated
  using (user_id = auth.uid());
create policy "Staff documents: admins manage" on public.staff_documents for all to authenticated
  using (public.is_staff_admin(auth.uid())) with check (public.is_staff_admin(auth.uid()));

grant select, insert, update, delete on public.staff_members, public.staff_documents to authenticated;

-- Start the register with everyone who already has a staff login (admins and facilitators).
insert into public.staff_members (user_id, first_names, surname, email, phone, staff_roles)
select p.id,
       coalesce(nullif(split_part(trim(p.full_name), ' ', 1), ''), split_part(coalesce(p.email, 'Staff'), '@', 1)),
       coalesce(nullif(trim(substr(trim(p.full_name), length(split_part(trim(p.full_name), ' ', 1)) + 1)), ''), '—'),
       p.email, p.phone,
       array(select distinct case r.role when 'facilitator' then 'facilitator' else 'management' end
             from public.user_roles r where r.user_id = p.id and r.role <> 'student')
from public.profiles p
where exists (select 1 from public.user_roles r where r.user_id = p.id and r.role <> 'student')
on conflict (user_id) do nothing;

notify pgrst, 'reload schema';
