-- =====================================================================
-- CNS-IMS · Migration 116 · Learner messages: own facilitator and classmates
--   A learner can message:
--     * the facilitator(s) selected for them – the learner's own facilitator,
--       the facilitator of their class, or the facilitator allocated to a
--       module of their class (no longer every facilitator of the course);
--     * their classmates (learners in the same class);
--     * the office (administrators) – for fees, payments and proof of payment;
--     * and reply to staff who wrote to them.
--   Staff rules are unchanged.
--
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- =====================================================================

-- Is _fac a facilitator selected for the learner with login _learner?
create or replace function public.selected_facilitator_of(_fac uuid, _learner uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.students s
    left join public.learner_groups g on g.id = s.group_id
    where s.user_id = _learner and s.status in ('active', 'pending')
      and (s.facilitator_id = _fac
           or g.facilitator_id = _fac
           or exists (select 1 from public.group_modules gm where gm.group_id = s.group_id and gm.facilitator_id = _fac)));
$$;
grant execute on function public.selected_facilitator_of(uuid, uuid) to authenticated;

-- Are the logins _a and _b learners in the same class?
create or replace function public.classmates(_a uuid, _b uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.students s1
    join public.students s2 on s2.group_id = s1.group_id
    where s1.user_id = _a and s2.user_id = _b and s1.group_id is not null
      and s1.status in ('active', 'pending') and s2.status in ('active', 'pending'));
$$;
grant execute on function public.classmates(uuid, uuid) to authenticated;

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
    -- learners: the office, their selected facilitator(s), their classmates, and a reply to staff who wrote to them
    or (exists (select 1 from public.students s where s.user_id = _a) and (
        public.has_role(_b, 'admin')
        or (public.has_role(_b, 'facilitator') and public.selected_facilitator_of(_b, _a))
        or public.classmates(_a, _b)
        or (exists (select 1 from public.chat_messages m where m.sender_id = _b and m.recipient_id = _a)
            and (public.is_staff_admin(_b) or public.has_role(_b, 'facilitator')))))
  );
$$;
grant execute on function public.can_chat(uuid, uuid) to authenticated;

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
    -- a learner's classmates (same class, active or pending, with a login) (update 116)
    select s2.user_id from me, public.students s1
    join public.students s2 on s2.group_id = s1.group_id
    where s1.user_id = me.id and s1.group_id is not null
      and s2.user_id is not null and s2.user_id <> me.id and s2.status in ('active', 'pending')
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
