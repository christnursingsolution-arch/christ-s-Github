-- CNS-IMS · Migration 035: birthday wishes and the birthday list
-- * Each morning the daily reminder job emails "Happy birthday" to learners
--   (and staff) whose birthday it is, and sends the office a list.
-- * Staff see today's and upcoming birthdays on their dashboard / portal.
-- The date of birth comes from the date-of-birth field, or else from a
-- South African ID number (its first 6 digits are YYMMDD).
-- Safe to run more than once.

alter table public.institution_settings
  add column if not exists birthday_wishes_enabled boolean not null default true,
  add column if not exists birthday_wishes_staff   boolean not null default true,
  add column if not exists birthday_sms_enabled    boolean not null default false,
  add column if not exists birthday_message        text;

alter table public.staff_members
  add column if not exists date_of_birth date;

-- Date of birth from a 13-digit South African ID number (YYMMDD...), else null.
create or replace function public.birth_date_from_id(_id text)
returns date
language plpgsql
immutable
set search_path = public
as $$
declare
  digits text := regexp_replace(coalesce(_id, ''), '\s', '', 'g');
  yy int; mm int; dd int; yr int;
begin
  if digits !~ '^\d{13}$' then return null; end if;
  yy := substr(digits, 1, 2)::int;
  mm := substr(digits, 3, 2)::int;
  dd := substr(digits, 5, 2)::int;
  if mm < 1 or mm > 12 or dd < 1 or dd > 31 then return null; end if;
  -- 2-digit year: anyone "born in the future" is from the 1900s.
  yr := case when 2000 + yy > extract(year from now())::int then 1900 + yy else 2000 + yy end;
  return make_date(yr, mm, dd);
exception when others then
  return null;
end;
$$;

-- Next birthday on or after _from (29 February is celebrated on 28 February in other years).
create or replace function public.next_birthday(_dob date, _from date)
returns date
language plpgsql
immutable
set search_path = public
as $$
declare
  y int := extract(year from _from)::int;
  d date;
begin
  if _dob is null then return null; end if;
  for i in 0..1 loop
    begin
      d := make_date(y + i, extract(month from _dob)::int, extract(day from _dob)::int);
    exception when others then
      d := make_date(y + i, 2, 28);
    end;
    if d >= _from then return d; end if;
  end loop;
  return d;
end;
$$;

-- Birthdays in the next _days days (today included), for all staff roles.
-- Only names, the day of the birthday and the class / job title are returned.
create or replace function public.upcoming_birthdays(_days int default 30)
returns table (
  kind        text,
  person_id   uuid,
  first_names text,
  surname     text,
  birthday    date,
  days_away   int,
  detail      text
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  today date := (now() at time zone 'Africa/Johannesburg')::date;
  n int := least(greatest(coalesce(_days, 30), 0), 366);
begin
  if auth.uid() is null or not (
       public.is_staff_admin(auth.uid())
       or public.has_role(auth.uid(), 'facilitator')
       or public.has_role(auth.uid(), 'staff')) then
    raise exception 'Not allowed';
  end if;

  return query
  with people as (
    select 'learner'::text as kind, s.id, s.first_names, s.surname,
           coalesce(s.date_of_birth, public.birth_date_from_id(s.id_number)) as dob,
           coalesce(g.name, q.title) as detail
      from public.students s
      left join public.learner_groups g on g.id = s.group_id
      left join public.qualifications q on q.id = s.qualification_id
     where s.status in ('pending', 'active')
    union all
    select 'staff', m.id, m.first_names, m.surname,
           coalesce(m.date_of_birth, public.birth_date_from_id(m.id_number)),
           m.job_title
      from public.staff_members m
     where m.is_active
  )
  select p.kind, p.id, p.first_names, p.surname, b.nb, (b.nb - today)::int, p.detail
    from people p
    cross join lateral (select public.next_birthday(p.dob, today) as nb) b
   where p.dob is not null and b.nb <= today + n
   order by b.nb, p.surname, p.first_names;
end;
$$;
revoke all on function public.upcoming_birthdays(int) from public;
grant execute on function public.upcoming_birthdays(int) to authenticated;
grant execute on function public.birth_date_from_id(text) to authenticated, service_role;
grant execute on function public.next_birthday(date, date) to authenticated, service_role;

notify pgrst, 'reload schema';
