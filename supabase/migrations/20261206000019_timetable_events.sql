-- =====================================================================
-- CNS-IMS · Migration 019 · One-off timetable events
--   * dated entries that are not weekly: tests, orientation, outings,
--     practical days, "no class – public holiday" …
--   * for one class, or for all classes (group_id empty)
--   * shown in the weekly and monthly timetables and in the timetable
--     emails sent to learners and facilitators
--
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- (Migration 018 must already have been run.)
-- =====================================================================

create table public.timetable_events (
  id              uuid primary key default gen_random_uuid(),
  group_id        uuid references public.learner_groups (id) on delete cascade,   -- empty = all classes
  event_date      date not null,
  start_time      time,
  end_time        time,
  title           text not null,
  kind            text not null default 'event' check (kind in ('event', 'assessment', 'practical', 'no_class')),
  venue           text,
  facilitator_id  uuid references public.profiles (id) on delete set null,
  notes           text,
  created_by      uuid references auth.users (id) on delete set null default auth.uid(),
  created_at      timestamptz not null default now(),
  check (end_time is null or start_time is null or end_time > start_time)
);
create index timetable_events_date_idx on public.timetable_events (event_date);

alter table public.timetable_events enable row level security;

create policy "Timetable events: staff read" on public.timetable_events for select to authenticated
  using (public.is_staff_admin(auth.uid()) or public.has_role(auth.uid(), 'facilitator'));
create policy "Timetable events: learners read own" on public.timetable_events for select to authenticated
  using (group_id is null or exists (select 1 from public.students s where s.user_id = auth.uid() and s.group_id = timetable_events.group_id));
create policy "Timetable events: admins manage" on public.timetable_events for all to authenticated
  using (public.is_staff_admin(auth.uid())) with check (public.is_staff_admin(auth.uid()));

grant select, insert, update, delete on public.timetable_events to authenticated;

notify pgrst, 'reload schema';
