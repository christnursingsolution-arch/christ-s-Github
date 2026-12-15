-- =====================================================================
-- Update 098: Online learning
--   The facilitator of a class puts work online for the learners:
--   videos, links, the textbook (PDF), notes and tasks. Learners of that
--   class open the work in their portal and hand in tasks (typed answer
--   and/or a file); the facilitator marks them and gives feedback.
--   Files are kept in the private storage bucket "online-learning".
-- =====================================================================

-- A learner (by login) belongs to a class: main class or an active extra course.
create or replace function public.learner_in_group(_user_id uuid, _group_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.students s
    where s.user_id = _user_id
      and (s.group_id = _group_id
           or exists (select 1 from public.student_courses c
                      where c.student_id = s.id and c.status = 'active' and c.group_id = _group_id))
  );
$$;
grant execute on function public.learner_in_group(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------
-- The work (one row per video / link / textbook / notes / task)
-- ---------------------------------------------------------------------
create table if not exists public.online_items (
  id           uuid primary key default gen_random_uuid(),
  group_id     uuid not null references public.learner_groups (id) on delete cascade,
  module_id    uuid references public.modules (id) on delete set null,
  kind         text not null check (kind in ('video', 'link', 'textbook', 'notes', 'task')),
  title        text not null check (length(trim(title)) between 1 and 200),
  description  text check (description is null or length(description) <= 20000),
  url          text check (url is null or url ~* '^https?://'),
  file_path    text,
  file_name    text,
  due_date     date,
  total_marks  numeric(7, 2) check (total_marks is null or total_marks > 0),
  published    boolean not null default true,
  sort_order   integer not null default 0,
  created_by   uuid references auth.users (id) on delete set null default auth.uid(),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists online_items_group_idx on public.online_items (group_id, created_at desc);

drop trigger if exists online_items_updated_at on public.online_items;
create trigger online_items_updated_at before update on public.online_items
  for each row execute function public.set_updated_at();

alter table public.online_items enable row level security;

drop policy if exists online_items_read on public.online_items;
create policy online_items_read on public.online_items for select to authenticated using (
  public.is_staff_admin(auth.uid())
  or public.teaches_group(auth.uid(), group_id)
  or (published and public.learner_in_group(auth.uid(), group_id))
);
drop policy if exists online_items_insert on public.online_items;
create policy online_items_insert on public.online_items for insert to authenticated with check (
  public.is_staff_admin(auth.uid()) or public.teaches_group(auth.uid(), group_id)
);
drop policy if exists online_items_update on public.online_items;
create policy online_items_update on public.online_items for update to authenticated
  using (public.is_staff_admin(auth.uid()) or public.teaches_group(auth.uid(), group_id))
  with check (public.is_staff_admin(auth.uid()) or public.teaches_group(auth.uid(), group_id));
drop policy if exists online_items_delete on public.online_items;
create policy online_items_delete on public.online_items for delete to authenticated using (
  public.is_staff_admin(auth.uid()) or public.teaches_group(auth.uid(), group_id)
);

-- ---------------------------------------------------------------------
-- What learners hand in for a task
-- ---------------------------------------------------------------------
create table if not exists public.online_submissions (
  id            uuid primary key default gen_random_uuid(),
  item_id       uuid not null references public.online_items (id) on delete cascade,
  student_id    uuid not null references public.students (id) on delete cascade,
  answer_text   text check (answer_text is null or length(answer_text) <= 50000),
  file_path     text,
  file_name     text,
  submitted_at  timestamptz not null default now(),
  mark          numeric(7, 2) check (mark is null or mark >= 0),
  feedback      text,
  marked_by     uuid references auth.users (id) on delete set null,
  marked_at     timestamptz,
  unique (item_id, student_id)
);
create index if not exists online_submissions_item_idx on public.online_submissions (item_id);
create index if not exists online_submissions_student_idx on public.online_submissions (student_id);

-- Can this login mark the task (Management/admin or a facilitator of the class)?
create or replace function public.can_mark_online_item(_user_id uuid, _item_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.online_items i
    where i.id = _item_id
      and (public.is_staff_admin(_user_id) or public.teaches_group(_user_id, i.group_id))
  );
$$;
grant execute on function public.can_mark_online_item(uuid, uuid) to authenticated;

-- Is this the learner's own submission for a published task of their class?
create or replace function public.own_online_task(_user_id uuid, _item_id uuid, _student_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.online_items i
    join public.students s on s.id = _student_id and s.user_id = _user_id
    where i.id = _item_id and i.kind = 'task' and i.published
      and public.learner_in_group(_user_id, i.group_id)
  );
$$;
grant execute on function public.own_online_task(uuid, uuid, uuid) to authenticated;

alter table public.online_submissions enable row level security;

drop policy if exists online_submissions_read on public.online_submissions;
create policy online_submissions_read on public.online_submissions for select to authenticated using (
  public.can_mark_online_item(auth.uid(), item_id)
  or exists (select 1 from public.students s where s.id = student_id and s.user_id = auth.uid())
);
drop policy if exists online_submissions_insert on public.online_submissions;
create policy online_submissions_insert on public.online_submissions for insert to authenticated with check (
  public.own_online_task(auth.uid(), item_id, student_id) and mark is null and feedback is null and marked_at is null
);
drop policy if exists online_submissions_update on public.online_submissions;
create policy online_submissions_update on public.online_submissions for update to authenticated
  using (public.can_mark_online_item(auth.uid(), item_id) or public.own_online_task(auth.uid(), item_id, student_id))
  with check (public.can_mark_online_item(auth.uid(), item_id) or public.own_online_task(auth.uid(), item_id, student_id));
drop policy if exists online_submissions_delete on public.online_submissions;
create policy online_submissions_delete on public.online_submissions for delete to authenticated using (
  public.is_staff_admin(auth.uid())
);

-- Learners may change their answer only until it is marked, and never the mark;
-- the facilitator may only mark (not change the learner's answer).
create or replace function public.online_submission_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.can_mark_online_item(auth.uid(), new.item_id) then
    if new.item_id <> old.item_id or new.student_id <> old.student_id
       or new.answer_text is distinct from old.answer_text or new.file_path is distinct from old.file_path then
      raise exception 'The learner''s answer cannot be changed.';
    end if;
    if new.mark is distinct from old.mark or new.feedback is distinct from old.feedback then
      new.marked_by := auth.uid();
      new.marked_at := now();
    end if;
  else
    if old.marked_at is not null then
      raise exception 'This task is already marked – it can no longer be changed.';
    end if;
    if new.item_id <> old.item_id or new.student_id <> old.student_id
       or new.mark is distinct from old.mark or new.feedback is distinct from old.feedback
       or new.marked_by is distinct from old.marked_by or new.marked_at is distinct from old.marked_at then
      raise exception 'Only the facilitator can mark.';
    end if;
    new.submitted_at := now();
  end if;
  return new;
end;
$$;
drop trigger if exists online_submissions_guard on public.online_submissions;
create trigger online_submissions_guard before update on public.online_submissions
  for each row execute function public.online_submission_guard();

-- ---------------------------------------------------------------------
-- Files: bucket "online-learning" (private)
--   items/<item id>/<file>                 – work the facilitator added
--   submissions/<item id>/<student id>/<file> – what the learner handed in
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit)
values ('online-learning', 'online-learning', false, 52428800)
on conflict (id) do update set public = false, file_size_limit = 52428800;

drop policy if exists online_learning_read on storage.objects;
create policy online_learning_read on storage.objects for select to authenticated using (
  bucket_id = 'online-learning' and (
    ((storage.foldername(name))[1] = 'items'
      and exists (select 1 from public.online_items i where i.id::text = (storage.foldername(name))[2]))
    or ((storage.foldername(name))[1] = 'submissions'
      and (exists (select 1 from public.online_items i
                   where i.id::text = (storage.foldername(name))[2]
                     and public.can_mark_online_item(auth.uid(), i.id))
           or exists (select 1 from public.students s
                      where s.id::text = (storage.foldername(name))[3] and s.user_id = auth.uid())))
  )
);
drop policy if exists online_learning_insert on storage.objects;
create policy online_learning_insert on storage.objects for insert to authenticated with check (
  bucket_id = 'online-learning' and (
    ((storage.foldername(name))[1] = 'items'
      and exists (select 1 from public.online_items i
                  where i.id::text = (storage.foldername(name))[2]
                    and public.can_mark_online_item(auth.uid(), i.id)))
    or ((storage.foldername(name))[1] = 'submissions'
      and exists (select 1 from public.online_items i
                  where i.id::text = (storage.foldername(name))[2]
                    and exists (select 1 from public.students s
                                where s.id::text = (storage.foldername(name))[3]
                                  and public.own_online_task(auth.uid(), i.id, s.id))))
  )
);
drop policy if exists online_learning_delete on storage.objects;
create policy online_learning_delete on storage.objects for delete to authenticated using (
  bucket_id = 'online-learning' and (storage.foldername(name))[1] = 'items'
  and exists (select 1 from public.online_items i
              where i.id::text = (storage.foldername(name))[2]
                and public.can_mark_online_item(auth.uid(), i.id))
);
