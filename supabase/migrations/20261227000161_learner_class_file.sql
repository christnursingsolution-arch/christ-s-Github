-- =====================================================================
-- Update 161: the LEARNER'S CLASS FILE on the portal (next to their physical file).
--  • On the register the lecturer writes what was covered and can tick "Learners must file this"
--    (with what to file). The learner's portal shows every class with what was covered.
--  • For classes that must be filed, the learner adds a photo / file of their page (My Class File).
--  • Staff see the class file on the learner's profile; lecturers see per learner whether the
--    file is up to date or behind, and can tick each page as checked.
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- =====================================================================
alter table public.class_sessions add column if not exists file_required boolean not null default false;
alter table public.class_sessions add column if not exists file_note text;

create table if not exists public.class_file_entries (
  id          uuid primary key default gen_random_uuid(),
  student_id  uuid not null references public.students (id) on delete cascade,
  session_id  uuid references public.class_sessions (id) on delete set null,
  title       text not null check (length(trim(title)) between 1 and 200),
  note        text check (note is null or length(note) <= 4000),
  file_path   text,
  file_name   text,
  checked_at  timestamptz,
  checked_by  uuid references auth.users (id) on delete set null,
  checked_by_name text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists class_file_entries_student_idx on public.class_file_entries (student_id, created_at desc);
create unique index if not exists class_file_entries_one_per_session on public.class_file_entries (student_id, session_id) where session_id is not null;
alter table public.class_file_entries enable row level security;

drop policy if exists "Class file: learner manages own" on public.class_file_entries;
create policy "Class file: learner manages own" on public.class_file_entries for all to authenticated
  using (checked_at is null and exists (select 1 from public.students s where s.id = student_id and s.user_id = auth.uid()))
  with check (exists (select 1 from public.students s where s.id = student_id and s.user_id = auth.uid()));
drop policy if exists "Class file: learner reads own" on public.class_file_entries;
create policy "Class file: learner reads own" on public.class_file_entries for select to authenticated
  using (exists (select 1 from public.students s where s.id = student_id and s.user_id = auth.uid()));
drop policy if exists "Class file: staff read" on public.class_file_entries;
create policy "Class file: staff read" on public.class_file_entries for select to authenticated
  using (public.is_staff_admin(auth.uid()) or (public.has_role(auth.uid(), 'facilitator') and public.facilitates_student(auth.uid(), student_id)));
grant select, insert, update, delete on public.class_file_entries to authenticated;

-- Learners can't tick their own pages as checked.
create or replace function public.class_file_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.updated_at := now();
  if not (public.is_staff_admin(auth.uid()) or public.has_role(auth.uid(), 'facilitator')) then
    if tg_op = 'INSERT' then
      new.checked_at := null; new.checked_by := null; new.checked_by_name := null;
    else
      new.checked_at := old.checked_at; new.checked_by := old.checked_by; new.checked_by_name := old.checked_by_name;
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists class_file_guard on public.class_file_entries;
create trigger class_file_guard before insert or update on public.class_file_entries
  for each row execute function public.class_file_guard();

-- Lecturer / Management: tick a page as checked (or undo).
create or replace function public.check_class_file_entry(_id uuid, _checked boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  e public.class_file_entries;
begin
  select * into e from public.class_file_entries where id = _id;
  if e.id is null then raise exception 'Not found'; end if;
  if not (public.is_staff_admin(auth.uid()) or (public.has_role(auth.uid(), 'facilitator') and public.facilitates_student(auth.uid(), e.student_id))) then
    raise exception 'Not allowed';
  end if;
  update public.class_file_entries
     set checked_at = case when _checked then now() end,
         checked_by = case when _checked then auth.uid() end,
         checked_by_name = case when _checked then (select coalesce(nullif(trim(p.full_name), ''), p.email) from public.profiles p where p.id = auth.uid()) end
   where id = _id;
end;
$$;
revoke all on function public.check_class_file_entry(uuid, boolean) from public, anon;
grant execute on function public.check_class_file_entry(uuid, boolean) to authenticated;

-- Pages a learner must have in their class file: classes of their class(es) since they started,
-- held (not cancelled), up to today, marked "Learners must file this".
create or replace function public.class_file_required(_student_id uuid)
returns table (session_id uuid, session_date date, start_time time, group_id uuid, module_id uuid, file_note text, content_covered text, filed boolean, checked boolean)
language sql
stable
security definer
set search_path = public
as $$
  select cs.id, cs.session_date, cs.start_time, cs.group_id, cs.module_id, cs.file_note, cs.content_covered,
         e.id is not null, e.checked_at is not null
    from public.students s
    join public.class_sessions cs on cs.file_required
         and (cs.group_id = s.group_id
              or exists (select 1 from public.student_courses c where c.student_id = s.id and c.status = 'active' and c.group_id = cs.group_id))
    left join public.class_file_entries e on e.student_id = s.id and e.session_id = cs.id
   where s.id = _student_id
     and cs.session_date <= current_date
     and cs.session_date >= coalesce(s.registration_date, cs.session_date)
     and coalesce(cs.status, 'held') <> 'cancelled'
     and (public.is_staff_admin(auth.uid()) or s.user_id = auth.uid()
          or (public.has_role(auth.uid(), 'facilitator') and public.facilitates_student(auth.uid(), s.id)))
   order by cs.session_date desc, cs.start_time desc;
$$;
grant execute on function public.class_file_required(uuid) to authenticated;

-- Lecturer overview for a class: per learner how many pages are required / filed / checked.
create or replace function public.class_file_overview(_group_id uuid)
returns table (student_id uuid, required integer, filed integer, checked integer, last_filed timestamptz)
language sql
stable
security definer
set search_path = public
as $$
  select s.id,
         (select count(*) from public.class_file_required(s.id))::int,
         (select count(*) from public.class_file_required(s.id) r where r.filed)::int,
         (select count(*) from public.class_file_required(s.id) r where r.checked)::int,
         (select max(e.created_at) from public.class_file_entries e where e.student_id = s.id)
    from public.students s
   where s.status in ('active', 'pending')
     and (s.group_id = _group_id or exists (select 1 from public.student_courses c where c.student_id = s.id and c.status = 'active' and c.group_id = _group_id))
     and (public.is_staff_admin(auth.uid()) or (public.has_role(auth.uid(), 'facilitator') and public.teaches_group(auth.uid(), _group_id)));
$$;
grant execute on function public.class_file_overview(uuid) to authenticated;

-- Files: private bucket "class-files", one folder per learner.
insert into storage.buckets (id, name, public, file_size_limit)
values ('class-files', 'class-files', false, 20971520)
on conflict (id) do nothing;

drop policy if exists class_files_learner_upload on storage.objects;
create policy class_files_learner_upload on storage.objects for insert to authenticated with check (
  bucket_id = 'class-files' and exists (select 1 from public.students s where s.id::text = (storage.foldername(name))[1] and s.user_id = auth.uid()));
drop policy if exists class_files_learner_delete on storage.objects;
create policy class_files_learner_delete on storage.objects for delete to authenticated using (
  bucket_id = 'class-files' and exists (select 1 from public.students s where s.id::text = (storage.foldername(name))[1] and s.user_id = auth.uid()));
drop policy if exists class_files_read on storage.objects;
create policy class_files_read on storage.objects for select to authenticated using (
  bucket_id = 'class-files' and exists (
    select 1 from public.students s where s.id::text = (storage.foldername(name))[1]
      and (s.user_id = auth.uid() or public.is_staff_admin(auth.uid())
           or (public.has_role(auth.uid(), 'facilitator') and public.facilitates_student(auth.uid(), s.id)))));

notify pgrst, 'reload schema';
