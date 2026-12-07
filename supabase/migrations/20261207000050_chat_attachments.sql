-- =====================================================================
-- CNS-IMS · Migration 050 – documents and pictures in Messages
-- A message may carry one file (picture, PDF, Word, Excel, …, max 10 MB).
-- Files are private: only the sender and the receiver can open them.
-- Run after 049. Safe to run more than once.
-- =====================================================================

alter table public.chat_messages add column if not exists attachment_path text;
alter table public.chat_messages add column if not exists attachment_name text;
alter table public.chat_messages add column if not exists attachment_type text;
alter table public.chat_messages add column if not exists attachment_size integer;
alter table public.chat_messages alter column body set default '';

-- A message needs text or a file.
alter table public.chat_messages drop constraint if exists chat_messages_body_check;
alter table public.chat_messages drop constraint if exists chat_messages_text_or_file;
alter table public.chat_messages add constraint chat_messages_text_or_file
  check (length(body) <= 4000 and (length(trim(body)) > 0 or attachment_path is not null));

-- The file must be the sender's own upload.
alter table public.chat_messages drop constraint if exists chat_messages_own_file;
alter table public.chat_messages add constraint chat_messages_own_file
  check (attachment_path is null or split_part(attachment_path, '/', 1) = sender_id::text);

create or replace function public.guard_chat_update()
returns trigger
language plpgsql
as $$
begin
  new.sender_id := old.sender_id; new.recipient_id := old.recipient_id;
  new.body := old.body; new.created_at := old.created_at;
  new.attachment_path := old.attachment_path; new.attachment_name := old.attachment_name;
  new.attachment_type := old.attachment_type; new.attachment_size := old.attachment_size;
  return new;
end;
$$;

-- Storage: chat-files/<sender id>/<random>/<file name>
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('chat-files', 'chat-files', false, 10485760, array[
  'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic',
  'application/pdf', 'text/plain', 'text/csv',
  'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'])
on conflict (id) do update set file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Chat files: upload own" on storage.objects;
create policy "Chat files: upload own" on storage.objects for insert to authenticated
  with check (bucket_id = 'chat-files' and public.is_staff_admin(auth.uid())
              and split_part(name, '/', 1) = auth.uid()::text);

drop policy if exists "Chat files: sender and receiver read" on storage.objects;
create policy "Chat files: sender and receiver read" on storage.objects for select to authenticated
  using (bucket_id = 'chat-files' and (
    split_part(name, '/', 1) = auth.uid()::text
    or exists (select 1 from public.chat_messages m
               where m.attachment_path = storage.objects.name and m.recipient_id = auth.uid())));

-- Bell text for a file.
create or replace function public.notify_chat_message()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  who text;
begin
  begin
    select coalesce(nullif(trim(full_name), ''), email, 'Someone') into who from public.profiles where id = new.sender_id;
    delete from public.notifications
    where user_id = new.recipient_id and category = 'message' and ref_id = new.sender_id and read_at is null;
    insert into public.notifications (user_id, category, title, body, link, ref_id)
    values (new.recipient_id, 'message', 'New message from ' || coalesce(who, 'Someone'),
            left(coalesce(nullif(trim(new.body), ''), '📎 ' || coalesce(new.attachment_name, 'File')), 200),
            '/messages?with=' || new.sender_id, new.sender_id);
  exception when others then null;
  end;
  return null;
end;
$$;

-- People list: show "📎 file name" when the last message is only a file.
create or replace function public.chat_contacts()
returns table (
  user_id uuid, full_name text, email text, is_management boolean,
  last_body text, last_at timestamptz, last_from_me boolean, unread integer)
language sql
stable
security definer
set search_path = public
as $$
  with me as (select auth.uid() as id),
  people as (
    select p.id, coalesce(nullif(trim(p.full_name), ''), p.email, 'User') as full_name, p.email,
           exists (select 1 from public.user_roles r where r.user_id = p.id and r.role = 'super_admin') as is_management
    from public.profiles p, me
    where p.id <> me.id and public.is_staff_admin(p.id)
      and coalesce(p.access_status, 'approved') = 'approved'
  ),
  last as (
    select distinct on (case when m.sender_id = me.id then m.recipient_id else m.sender_id end)
           case when m.sender_id = me.id then m.recipient_id else m.sender_id end as other,
           coalesce(nullif(trim(m.body), ''), '📎 ' || coalesce(m.attachment_name, 'File')) as body,
           m.created_at, m.sender_id = me.id as from_me
    from public.chat_messages m, me
    where m.sender_id = me.id or m.recipient_id = me.id
    order by case when m.sender_id = me.id then m.recipient_id else m.sender_id end, m.created_at desc
  ),
  unread as (
    select m.sender_id as other, count(*)::int as n
    from public.chat_messages m, me
    where m.recipient_id = me.id and m.read_at is null
    group by m.sender_id
  )
  select pe.id, pe.full_name, pe.email, pe.is_management, l.body, l.created_at, coalesce(l.from_me, false), coalesce(u.n, 0)
  from people pe
  left join last l on l.other = pe.id
  left join unread u on u.other = pe.id
  where public.is_staff_admin(auth.uid())
  order by l.created_at desc nulls last, pe.is_management desc, pe.full_name;
$$;

notify pgrst, 'reload schema';
