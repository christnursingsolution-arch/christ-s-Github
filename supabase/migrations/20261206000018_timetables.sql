-- =====================================================================
-- CNS-IMS · Migration 018 · Timetable Management
--   * weekly timetable periods per class: day, start / end time, module,
--     facilitator, venue, from / until dates
--   * clash check: the same facilitator, class or venue can't be booked
--     twice at overlapping times on the same day (for overlapping dates)
--   * staff read all; learners read their own class; admins manage
--
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- (Migrations 001-017 must already have been run.)
-- =====================================================================

create table public.timetable_slots (
  id              uuid primary key default gen_random_uuid(),
  group_id        uuid not null references public.learner_groups (id) on delete cascade,
  module_id       uuid references public.modules (id) on delete set null,
  facilitator_id  uuid references public.profiles (id) on delete set null,
  day_of_week     smallint not null check (day_of_week between 1 and 7),   -- 1 = Monday … 7 = Sunday
  start_time      time not null,
  end_time        time not null,
  venue           text,
  valid_from      date,
  valid_to        date,
  notes           text,
  created_by      uuid references auth.users (id) on delete set null default auth.uid(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  check (end_time > start_time),
  check (valid_to is null or valid_from is null or valid_to >= valid_from)
);
create index timetable_slots_group_idx on public.timetable_slots (group_id, day_of_week);
create index timetable_slots_facilitator_idx on public.timetable_slots (facilitator_id, day_of_week);
create trigger timetable_slots_updated_at before update on public.timetable_slots
  for each row execute function public.set_updated_at();

-- Refuse double bookings.
create or replace function public.check_timetable_clash()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  c record;
  _what text;
begin
  select s.*, g.name as group_name, p.full_name as facilitator_name
  into c
  from public.timetable_slots s
  join public.learner_groups g on g.id = s.group_id
  left join public.profiles p on p.id = s.facilitator_id
  where s.id <> new.id
    and s.day_of_week = new.day_of_week
    and s.start_time < new.end_time and new.start_time < s.end_time
    and coalesce(s.valid_from, '-infinity'::date) <= coalesce(new.valid_to, 'infinity'::date)
    and coalesce(new.valid_from, '-infinity'::date) <= coalesce(s.valid_to, 'infinity'::date)
    and (s.group_id = new.group_id
         or (new.facilitator_id is not null and s.facilitator_id = new.facilitator_id)
         or (nullif(trim(new.venue), '') is not null and lower(trim(s.venue)) = lower(trim(new.venue))))
  order by s.start_time
  limit 1;

  if found then
    _what := case
      when c.group_id = new.group_id then c.group_name || ' already has a period booked'
      when new.facilitator_id is not null and c.facilitator_id = new.facilitator_id then coalesce(c.facilitator_name, 'this facilitator') || ' is already teaching ' || c.group_name
      else 'the venue "' || c.venue || '" is already used by ' || c.group_name
    end;
    raise exception 'Clash: % from % to % on that day.', _what, to_char(c.start_time, 'HH24:MI'), to_char(c.end_time, 'HH24:MI');
  end if;
  return new;
end;
$$;

create trigger timetable_slots_clash before insert or update on public.timetable_slots
  for each row execute function public.check_timetable_clash();

alter table public.timetable_slots enable row level security;

create policy "Timetable: staff read" on public.timetable_slots for select to authenticated
  using (public.is_staff_admin(auth.uid()) or public.has_role(auth.uid(), 'facilitator'));
create policy "Timetable: learners read own class" on public.timetable_slots for select to authenticated
  using (exists (select 1 from public.students s where s.user_id = auth.uid() and s.group_id = timetable_slots.group_id));
create policy "Timetable: admins manage" on public.timetable_slots for all to authenticated
  using (public.is_staff_admin(auth.uid())) with check (public.is_staff_admin(auth.uid()));

grant select, insert, update, delete on public.timetable_slots to authenticated;

notify pgrst, 'reload schema';
