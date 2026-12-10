-- =====================================================================
-- CNS-IMS · Update 078 · Applicant messages in the system
-- Emails that applicants / learners send back to us (replies to our
-- emails), and messages they write on their "Track my application" page,
-- are kept here and shown on their application – no more replies landing
-- in a separate Gmail inbox. Staff answer from the system.
--   direction 'in'  = from the applicant / learner
--   direction 'out' = our answer (sent by email)
--   via 'email' | 'page' | 'system'
-- =====================================================================
create table if not exists public.inbox_messages (
  id              uuid primary key default gen_random_uuid(),
  application_id  uuid references public.applications (id) on delete set null,
  student_id      uuid references public.students (id) on delete set null,
  direction       text not null default 'in' check (direction in ('in', 'out')),
  via             text not null default 'email' check (via in ('email', 'page', 'system')),
  from_email      text,
  from_name       text,
  to_email        text,
  subject         text,
  body_text       text,
  body_html       text,
  attachments     jsonb not null default '[]'::jsonb,   -- [{name, path, size, type}]
  message_id      text,
  sent_by         uuid references auth.users (id) on delete set null,
  read_at         timestamptz,
  created_at      timestamptz not null default now()
);
create index if not exists inbox_messages_app_idx on public.inbox_messages (application_id, created_at);
create index if not exists inbox_messages_student_idx on public.inbox_messages (student_id, created_at);
create index if not exists inbox_messages_unread_idx on public.inbox_messages (created_at desc) where read_at is null and direction = 'in';
create unique index if not exists inbox_messages_msgid_idx on public.inbox_messages (message_id) where message_id is not null;

alter table public.inbox_messages enable row level security;
drop policy if exists "Inbox: staff read" on public.inbox_messages;
create policy "Inbox: staff read" on public.inbox_messages for select to authenticated
  using (public.is_staff_admin(auth.uid()));
drop policy if exists "Inbox: staff update" on public.inbox_messages;
create policy "Inbox: staff update" on public.inbox_messages for update to authenticated
  using (public.is_staff_admin(auth.uid())) with check (public.is_staff_admin(auth.uid()));
grant select, update on public.inbox_messages to authenticated;

-- The address applicants' replies go to (set up in Brevo, see the README).
alter table public.institution_settings add column if not exists reply_inbox text;

-- Which application / learner does an incoming email belong to?
-- 1) a reference number (APP…) in the subject or text, 2) the sender's email.
create or replace function public.match_inbox_sender(_email text, _text text)
returns table (application_id uuid, student_id uuid)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  _app uuid;
  _stu uuid;
  _ref text;
begin
  _ref := upper(substring(coalesce(_text, '') from '(?i)\m(APP[0-9][0-9A-Z-]{3,})\M'));
  if _ref is not null then
    select a.id, a.student_id into _app, _stu from public.applications a where upper(a.reference_number) = _ref limit 1;
  end if;
  if _app is null and coalesce(trim(_email), '') <> '' then
    select a.id, a.student_id into _app, _stu from public.applications a
     where lower(trim(a.email)) = lower(trim(_email))
     order by a.created_at desc limit 1;
  end if;
  if _stu is null and coalesce(trim(_email), '') <> '' then
    select s.id into _stu from public.students s where lower(trim(s.email)) = lower(trim(_email))
     order by s.created_at desc limit 1;
  end if;
  application_id := _app; student_id := _stu;
  return next;
end;
$$;
revoke all on function public.match_inbox_sender(text, text) from public, anon, authenticated;

-- Find an application from the "Track my application" page details.
create or replace function public.application_from_tracking(p_token uuid, p_reference text, p_id_number text)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select id from public.applications
   where (p_token is not null and tracking_token = p_token)
      or (p_token is null and coalesce(trim(p_reference), '') <> '' and coalesce(trim(p_id_number), '') <> ''
          and upper(reference_number) = upper(trim(p_reference))
          and replace(id_number, ' ', '') = replace(trim(p_id_number), ' ', ''))
   limit 1;
$$;
revoke all on function public.application_from_tracking(uuid, text, text) from public, anon, authenticated;

-- The conversation, for the applicant's "Track my application" page.
create or replace function public.application_messages(
  p_token uuid default null, p_reference text default null, p_id_number text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare _id uuid := public.application_from_tracking(p_token, p_reference, p_id_number);
begin
  if _id is null then return '[]'::jsonb; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', m.id, 'mine', m.direction = 'in', 'body', coalesce(m.body_text, ''),
      'subject', m.subject, 'at', m.created_at,
      'files', (select coalesce(jsonb_agg(f->>'name'), '[]'::jsonb) from jsonb_array_elements(m.attachments) f))
      order by m.created_at)
    from public.inbox_messages m where m.application_id = _id), '[]'::jsonb);
end;
$$;
revoke all on function public.application_messages(uuid, text, text) from public;
grant execute on function public.application_messages(uuid, text, text) to anon, authenticated;

-- The applicant writes to us from their "Track my application" page.
create or replace function public.post_application_message(
  p_body text, p_token uuid default null, p_reference text default null, p_id_number text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  _id uuid := public.application_from_tracking(p_token, p_reference, p_id_number);
  a public.applications;
  _body text := left(trim(coalesce(p_body, '')), 4000);
begin
  if _id is null then raise exception 'Application not found.'; end if;
  if length(_body) < 2 then raise exception 'Please type your message.'; end if;
  if (select count(*) from public.inbox_messages
       where application_id = _id and direction = 'in' and via = 'page' and created_at > now() - interval '1 day') >= 15 then
    raise exception 'You have sent many messages today. Please wait for our answer.';
  end if;
  select * into a from public.applications where id = _id;
  insert into public.inbox_messages (application_id, student_id, direction, via, from_email, from_name, subject, body_text)
  values (_id, a.student_id, 'in', 'page', a.email, trim(a.first_names || ' ' || a.surname),
          'Message from the application page (' || a.reference_number || ')', _body);
  return public.application_messages(p_token, p_reference, p_id_number);
end;
$$;
revoke all on function public.post_application_message(text, uuid, text, text) from public;
grant execute on function public.post_application_message(text, uuid, text, text) to anon, authenticated;

notify pgrst, 'reload schema';
