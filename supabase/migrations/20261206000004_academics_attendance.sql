-- =====================================================================
-- CNS-IMS · Migration 004 · Academic structure & Attendance
--   * curriculum modules per qualification: Knowledge (KM), Practical (PM),
--     Work Experience (WM), with hours, credits and study units / topics
--   * facilitator allocation per group and module
--   * class sessions (registers) with topics covered
--   * learner attendance with automatic hour calculation
--   * learner hours summary towards KM / PM / WM notional hours
--
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- (Migrations 001-003 must already have been run.)
-- =====================================================================

create type public.module_type as enum ('knowledge', 'practical', 'work_experience');
create type public.attendance_status as enum ('present', 'late', 'absent', 'excused');

alter table public.institution_settings
  add column minimum_attendance_percent integer not null default 80
    check (minimum_attendance_percent between 0 and 100);

-- ---------------------------------------------------------------------
-- Curriculum modules and their study units / topics
-- ---------------------------------------------------------------------
create table public.modules (
  id                uuid primary key default gen_random_uuid(),
  qualification_id  uuid not null references public.qualifications (id) on delete cascade,
  module_type       public.module_type not null,
  code              text,
  title             text not null,
  nqf_level         integer check (nqf_level between 1 and 10),
  credits           integer check (credits >= 0),
  notional_hours    integer check (notional_hours >= 0),
  sort_order        integer not null default 0,
  is_active         boolean not null default true,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index modules_qualification_idx on public.modules (qualification_id);
create trigger modules_updated_at before update on public.modules
  for each row execute function public.set_updated_at();

create table public.module_topics (
  id          uuid primary key default gen_random_uuid(),
  module_id   uuid not null references public.modules (id) on delete cascade,
  code        text,
  title       text not null,
  sort_order  integer not null default 0,
  created_at  timestamptz not null default now()
);
create index module_topics_module_idx on public.module_topics (module_id);

-- ---------------------------------------------------------------------
-- Facilitator allocation: who delivers which module to which group
-- ---------------------------------------------------------------------
create table public.group_modules (
  id              uuid primary key default gen_random_uuid(),
  group_id        uuid not null references public.learner_groups (id) on delete cascade,
  module_id       uuid not null references public.modules (id) on delete cascade,
  facilitator_id  uuid references public.profiles (id) on delete set null,
  created_at      timestamptz not null default now(),
  unique (group_id, module_id)
);

-- Does this user facilitate the group (as group facilitator or for any of its modules)?
create or replace function public.teaches_group(_user_id uuid, _group_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.learner_groups g where g.id = _group_id and g.facilitator_id = _user_id)
      or exists (select 1 from public.group_modules gm where gm.group_id = _group_id and gm.facilitator_id = _user_id);
$$;

-- Facilitators allocated to a module of a learner's group may also see that learner.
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
      and (s.facilitator_id = _user_id or (s.group_id is not null and public.teaches_group(_user_id, s.group_id)))
  );
$$;

-- ---------------------------------------------------------------------
-- Class sessions (one register per session)
-- ---------------------------------------------------------------------
create table public.class_sessions (
  id              uuid primary key default gen_random_uuid(),
  group_id        uuid not null references public.learner_groups (id) on delete cascade,
  module_id       uuid references public.modules (id) on delete set null,
  facilitator_id  uuid references public.profiles (id) on delete set null default auth.uid(),
  session_date    date not null default current_date,
  start_time      time not null,
  end_time        time not null,
  venue           text,
  content_covered text,
  created_by      uuid references auth.users (id) on delete set null default auth.uid(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  check (end_time > start_time)
);
create index class_sessions_group_date_idx on public.class_sessions (group_id, session_date);
create trigger class_sessions_updated_at before update on public.class_sessions
  for each row execute function public.set_updated_at();

create table public.session_topics (
  session_id  uuid not null references public.class_sessions (id) on delete cascade,
  topic_id    uuid not null references public.module_topics (id) on delete cascade,
  primary key (session_id, topic_id)
);

-- ---------------------------------------------------------------------
-- Learner attendance; hours are calculated by the database
-- ---------------------------------------------------------------------
create table public.attendance (
  id              uuid primary key default gen_random_uuid(),
  session_id      uuid not null references public.class_sessions (id) on delete cascade,
  student_id      uuid not null references public.students (id) on delete cascade,
  status          public.attendance_status not null default 'present',
  arrival_time    time,
  departure_time  time,
  hours           numeric(5, 2) not null default 0,
  notes           text,
  recorded_by     uuid references auth.users (id) on delete set null default auth.uid(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (session_id, student_id)
);
create index attendance_student_idx on public.attendance (student_id);
create trigger attendance_updated_at before update on public.attendance
  for each row execute function public.set_updated_at();

create or replace function public.calculate_attendance_hours()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  s public.class_sessions;
  _from time;
  _to time;
begin
  select * into s from public.class_sessions where id = new.session_id;
  if new.status in ('absent', 'excused') then
    new.hours := 0;
    new.arrival_time := null;
    new.departure_time := null;
  else
    _from := coalesce(new.arrival_time, s.start_time);
    _to := coalesce(new.departure_time, s.end_time);
    new.hours := round(greatest(0, extract(epoch from (_to - _from)) / 3600.0)::numeric, 2);
  end if;
  return new;
end;
$$;

create trigger attendance_hours before insert or update on public.attendance
  for each row execute function public.calculate_attendance_hours();

-- Keep hours correct when a session's times change.
create or replace function public.recalculate_session_hours()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.start_time is distinct from old.start_time or new.end_time is distinct from old.end_time then
    update public.attendance set hours = hours where session_id = new.id;
  end if;
  return new;
end;
$$;

create trigger class_sessions_recalculate after update on public.class_sessions
  for each row execute function public.recalculate_session_hours();

-- ---------------------------------------------------------------------
-- Learner hours summary (respects each user's access rights)
-- ---------------------------------------------------------------------
create view public.learner_hours with (security_invoker = true) as
select
  a.student_id,
  coalesce(sum(a.hours) filter (where m.module_type = 'knowledge'), 0)        as knowledge_hours,
  coalesce(sum(a.hours) filter (where m.module_type = 'practical'), 0)        as practical_hours,
  coalesce(sum(a.hours) filter (where m.module_type = 'work_experience'), 0)  as work_experience_hours,
  coalesce(sum(a.hours) filter (where m.id is null), 0)                       as unassigned_hours,
  coalesce(sum(a.hours), 0)                                                    as total_hours,
  count(*)                                                                     as sessions_recorded,
  count(*) filter (where a.status in ('present', 'late'))                      as sessions_attended,
  count(*) filter (where a.status = 'absent')                                  as sessions_absent
from public.attendance a
join public.class_sessions cs on cs.id = a.session_id
left join public.modules m on m.id = cs.module_id
group by a.student_id;

-- ---------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------
alter table public.modules         enable row level security;
alter table public.module_topics   enable row level security;
alter table public.group_modules   enable row level security;
alter table public.class_sessions  enable row level security;
alter table public.session_topics  enable row level security;
alter table public.attendance      enable row level security;

-- Curriculum: everyone signed in reads; administrators manage.
create policy "Modules: signed-in read" on public.modules for select to authenticated using (true);
create policy "Modules: admins manage" on public.modules for all to authenticated
  using (public.is_staff_admin(auth.uid())) with check (public.is_staff_admin(auth.uid()));
create policy "Topics: signed-in read" on public.module_topics for select to authenticated using (true);
create policy "Topics: admins manage" on public.module_topics for all to authenticated
  using (public.is_staff_admin(auth.uid())) with check (public.is_staff_admin(auth.uid()));

-- Allocations: staff read; administrators manage.
create policy "Allocations: staff read" on public.group_modules for select to authenticated
  using (public.is_staff_admin(auth.uid()) or public.has_role(auth.uid(), 'facilitator'));
create policy "Allocations: admins manage" on public.group_modules for all to authenticated
  using (public.is_staff_admin(auth.uid())) with check (public.is_staff_admin(auth.uid()));

-- Sessions: administrators manage all; facilitators manage sessions of groups they teach.
create policy "Sessions: admins manage" on public.class_sessions for all to authenticated
  using (public.is_staff_admin(auth.uid())) with check (public.is_staff_admin(auth.uid()));
create policy "Sessions: facilitators read own groups" on public.class_sessions for select to authenticated
  using (public.has_role(auth.uid(), 'facilitator') and public.teaches_group(auth.uid(), group_id));
create policy "Sessions: facilitators create" on public.class_sessions for insert to authenticated
  with check (public.has_role(auth.uid(), 'facilitator') and public.teaches_group(auth.uid(), group_id) and facilitator_id = auth.uid());
create policy "Sessions: facilitators update own" on public.class_sessions for update to authenticated
  using (facilitator_id = auth.uid() and public.teaches_group(auth.uid(), group_id))
  with check (facilitator_id = auth.uid() and public.teaches_group(auth.uid(), group_id));
create policy "Sessions: facilitators delete own" on public.class_sessions for delete to authenticated
  using (facilitator_id = auth.uid() and public.teaches_group(auth.uid(), group_id));
create policy "Sessions: learners read own" on public.class_sessions for select to authenticated
  using (exists (select 1 from public.students s where s.user_id = auth.uid() and s.group_id = class_sessions.group_id));

create policy "Session topics: read with session" on public.session_topics for select to authenticated
  using (exists (select 1 from public.class_sessions cs where cs.id = session_id));
create policy "Session topics: owner or admin adds" on public.session_topics for insert to authenticated
  with check (exists (select 1 from public.class_sessions cs where cs.id = session_id
                      and (public.is_staff_admin(auth.uid()) or cs.facilitator_id = auth.uid())));
create policy "Session topics: owner or admin removes" on public.session_topics for delete to authenticated
  using (exists (select 1 from public.class_sessions cs where cs.id = session_id
                 and (public.is_staff_admin(auth.uid()) or cs.facilitator_id = auth.uid())));

-- Attendance: administrators manage all; facilitators manage registers of their own sessions;
-- learners read their own.
create policy "Attendance: admins manage" on public.attendance for all to authenticated
  using (public.is_staff_admin(auth.uid())) with check (public.is_staff_admin(auth.uid()));
create policy "Attendance: facilitators read own groups" on public.attendance for select to authenticated
  using (exists (
    select 1 from public.class_sessions cs
    where cs.id = session_id and public.has_role(auth.uid(), 'facilitator') and public.teaches_group(auth.uid(), cs.group_id)
  ));
create policy "Attendance: facilitators record own sessions" on public.attendance for insert to authenticated
  with check (exists (select 1 from public.class_sessions cs
                      join public.students s on s.id = student_id and s.group_id = cs.group_id
                      where cs.id = session_id and cs.facilitator_id = auth.uid()
                        and public.teaches_group(auth.uid(), cs.group_id)));
create policy "Attendance: facilitators update own sessions" on public.attendance for update to authenticated
  using (exists (select 1 from public.class_sessions cs where cs.id = session_id and cs.facilitator_id = auth.uid()))
  with check (exists (select 1 from public.class_sessions cs where cs.id = session_id and cs.facilitator_id = auth.uid()));
create policy "Attendance: learners read own" on public.attendance for select to authenticated
  using (exists (select 1 from public.students s where s.id = student_id and s.user_id = auth.uid()));

grant select on public.learner_hours to authenticated;
