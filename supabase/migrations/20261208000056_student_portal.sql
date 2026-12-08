-- =====================================================================
-- CNS-IMS · Migration 056 – Student portal
--  1. Online classes: a class session can be online (Teams, Google Meet,
--     Zoom, …) with a meeting link. The facilitator (or an administrator)
--     schedules it; the learners of the class are notified in their portal,
--     and again if it is changed or cancelled. Every online class stays in
--     the history (scheduled / held / cancelled).
--  2. Absence reasons: a learner marked ABSENT must give a reason AND upload
--     proof (doctor's letter, death certificate, …). Word of mouth or a
--     message is not accepted. An administrator (or the class facilitator)
--     accepts it (the register then shows "excused") or rejects it.
--  3. Messages for learners: a learner can message the administrators and
--     their own facilitator(s), and reply to anyone who wrote to them.
--     Facilitators can message their own learners and the administrators.
--  4. Notices: Management, administrators (and facilitators, for their own
--     classes) post a notice; it shows on the learners' portal home and
--     every learner it is meant for gets a portal notification.
-- Run after 055. Safe to run more than once.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Online classes
-- ---------------------------------------------------------------------
alter table public.class_sessions add column if not exists delivery text not null default 'in_person';
alter table public.class_sessions add column if not exists platform text;
alter table public.class_sessions add column if not exists meeting_url text;
alter table public.class_sessions add column if not exists meeting_details text;
alter table public.class_sessions add column if not exists topic text;
alter table public.class_sessions add column if not exists status text not null default 'held';
alter table public.class_sessions add column if not exists cancel_reason text;
alter table public.class_sessions add column if not exists recording_url text;
alter table public.class_sessions add column if not exists status_changed_at timestamptz;

alter table public.class_sessions drop constraint if exists class_sessions_delivery_check;
alter table public.class_sessions add constraint class_sessions_delivery_check check (delivery in ('in_person', 'online'));
alter table public.class_sessions drop constraint if exists class_sessions_platform_check;
alter table public.class_sessions add constraint class_sessions_platform_check
  check (platform is null or platform in ('teams', 'google_meet', 'zoom', 'other'));
alter table public.class_sessions drop constraint if exists class_sessions_status_check;
alter table public.class_sessions add constraint class_sessions_status_check check (status in ('scheduled', 'held', 'cancelled'));
alter table public.class_sessions drop constraint if exists class_sessions_online_link;
alter table public.class_sessions add constraint class_sessions_online_link
  check (delivery <> 'online' or status = 'cancelled' or (meeting_url ~* '^https://[^\s]+$' and platform is not null));
alter table public.class_sessions drop constraint if exists class_sessions_links_https;
alter table public.class_sessions add constraint class_sessions_links_https
  check ((meeting_url is null or meeting_url ~* '^https://[^\s]+$') and (recording_url is null or recording_url ~* '^https://[^\s]+$'));

create index if not exists class_sessions_status_idx on public.class_sessions (status, session_date);

create or replace function public.platform_label(_p text)
returns text
language sql
immutable
as $$
  select case _p when 'teams' then 'Microsoft Teams' when 'google_meet' then 'Google Meet' when 'zoom' then 'Zoom' else 'Online' end;
$$;

-- Tell the learners of the class (and the facilitator, when someone else did it).
create or replace function public.notify_class_session()
returns trigger
language plpgsql
as $$
begin
  if new.status is distinct from old.status then new.status_changed_at := now(); end if;
  return new;
end;
$$;

create or replace function public.notify_class_session_after()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  g text;
  what text;
  title text;
  body text;
  st record;
  label text;
begin
  if new.delivery <> 'online' and coalesce(old.delivery, 'in_person') <> 'online' then return null; end if;
  if tg_op = 'INSERT' and new.status <> 'scheduled' then return null; end if;

  select name into g from public.learner_groups where id = new.group_id;
  select coalesce(m.code || ' · ', '') || m.title into what from public.modules m where m.id = new.module_id;
  label := coalesce(nullif(trim(new.topic), ''), what, 'Online class');

  if tg_op = 'INSERT' then
    title := 'Online class: ' || label;
    body := to_char(new.session_date, 'Dy DD Mon YYYY') || ' ' || to_char(new.start_time, 'HH24:MI') || '–' || to_char(new.end_time, 'HH24:MI')
            || ' on ' || public.platform_label(new.platform) || '. Open My classes for the link.';
    perform public.record_event('classes', 'create', 'online_class', new.id::text,
      label || ' – ' || coalesce(g, 'class'), to_char(new.session_date, 'DD Mon YYYY') || ' ' || to_char(new.start_time, 'HH24:MI') || ', ' || public.platform_label(new.platform));
  elsif new.status = 'cancelled' and old.status <> 'cancelled' then
    title := 'Cancelled: ' || label;
    body := 'The online class on ' || to_char(new.session_date, 'Dy DD Mon') || ' at ' || to_char(new.start_time, 'HH24:MI') || ' is cancelled.'
            || coalesce(' Reason: ' || nullif(trim(new.cancel_reason), ''), '');
    perform public.record_event('classes', 'cancel', 'online_class', new.id::text, label || ' – ' || coalesce(g, 'class'), new.cancel_reason);
  elsif new.status = 'held' and old.status = 'scheduled' then
    perform public.record_event('classes', 'status', 'online_class', new.id::text, label || ' – ' || coalesce(g, 'class'), 'Class held');
    return null;
  elsif new.status = 'scheduled' and (new.session_date, new.start_time, new.end_time, new.meeting_url, new.platform)
          is distinct from (old.session_date, old.start_time, old.end_time, old.meeting_url, old.platform) then
    title := 'Changed: ' || label;
    body := 'New details: ' || to_char(new.session_date, 'Dy DD Mon YYYY') || ' ' || to_char(new.start_time, 'HH24:MI') || '–' || to_char(new.end_time, 'HH24:MI')
            || ' on ' || public.platform_label(new.platform) || '. Open My classes for the link.';
    perform public.record_event('classes', 'status', 'online_class', new.id::text, label || ' – ' || coalesce(g, 'class'), 'Date, time or link changed');
  elsif new.recording_url is not null and old.recording_url is null then
    title := 'Recording available: ' || label;
    body := 'The recording of the class on ' || to_char(new.session_date, 'DD Mon') || ' is in My classes.';
  else
    return null;
  end if;

  for st in select s.user_id from public.students s
            where s.group_id = new.group_id and s.user_id is not null and s.status in ('active', 'pending') loop
    perform public.notify_user(st.user_id, 'class', title, body, '/my-classes', new.id);
  end loop;
  if new.facilitator_id is distinct from auth.uid() then
    perform public.notify_user(new.facilitator_id, 'class', title, coalesce(g, '') || ' · ' || body, '/online-classes', new.id);
  end if;
  return null;
end;
$$;

drop trigger if exists class_sessions_status_stamp on public.class_sessions;
create trigger class_sessions_status_stamp before update on public.class_sessions
  for each row execute function public.notify_class_session();
drop trigger if exists class_sessions_notify on public.class_sessions;
create trigger class_sessions_notify after insert or update on public.class_sessions
  for each row execute function public.notify_class_session_after();

-- Taking the register of a scheduled class means it was held.
create or replace function public.attendance_marks_held()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.class_sessions set status = 'held' where id = new.session_id and status = 'scheduled';
  return null;
end;
$$;
drop trigger if exists attendance_marks_held on public.attendance;
create trigger attendance_marks_held after insert on public.attendance
  for each row execute function public.attendance_marks_held();

-- ---------------------------------------------------------------------
-- 2. Absence reasons with proof
-- ---------------------------------------------------------------------
create table if not exists public.absence_reasons (
  id             uuid primary key default gen_random_uuid(),
  attendance_id  uuid not null references public.attendance (id) on delete cascade,
  student_id     uuid not null references public.students (id) on delete cascade,
  session_id     uuid not null references public.class_sessions (id) on delete cascade,
  reason_type    text not null check (reason_type in ('sick', 'family', 'bereavement', 'transport', 'appointment', 'other')),
  reason         text not null check (length(trim(reason)) between 5 and 2000),
  file_path      text not null,
  file_name      text,
  file_type      text,
  status         text not null default 'pending' check (status in ('pending', 'accepted', 'rejected')),
  review_note    text,
  reviewed_by    uuid references auth.users (id) on delete set null,
  reviewed_at    timestamptz,
  created_by     uuid references auth.users (id) on delete set null default auth.uid(),
  created_at     timestamptz not null default now()
);
create index if not exists absence_reasons_student_idx on public.absence_reasons (student_id, created_at desc);
create index if not exists absence_reasons_pending_idx on public.absence_reasons (status) where status = 'pending';
-- One open (or accepted) reason per absence; after a rejection a new one may be sent.
create unique index if not exists absence_reasons_one_open on public.absence_reasons (attendance_id) where status in ('pending', 'accepted');

alter table public.absence_reasons enable row level security;

drop policy if exists "Absence reasons: learner reads own" on public.absence_reasons;
create policy "Absence reasons: learner reads own" on public.absence_reasons for select to authenticated
  using (exists (select 1 from public.students s where s.id = student_id and s.user_id = auth.uid()));
drop policy if exists "Absence reasons: staff read" on public.absence_reasons;
create policy "Absence reasons: staff read" on public.absence_reasons for select to authenticated
  using (public.is_staff_admin(auth.uid())
         or exists (select 1 from public.class_sessions cs where cs.id = session_id
                    and public.has_role(auth.uid(), 'facilitator') and public.teaches_group(auth.uid(), cs.group_id)));
-- Writing only through submit_absence_reason / review_absence_reason.

-- Proof files: absence-proofs/<learner's login id>/<random>/<file name>
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('absence-proofs', 'absence-proofs', false, 10485760, array[
  'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf',
  'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'])
on conflict (id) do update set file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Absence proofs: learner uploads own" on storage.objects;
create policy "Absence proofs: learner uploads own" on storage.objects for insert to authenticated
  with check (bucket_id = 'absence-proofs' and split_part(name, '/', 1) = auth.uid()::text
              and exists (select 1 from public.students s where s.user_id = auth.uid()));
drop policy if exists "Absence proofs: read" on storage.objects;
create policy "Absence proofs: read" on storage.objects for select to authenticated
  using (bucket_id = 'absence-proofs' and (
    split_part(name, '/', 1) = auth.uid()::text
    or public.is_staff_admin(auth.uid())
    or exists (select 1 from public.absence_reasons a join public.class_sessions cs on cs.id = a.session_id
               where a.file_path = storage.objects.name
                 and public.has_role(auth.uid(), 'facilitator') and public.teaches_group(auth.uid(), cs.group_id))));

create or replace function public.submit_absence_reason(
  _attendance_id uuid, _reason_type text, _reason text, _file_path text, _file_name text default null, _file_type text default null)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  a record;
  new_id uuid;
  who text;
  fac uuid;
begin
  select at.id, at.status, at.session_id, s.id as student_id, s.first_names || ' ' || s.surname as name, s.student_number,
         cs.session_date, cs.group_id, cs.facilitator_id
    into a
  from public.attendance at
  join public.students s on s.id = at.student_id
  join public.class_sessions cs on cs.id = at.session_id
  where at.id = _attendance_id and s.user_id = auth.uid();
  if a.id is null then raise exception 'This absence was not found on your file.'; end if;
  if a.status <> 'absent' then raise exception 'A reason is only needed when you were marked absent.'; end if;
  if coalesce(trim(_file_path), '') = '' or split_part(_file_path, '/', 1) <> auth.uid()::text then
    raise exception 'Please upload proof (a doctor''s letter or other document). A reason without proof is not accepted.';
  end if;
  if not exists (select 1 from storage.objects o where o.bucket_id = 'absence-proofs' and o.name = _file_path) then
    raise exception 'The proof file was not uploaded. Please try again.';
  end if;
  if length(trim(coalesce(_reason, ''))) < 5 then raise exception 'Please explain the reason in a few words.'; end if;
  if exists (select 1 from public.absence_reasons r where r.attendance_id = _attendance_id and r.status in ('pending', 'accepted')) then
    raise exception 'A reason for this absence was already sent.';
  end if;

  insert into public.absence_reasons (attendance_id, student_id, session_id, reason_type, reason, file_path, file_name, file_type)
  values (_attendance_id, a.student_id, a.session_id, _reason_type, trim(_reason), _file_path, left(_file_name, 200), left(_file_type, 100))
  returning id into new_id;

  who := a.name || ' (' || a.student_number || ')';
  perform public.notify_roles(array['super_admin', 'admin']::public.app_role[], 'absence',
    'Absence proof to check: ' || who, 'Absent on ' || to_char(a.session_date, 'DD Mon YYYY') || ' – ' || left(trim(_reason), 150),
    '/attendance/reasons', new_id);
  for fac in select distinct f from (
      select a.facilitator_id as f
      union select g.facilitator_id from public.learner_groups g where g.id = a.group_id) x where f is not null loop
    if not public.is_staff_admin(fac) then
      perform public.notify_user(fac, 'absence', 'Absence proof to check: ' || who,
        'Absent on ' || to_char(a.session_date, 'DD Mon YYYY') || ' – ' || left(trim(_reason), 150), '/attendance/reasons', new_id);
    end if;
  end loop;
  perform public.record_event('classes', 'submit', 'absence_reason', new_id::text, who, 'Absent ' || to_char(a.session_date, 'DD Mon YYYY'));
  return new_id;
end;
$$;
revoke all on function public.submit_absence_reason(uuid, text, text, text, text, text) from public, anon;
grant execute on function public.submit_absence_reason(uuid, text, text, text, text, text) to authenticated;

create or replace function public.review_absence_reason(_id uuid, _accept boolean, _note text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
begin
  select ar.*, cs.group_id, cs.session_date, s.user_id as learner_user, s.first_names || ' ' || s.surname as name, s.student_number
    into r
  from public.absence_reasons ar
  join public.class_sessions cs on cs.id = ar.session_id
  join public.students s on s.id = ar.student_id
  where ar.id = _id;
  if r.id is null then raise exception 'Not found.'; end if;
  if not (public.is_staff_admin(auth.uid())
          or (public.has_role(auth.uid(), 'facilitator') and public.teaches_group(auth.uid(), r.group_id))) then
    raise exception 'Only administrators or the class facilitator can check absence reasons.';
  end if;
  if r.status <> 'pending' then raise exception 'This reason was already checked.'; end if;
  if not _accept and length(trim(coalesce(_note, ''))) < 3 then
    raise exception 'Please say why the proof is not accepted, so the learner knows what to do.';
  end if;

  update public.absence_reasons
     set status = case when _accept then 'accepted' else 'rejected' end,
         review_note = nullif(trim(_note), ''), reviewed_by = auth.uid(), reviewed_at = now()
   where id = _id;
  if _accept then
    update public.attendance set status = 'excused',
           notes = trim(both ' ' from coalesce(notes, '') || ' Excused – proof accepted ' || to_char(now(), 'DD Mon YYYY') || '.')
     where id = r.attendance_id;
  end if;
  perform public.close_notifications(_id);
  perform public.notify_user(r.learner_user, 'absence',
    case when _accept then 'Absence excused' else 'Absence proof not accepted' end,
    'Your absence on ' || to_char(r.session_date, 'DD Mon YYYY') ||
      case when _accept then ' is now marked as excused.' else ' is still unexcused.' || coalesce(' ' || rtrim(nullif(trim(_note), ''), '.') || '.', '') || ' You can send new proof.' end,
    '/my-attendance', _id);
  perform public.record_event('classes', case when _accept then 'approve' else 'reject' end, 'absence_reason', _id::text,
    r.name || ' (' || r.student_number || ')', 'Absent ' || to_char(r.session_date, 'DD Mon YYYY') || coalesce(' – ' || nullif(trim(_note), ''), ''));
end;
$$;
revoke all on function public.review_absence_reason(uuid, boolean, text) from public, anon;
grant execute on function public.review_absence_reason(uuid, boolean, text) to authenticated;

-- ---------------------------------------------------------------------
-- 3. Messages for learners and facilitators
-- ---------------------------------------------------------------------
-- Does _a teach the learner whose login is _b?
create or replace function public.teaches_learner_login(_a uuid, _b uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.students s
    where s.user_id = _b and s.status in ('active', 'pending')
      and (s.facilitator_id = _a or (s.group_id is not null and public.teaches_group(_a, s.group_id))));
$$;

-- May _a start or continue a conversation with _b?
create or replace function public.can_chat(_a uuid, _b uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select _a is not null and _b is not null and _a <> _b and (
    -- administrators and Management: all staff and every learner with a login
    (public.is_staff_admin(_a) and (
        public.is_staff_admin(_b) or public.has_role(_b, 'facilitator')
        or exists (select 1 from public.students s where s.user_id = _b)))
    -- facilitators: the office and their own learners
    or (public.has_role(_a, 'facilitator') and (public.is_staff_admin(_b) or public.teaches_learner_login(_a, _b)))
    -- learners: the administrators and their own facilitators, and a reply to anyone who wrote to them
    or (exists (select 1 from public.students s where s.user_id = _a) and (
        public.has_role(_b, 'admin')
        or public.teaches_learner_login(_b, _a)
        or exists (select 1 from public.chat_messages m where m.sender_id = _b and m.recipient_id = _a)))
  );
$$;
grant execute on function public.can_chat(uuid, uuid) to authenticated;

drop policy if exists "Chat: send" on public.chat_messages;
create policy "Chat: send" on public.chat_messages
  for insert to authenticated with check (sender_id = auth.uid() and public.can_chat(auth.uid(), recipient_id));

drop policy if exists "Chat files: upload own" on storage.objects;
create policy "Chat files: upload own" on storage.objects for insert to authenticated
  with check (bucket_id = 'chat-files' and split_part(name, '/', 1) = auth.uid()::text
              and (public.is_staff_admin(auth.uid()) or public.has_role(auth.uid(), 'facilitator')
                   or exists (select 1 from public.students s where s.user_id = auth.uid())));

-- People list. "kind": management / admin / facilitator / learner. "detail": class or student number.
drop function if exists public.chat_contacts();
drop function if exists public.chat_contacts(uuid);
create or replace function public.chat_contacts(_with uuid default null)
returns table (
  user_id uuid, full_name text, email text, is_management boolean, kind text, detail text,
  last_body text, last_at timestamptz, last_from_me boolean, unread integer)
language sql
stable
security definer
set search_path = public
as $$
  with me as (select auth.uid() as id),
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
  ),
  candidates as (
    -- staff with an approved login
    select p.id from public.profiles p, me
    where p.id <> me.id and coalesce(p.access_status, 'approved') = 'approved'
      and (public.is_staff_admin(p.id) or public.has_role(p.id, 'facilitator'))
    union
    -- a facilitator's own learners; a learner's own facilitators
    select s.user_id from public.students s, me
    where s.user_id is not null and public.has_role(me.id, 'facilitator') and public.teaches_learner_login(me.id, s.user_id)
    union
    select x.f from me, public.students s
    cross join lateral (select s.facilitator_id as f
                        union select g.facilitator_id from public.learner_groups g where g.id = s.group_id
                        union select gm.facilitator_id from public.group_modules gm where gm.group_id = s.group_id) x
    where s.user_id = me.id and x.f is not null
    union
    select l.other from last l
    union
    select _with where _with is not null
  ),
  people as (
    select p.id, coalesce(nullif(trim(p.full_name), ''), nullif(trim(st.first_names || ' ' || st.surname), ''), p.email, 'User') as full_name,
           p.email,
           public.has_role(p.id, 'super_admin') as is_management,
           case when public.has_role(p.id, 'super_admin') then 'management'
                when public.has_role(p.id, 'admin') then 'admin'
                when public.has_role(p.id, 'facilitator') then 'facilitator'
                when st.id is not null then 'learner' else 'staff' end as kind,
           case when st.id is not null then st.student_number || coalesce(' · ' || g.name, '') end as detail
    from candidates c
    join public.profiles p on p.id = c.id
    left join public.students st on st.user_id = p.id
    left join public.learner_groups g on g.id = st.group_id
    , me
    where public.can_chat(me.id, p.id)
  )
  select pe.id, pe.full_name, pe.email, pe.is_management, pe.kind, pe.detail,
         l.body, l.created_at, coalesce(l.from_me, false), coalesce(u.n, 0)
  from people pe
  left join last l on l.other = pe.id
  left join unread u on u.other = pe.id
  order by l.created_at desc nulls last, pe.is_management desc, pe.kind, pe.full_name;
$$;
grant execute on function public.chat_contacts(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 4. Notices for learners
-- ---------------------------------------------------------------------
create table if not exists public.notices (
  id          uuid primary key default gen_random_uuid(),
  title       text not null check (length(trim(title)) between 2 and 150),
  body        text not null check (length(trim(body)) between 2 and 4000),
  group_id    uuid references public.learner_groups (id) on delete cascade, -- empty = all learners
  important   boolean not null default false,
  show_until  date,
  created_by  uuid references auth.users (id) on delete set null default auth.uid(),
  created_at  timestamptz not null default now()
);
create index if not exists notices_created_idx on public.notices (created_at desc);
alter table public.notices enable row level security;

drop policy if exists "Notices: office manages" on public.notices;
create policy "Notices: office manages" on public.notices for all to authenticated
  using (public.is_staff_admin(auth.uid())) with check (public.is_staff_admin(auth.uid()));
drop policy if exists "Notices: facilitators read" on public.notices;
create policy "Notices: facilitators read" on public.notices for select to authenticated
  using (public.has_role(auth.uid(), 'facilitator') and (group_id is null or public.teaches_group(auth.uid(), group_id)));
drop policy if exists "Notices: facilitators post to own classes" on public.notices;
create policy "Notices: facilitators post to own classes" on public.notices for insert to authenticated
  with check (public.has_role(auth.uid(), 'facilitator') and group_id is not null
              and public.teaches_group(auth.uid(), group_id) and created_by = auth.uid());
drop policy if exists "Notices: facilitators remove own" on public.notices;
create policy "Notices: facilitators remove own" on public.notices for delete to authenticated
  using (created_by = auth.uid() and public.has_role(auth.uid(), 'facilitator'));
drop policy if exists "Notices: learners read theirs" on public.notices;
create policy "Notices: learners read theirs" on public.notices for select to authenticated
  using (exists (select 1 from public.students s where s.user_id = auth.uid()
                 and (notices.group_id is null or notices.group_id = s.group_id)));

create or replace function public.notify_notice()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  st record;
begin
  for st in select s.user_id from public.students s
            where s.user_id is not null and s.status in ('active', 'pending')
              and (new.group_id is null or s.group_id = new.group_id) loop
    perform public.notify_user(st.user_id, 'notice', case when new.important then 'Important: ' else 'Notice: ' end || new.title,
      left(new.body, 300), '/my-file', new.id);
  end loop;
  return null;
end;
$$;
drop trigger if exists notices_notify on public.notices;
create trigger notices_notify after insert on public.notices
  for each row execute function public.notify_notice();

notify pgrst, 'reload schema';
