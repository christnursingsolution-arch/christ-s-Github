-- =====================================================================
-- CNS-IMS · Migration 022 · Staff portal
--   * new login role "staff" (Staff member): the staff portal only
--   * messages between each staff member and management
--   * staff upload their work (lesson plans, marked scripts, reports,
--     registers, PoE evidence …); management reviews it
--   * staff can read their own documents, register and paid payslips
--   * files in the private bucket "staff-files"
--
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- (Migrations 001-021 must already have been run.)
-- =====================================================================

alter type public.app_role add value if not exists 'staff';

-- The staff file linked to this login (if any).
create or replace function public.my_staff_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select id from public.staff_members where user_id = auth.uid() limit 1;
$$;
grant execute on function public.my_staff_id() to authenticated;

-- ---------------------------------------------------------------------
-- Messages: one conversation per staff member with management
-- ---------------------------------------------------------------------
create table public.staff_messages (
  id               uuid primary key default gen_random_uuid(),
  staff_id         uuid not null references public.staff_members (id) on delete cascade,
  sender_id        uuid references public.profiles (id) on delete set null default auth.uid(),
  from_management  boolean not null default true,
  body             text not null check (length(trim(body)) > 0 and length(body) <= 5000),
  attachment_path  text,
  attachment_name  text,
  read_at          timestamptz,
  created_at       timestamptz not null default now()
);
create index staff_messages_thread_idx on public.staff_messages (staff_id, created_at);

create or replace function public.prepare_staff_message()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    new.sender_id := coalesce(auth.uid(), new.sender_id);
    new.from_management := not exists (select 1 from public.staff_members s where s.id = new.staff_id and s.user_id = auth.uid());
    new.read_at := null;
    new.created_at := now();
  else
    -- Only "read" can change after sending.
    if new.body is distinct from old.body or new.staff_id is distinct from old.staff_id or new.sender_id is distinct from old.sender_id
       or new.from_management is distinct from old.from_management or new.attachment_path is distinct from old.attachment_path then
      raise exception 'A sent message can''t be changed.';
    end if;
  end if;
  return new;
end;
$$;
create trigger staff_messages_prepare before insert or update on public.staff_messages
  for each row execute function public.prepare_staff_message();

-- ---------------------------------------------------------------------
-- Work uploaded by staff
-- ---------------------------------------------------------------------
create table public.staff_submissions (
  id              uuid primary key default gen_random_uuid(),
  staff_id        uuid not null references public.staff_members (id) on delete cascade,
  title           text not null,
  category        text not null default 'other',   -- lesson_plan, marked_assessment, register, report, poe_evidence, other
  description     text,
  group_id        uuid references public.learner_groups (id) on delete set null,
  module_id       uuid references public.modules (id) on delete set null,
  file_path       text,
  file_name       text,
  status          text not null default 'submitted' check (status in ('submitted', 'reviewed', 'needs_changes')),
  review_comment  text,
  reviewed_by     uuid references public.profiles (id) on delete set null,
  reviewed_at     timestamptz,
  created_by      uuid references auth.users (id) on delete set null default auth.uid(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index staff_submissions_staff_idx on public.staff_submissions (staff_id, created_at desc);
create index staff_submissions_status_idx on public.staff_submissions (status);
create trigger staff_submissions_updated_at before update on public.staff_submissions
  for each row execute function public.set_updated_at();

-- Staff can't review their own work; a reviewed item is locked for them.
create or replace function public.protect_staff_submission()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or public.is_staff_admin(auth.uid()) then
    if new.status = 'submitted' then
      new.reviewed_by := null; new.reviewed_at := null;
    elsif tg_op = 'INSERT' or old.status is distinct from new.status or old.review_comment is distinct from new.review_comment then
      new.reviewed_by := auth.uid(); new.reviewed_at := now();
    end if;
    return new;
  end if;
  if tg_op = 'UPDATE' then
    if old.status = 'reviewed' then raise exception 'This work was already reviewed and can no longer be changed.'; end if;
    if new.staff_id is distinct from old.staff_id then raise exception 'Not allowed.'; end if;
    new.review_comment := old.review_comment;   -- keep the reviewer's comment visible
  end if;
  new.status := 'submitted';
  new.reviewed_by := null;
  new.reviewed_at := null;
  return new;
end;
$$;
create trigger staff_submissions_protect before insert or update on public.staff_submissions
  for each row execute function public.protect_staff_submission();

-- ---------------------------------------------------------------------
-- Access
-- ---------------------------------------------------------------------
alter table public.staff_messages enable row level security;
alter table public.staff_submissions enable row level security;

create policy "Staff messages: admins manage" on public.staff_messages for all to authenticated
  using (public.is_staff_admin(auth.uid())) with check (public.is_staff_admin(auth.uid()));
create policy "Staff messages: own thread read" on public.staff_messages for select to authenticated
  using (staff_id = public.my_staff_id());
create policy "Staff messages: own thread send" on public.staff_messages for insert to authenticated
  with check (staff_id = public.my_staff_id());
create policy "Staff messages: own thread mark read" on public.staff_messages for update to authenticated
  using (staff_id = public.my_staff_id() and from_management) with check (staff_id = public.my_staff_id());

create policy "Staff work: admins manage" on public.staff_submissions for all to authenticated
  using (public.is_staff_admin(auth.uid())) with check (public.is_staff_admin(auth.uid()));
create policy "Staff work: own read" on public.staff_submissions for select to authenticated
  using (staff_id = public.my_staff_id());
create policy "Staff work: own add" on public.staff_submissions for insert to authenticated
  with check (staff_id = public.my_staff_id());
create policy "Staff work: own change" on public.staff_submissions for update to authenticated
  using (staff_id = public.my_staff_id() and status <> 'reviewed') with check (staff_id = public.my_staff_id());
create policy "Staff work: own delete" on public.staff_submissions for delete to authenticated
  using (staff_id = public.my_staff_id() and status <> 'reviewed');

-- Staff see their own documents (contract, ID, certificates …).
create policy "Staff documents: read own" on public.staff_documents for select to authenticated
  using (staff_id = public.my_staff_id());

grant select, insert, update, delete on public.staff_messages, public.staff_submissions to authenticated;
grant select on public.staff_messages, public.staff_submissions, public.staff_members to service_role;

-- ---------------------------------------------------------------------
-- Files: staff-files/<staff_id>/...  (work and message attachments)
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('staff-files', 'staff-files', false)
on conflict (id) do nothing;

create policy "Staff files: admins manage" on storage.objects for all to authenticated
  using (bucket_id = 'staff-files' and public.is_staff_admin(auth.uid()))
  with check (bucket_id = 'staff-files' and public.is_staff_admin(auth.uid()));
create policy "Staff files: own read" on storage.objects for select to authenticated
  using (bucket_id = 'staff-files' and (storage.foldername(name))[1] = public.my_staff_id()::text);
create policy "Staff files: own upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'staff-files' and (storage.foldername(name))[1] = public.my_staff_id()::text);

-- Their own staff documents, kept in compliance-files/staff/<staff_id>/...
create policy "Compliance files: staff read own documents" on storage.objects for select to authenticated
  using (bucket_id = 'compliance-files' and (storage.foldername(name))[1] = 'staff'
         and (storage.foldername(name))[2] = public.my_staff_id()::text);

notify pgrst, 'reload schema';
