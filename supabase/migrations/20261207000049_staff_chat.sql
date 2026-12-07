-- =====================================================================
-- CNS-IMS · Migration 049 – Messages (chat between admins and Management)
-- One-to-one conversations between the people who run the system
-- (administrators and Management). Every Management login has its own
-- conversations: a person sees only the messages they sent or received.
-- Messages cannot be edited or deleted (they are a record).
-- Run after 045. Safe to run more than once.
-- =====================================================================

create table if not exists public.chat_messages (
  id            uuid primary key default gen_random_uuid(),
  sender_id     uuid not null references auth.users (id) on delete cascade default auth.uid(),
  recipient_id  uuid not null references auth.users (id) on delete cascade,
  body          text not null check (length(trim(body)) between 1 and 4000),
  created_at    timestamptz not null default now(),
  read_at       timestamptz,
  check (sender_id <> recipient_id)
);
create index if not exists chat_messages_pair_idx on public.chat_messages (least(sender_id, recipient_id), greatest(sender_id, recipient_id), created_at desc);
create index if not exists chat_messages_unread_idx on public.chat_messages (recipient_id) where read_at is null;

alter table public.chat_messages enable row level security;

drop policy if exists "Chat: own messages" on public.chat_messages;
create policy "Chat: own messages" on public.chat_messages
  for select to authenticated using (sender_id = auth.uid() or recipient_id = auth.uid());

drop policy if exists "Chat: send" on public.chat_messages;
create policy "Chat: send" on public.chat_messages
  for insert to authenticated with check (
    sender_id = auth.uid()
    and public.is_staff_admin(auth.uid())
    and public.is_staff_admin(recipient_id));

drop policy if exists "Chat: mark read" on public.chat_messages;
create policy "Chat: mark read" on public.chat_messages
  for update to authenticated using (recipient_id = auth.uid()) with check (recipient_id = auth.uid());
-- No delete policy: messages are kept.

-- Only "read" may change, and only by the person who received it.
create or replace function public.guard_chat_update()
returns trigger
language plpgsql
as $$
begin
  new.sender_id := old.sender_id; new.recipient_id := old.recipient_id;
  new.body := old.body; new.created_at := old.created_at;
  return new;
end;
$$;
drop trigger if exists chat_messages_guard on public.chat_messages;
create trigger chat_messages_guard before update on public.chat_messages
  for each row execute function public.guard_chat_update();

-- The bell: "New message from …" (one notice per conversation, kept up to date).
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
    -- Replace the earlier unread notice from the same person.
    delete from public.notifications
    where user_id = new.recipient_id and category = 'message' and ref_id = new.sender_id and read_at is null;
    insert into public.notifications (user_id, category, title, body, link, ref_id)
    values (new.recipient_id, 'message', 'New message from ' || coalesce(who, 'Someone'),
            left(new.body, 200), '/messages?with=' || new.sender_id, new.sender_id);
  exception when others then null;
  end;
  return null;
end;
$$;
drop trigger if exists chat_messages_notify on public.chat_messages;
create trigger chat_messages_notify after insert on public.chat_messages
  for each row execute function public.notify_chat_message();

-- People you can chat to, with the last message and how many are unread.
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
           m.body, m.created_at, m.sender_id = me.id as from_me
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
revoke execute on function public.chat_contacts() from public, anon;
grant execute on function public.chat_contacts() to authenticated;

-- Live updates.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'chat_messages') then
    execute 'alter publication supabase_realtime add table public.chat_messages';
  end if;
end $$;

notify pgrst, 'reload schema';
