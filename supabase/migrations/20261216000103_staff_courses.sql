-- =====================================================================
-- Update 103: the course(s) a staff member teaches – chosen when you
-- register them, also before they have a login.
--
-- A facilitator who teaches a course sees the learners of that course
-- (and its classes) once their login is linked, and those learners see
-- that facilitator (Messages etc.). Nothing else has to be set up.
-- Safe to run more than once.
-- =====================================================================

create table if not exists public.staff_courses (
  staff_id          uuid not null references public.staff_members (id) on delete cascade,
  qualification_id  uuid not null references public.qualifications (id) on delete cascade,
  created_at        timestamptz not null default now(),
  primary key (staff_id, qualification_id)
);
create index if not exists staff_courses_qual_idx on public.staff_courses (qualification_id);
alter table public.staff_courses enable row level security;

drop policy if exists "Staff courses: admins manage" on public.staff_courses;
create policy "Staff courses: admins manage" on public.staff_courses for all to authenticated
  using (public.is_staff_admin(auth.uid())) with check (public.is_staff_admin(auth.uid()));
drop policy if exists "Staff courses: own read" on public.staff_courses;
create policy "Staff courses: own read" on public.staff_courses for select to authenticated
  using (exists (select 1 from public.staff_members sm where sm.id = staff_id and sm.user_id = auth.uid()));

-- Does this login teach this course (through their staff record)?
create or replace function public.teaches_course(_user_id uuid, _qualification_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select _user_id is not null and _qualification_id is not null and exists (
    select 1 from public.staff_courses sc
    join public.staff_members sm on sm.id = sc.staff_id
    where sm.user_id = _user_id and sm.is_active and sc.qualification_id = _qualification_id);
$$;
grant execute on function public.teaches_course(uuid, uuid) to authenticated;

-- A class is "theirs" also when they teach its course.
create or replace function public.teaches_group(_user_id uuid, _group_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.learner_groups g where g.id = _group_id and g.facilitator_id = _user_id)
      or exists (select 1 from public.group_modules gm where gm.group_id = _group_id and gm.facilitator_id = _user_id)
      or exists (select 1 from public.learner_groups g where g.id = _group_id and public.teaches_course(_user_id, g.qualification_id));
$$;

-- A learner is "theirs" also when they are on a course they teach (even before being placed in a class).
create or replace function public.facilitates_student(_user_id uuid, _student_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.students s
    where s.id = _student_id
      and (s.facilitator_id = _user_id
           or (s.group_id is not null and public.teaches_group(_user_id, s.group_id))
           or public.teaches_course(_user_id, s.qualification_id))
  ) or exists (
    select 1 from public.student_courses c
    where c.student_id = _student_id and c.status = 'active'
      and c.group_id is not null and public.teaches_group(_user_id, c.group_id)
  );
$$;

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
      and (s.facilitator_id = _a
           or (s.group_id is not null and public.teaches_group(_a, s.group_id))
           or public.teaches_course(_a, s.qualification_id)));
$$;

-- Learners see the facilitators of their course in Messages.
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
    -- facilitators who teach the learner's course (update 103)
    select sm.user_id from me, public.students s
    join public.staff_courses sc on sc.qualification_id = s.qualification_id
    join public.staff_members sm on sm.id = sc.staff_id
    where s.user_id = me.id and sm.user_id is not null and sm.is_active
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

notify pgrst, 'reload schema';
