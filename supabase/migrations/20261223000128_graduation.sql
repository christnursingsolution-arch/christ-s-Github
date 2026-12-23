-- =====================================================================
-- CNS-IMS · Migration 128 · Graduation
--   * graduation_check(): for every current learner, whether they are ready
--     to graduate – attendance, hours (KM / PM / WM / total), results still
--     "not yet competent", documents outstanding and fees owing.
--   * graduates: approved learners with their certificate number, ceremony,
--     graduation fee, attendance at the ceremony and certificate progress
--     (preparing → ready → collected, with who collected it).
--   * graduation_ceremonies: date, venue and graduation fee.
--   * certificate_replacements: requests for a replacement certificate.
--   * Learners see their own graduation and certificate status in their portal.
--   Management only (learners: read their own).
--
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- =====================================================================

create table if not exists public.graduation_ceremonies (
  id             uuid primary key default gen_random_uuid(),
  title          text not null check (length(trim(title)) between 1 and 150),
  ceremony_date  date not null,
  venue          text,
  fee            numeric(10, 2) not null default 0 check (fee >= 0),
  notes          text,
  created_by     uuid references auth.users (id) on delete set null default auth.uid(),
  created_at     timestamptz not null default now()
);

create table if not exists public.graduates (
  id                  uuid primary key default gen_random_uuid(),
  student_id          uuid not null references public.students (id) on delete cascade,
  qualification_id    uuid references public.qualifications (id) on delete set null,
  ceremony_id         uuid references public.graduation_ceremonies (id) on delete set null,
  status              text not null default 'approved' check (status in ('approved', 'graduated')),
  certificate_number  text unique,
  certificate_status  text not null default 'preparing' check (certificate_status in ('preparing', 'ready', 'collected')),
  collected_at        timestamptz,
  collected_by_name   text,
  attending           boolean,
  fee_paid            boolean not null default false,
  override_reason     text,
  notes               text,
  approved_by         uuid references auth.users (id) on delete set null default auth.uid(),
  approved_at         timestamptz not null default now(),
  graduated_at        date,
  updated_at          timestamptz not null default now(),
  unique (student_id, qualification_id)
);
create index if not exists graduates_ceremony_idx on public.graduates (ceremony_id);

create table if not exists public.certificate_replacements (
  id                  uuid primary key default gen_random_uuid(),
  graduate_id         uuid not null references public.graduates (id) on delete cascade,
  reason              text not null check (length(trim(reason)) between 1 and 500),
  fee                 numeric(10, 2) not null default 0 check (fee >= 0),
  fee_paid            boolean not null default false,
  status              text not null default 'requested' check (status in ('requested', 'printed', 'collected', 'declined')),
  new_certificate_number text,
  requested_by        uuid references auth.users (id) on delete set null default auth.uid(),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create table if not exists public.certificate_number_counters (year integer primary key, last_number integer not null default 0);

alter table public.graduation_ceremonies   enable row level security;
alter table public.graduates               enable row level security;
alter table public.certificate_replacements enable row level security;
alter table public.certificate_number_counters enable row level security;

drop policy if exists "Management: ceremonies" on public.graduation_ceremonies;
create policy "Management: ceremonies" on public.graduation_ceremonies for all to authenticated
  using (public.has_role(auth.uid(), 'super_admin')) with check (public.has_role(auth.uid(), 'super_admin'));
drop policy if exists "Learners: their ceremony" on public.graduation_ceremonies;
create policy "Learners: their ceremony" on public.graduation_ceremonies for select to authenticated
  using (exists (select 1 from public.graduates g join public.students s on s.id = g.student_id
                 where g.ceremony_id = graduation_ceremonies.id and s.user_id = auth.uid()));

drop policy if exists "Management: graduates" on public.graduates;
create policy "Management: graduates" on public.graduates for all to authenticated
  using (public.has_role(auth.uid(), 'super_admin')) with check (public.has_role(auth.uid(), 'super_admin'));
drop policy if exists "Learners: own graduation" on public.graduates;
create policy "Learners: own graduation" on public.graduates for select to authenticated
  using (exists (select 1 from public.students s where s.id = graduates.student_id and s.user_id = auth.uid()));

drop policy if exists "Management: replacements" on public.certificate_replacements;
create policy "Management: replacements" on public.certificate_replacements for all to authenticated
  using (public.has_role(auth.uid(), 'super_admin')) with check (public.has_role(auth.uid(), 'super_admin'));
drop policy if exists "Learners: own replacements" on public.certificate_replacements;
create policy "Learners: own replacements" on public.certificate_replacements for select to authenticated
  using (exists (select 1 from public.graduates g join public.students s on s.id = g.student_id
                 where g.id = certificate_replacements.graduate_id and s.user_id = auth.uid()));

-- ---------------------------------------------------------------- certificate numbers
-- CNS-2026-0001, CNS-2026-0002 … (a new series every year)
create or replace function public.next_certificate_number()
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  _y integer := extract(year from now() at time zone 'Africa/Johannesburg')::integer;
  _n integer;
begin
  insert into public.certificate_number_counters (year, last_number) values (_y, 1)
  on conflict (year) do update set last_number = certificate_number_counters.last_number + 1
  returning last_number into _n;
  return 'CNS-' || _y || '-' || lpad(_n::text, 4, '0');
end;
$$;
revoke all on function public.next_certificate_number() from public, anon, authenticated;

-- ---------------------------------------------------------------- eligibility
create or replace function public.graduation_check(_group_id uuid default null)
returns table (
  student_id uuid, student_number text, name text, group_id uuid, group_name text, qualification_id uuid, course text,
  student_status text, attendance_pct integer, min_attendance integer,
  km_done numeric, km_req numeric, pm_done numeric, pm_req numeric, wm_done numeric, wm_req numeric,
  total_done numeric, total_req numeric, not_yet_competent integer, docs_outstanding integer,
  fees_owing numeric, fees_overdue numeric, problems text[], ready boolean,
  graduate_id uuid, graduate_status text, certificate_number text
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  _min integer;
begin
  if not public.has_role(auth.uid(), 'super_admin') then raise exception 'Only Management can check graduation'; end if;
  select coalesce(minimum_attendance_percent, 80) into _min from public.institution_settings limit 1;
  _min := coalesce(_min, 80);
  return query
  with fees as (select f.student_id as sid, f.outstanding, f.overdue_balance from public.fee_accounts() f),
  base as (
    select s.id, s.student_number, trim(s.first_names || ' ' || s.surname) as nm, s.group_id as gid, g.name as gname,
           s.qualification_id as qid, q.title, s.status::text as st, q.course_type,
           h.sessions_recorded, h.sessions_attended,
           coalesce(h.knowledge_hours, 0) as km, q.knowledge_hours as kmr,
           coalesce(h.practical_hours, 0) as pm, q.practical_hours as pmr,
           coalesce(h.work_experience_hours, 0) as wm, q.work_experience_hours as wmr,
           coalesce(h.total_hours, 0) as tot, q.notional_hours as totr,
           (select count(*)::integer from public.assessment_results r join public.assessments a on a.id = r.assessment_id
             where r.student_id = s.id and r.outcome = 'not_yet_competent'
               and not exists (select 1 from public.assessment_results r2 join public.assessments a2 on a2.id = r2.assessment_id
                               where r2.student_id = s.id and a2.parent_id = a.id and r2.outcome = 'competent')) as nyc,
           (select count(*)::integer from public.student_documents d join public.document_types dt on dt.id = d.document_type_id
             where d.student_id = s.id and dt.is_required and d.status <> 'received') as docs,
           coalesce(fe.outstanding, 0) as owing, coalesce(fe.overdue_balance, 0) as overdue,
           gr.id as grid, gr.status as grst, gr.certificate_number as cert
    from public.students s
    left join public.learner_groups g on g.id = s.group_id
    left join public.qualifications q on q.id = s.qualification_id
    left join public.learner_hours h on h.student_id = s.id
    left join fees fe on fe.sid = s.id
    left join public.graduates gr on gr.student_id = s.id and gr.qualification_id is not distinct from s.qualification_id
    where s.status in ('active', 'completed') and (_group_id is null or s.group_id = _group_id)
  ),
  calc as (
    select b.*, case when coalesce(b.sessions_recorded, 0) > 0 then round(100.0 * b.sessions_attended / b.sessions_recorded)::integer end as att
    from base b
  ),
  probs as (
    select c.*, array_remove(array[
      case when c.att is null then 'No registers recorded' when c.att < _min then 'Attendance ' || c.att || '% (needs ' || _min || '%)' end,
      case when c.course_type is distinct from 'cpd' and coalesce(c.kmr, 0) > 0 and c.km < c.kmr then 'Knowledge hours ' || round(c.km, 1) || ' of ' || round(c.kmr, 1) end,
      case when c.course_type is distinct from 'cpd' and coalesce(c.pmr, 0) > 0 and c.pm < c.pmr then 'Practical hours ' || round(c.pm, 1) || ' of ' || round(c.pmr, 1) end,
      case when c.course_type is distinct from 'cpd' and coalesce(c.wmr, 0) > 0 and c.wm < c.wmr then 'Work experience hours ' || round(c.wm, 1) || ' of ' || round(c.wmr, 1) end,
      case when c.nyc > 0 then c.nyc || ' result(s) not yet competent' end,
      case when c.docs > 0 then c.docs || ' document(s) outstanding' end,
      case when c.owing > 0 then 'Fees owing R ' || to_char(c.owing, 'FM999G999G990D00') end
    ], null) as pr
    from calc c
  )
  select p.id, p.student_number::text, p.nm::text, p.gid, p.gname::text, p.qid, p.title::text, p.st, p.att, _min,
         p.km::numeric, p.kmr::numeric, p.pm::numeric, p.pmr::numeric, p.wm::numeric, p.wmr::numeric, p.tot::numeric, p.totr::numeric,
         p.nyc, p.docs, p.owing::numeric, p.overdue::numeric,
         p.pr, cardinality(p.pr) = 0, p.grid, p.grst, p.cert
  from probs p
  order by p.gname nulls last, p.nm;
end;
$$;
revoke all on function public.graduation_check(uuid) from public, anon;
grant execute on function public.graduation_check(uuid) to authenticated;

-- ---------------------------------------------------------------- approve / graduate
-- Approve learners for graduation: each gets a certificate number. A learner who is not
-- ready can only be approved with a reason (kept on the record).
create or replace function public.approve_graduates(_student_ids uuid[], _ceremony_id uuid default null, _override_reason text default null)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  c record;
  n integer := 0;
begin
  if not public.has_role(auth.uid(), 'super_admin') then raise exception 'Only Management can approve graduates'; end if;
  for c in select * from public.graduation_check(null) x where x.student_id = any(_student_ids) loop
    if c.graduate_id is not null then continue; end if;
    if not c.ready and coalesce(trim(_override_reason), '') = '' then
      raise exception '% is not ready to graduate (%). Give a reason to approve anyway.', c.name, array_to_string(c.problems, '; ');
    end if;
    insert into public.graduates (student_id, qualification_id, ceremony_id, certificate_number, override_reason)
    values (c.student_id, c.qualification_id, _ceremony_id, public.next_certificate_number(),
            case when c.ready then null else trim(_override_reason) || ' (not met: ' || array_to_string(c.problems, '; ') || ')' end);
    perform public.record_event('students', 'graduation', 'student', c.student_id::text, c.name || ' (' || c.student_number || ')',
      'Approved for graduation' || case when c.ready then '' else ' (approved with reason: ' || trim(_override_reason) || ')' end);
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke all on function public.approve_graduates(uuid[], uuid, text) from public, anon;
grant execute on function public.approve_graduates(uuid[], uuid, text) to authenticated;

-- After the ceremony: graduates are marked as graduated and their learner file as completed.
create or replace function public.mark_graduated(_graduate_ids uuid[], _on date default current_date)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  n integer;
begin
  if not public.has_role(auth.uid(), 'super_admin') then raise exception 'Only Management can do this'; end if;
  update public.graduates set status = 'graduated', graduated_at = coalesce(_on, current_date), updated_at = now()
   where id = any(_graduate_ids) and status <> 'graduated';
  get diagnostics n = row_count;
  perform set_config('cns.approved_action', 'on', true);
  update public.students s set status = 'completed'
   where s.id in (select g.student_id from public.graduates g where g.id = any(_graduate_ids)) and s.status = 'active';
  update public.student_courses c set status = 'completed', ended_at = coalesce(_on, current_date), end_reason = 'Graduated'
   where c.status = 'active'
     and exists (select 1 from public.graduates g where g.id = any(_graduate_ids)
                 and g.student_id = c.student_id and g.qualification_id is not distinct from c.qualification_id);
  perform set_config('cns.approved_action', '', true);
  return n;
end;
$$;
revoke all on function public.mark_graduated(uuid[], date) from public, anon;
grant execute on function public.mark_graduated(uuid[], date) to authenticated;

-- A replacement certificate gets a new number when it is printed.
create or replace function public.replacement_printed(_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  _no text;
begin
  if not public.has_role(auth.uid(), 'super_admin') then raise exception 'Only Management can do this'; end if;
  _no := public.next_certificate_number();
  update public.certificate_replacements set status = 'printed', new_certificate_number = coalesce(new_certificate_number, _no), updated_at = now()
   where id = _id and status = 'requested';
  if not found then raise exception 'This request is not waiting to be printed'; end if;
  return _no;
end;
$$;
revoke all on function public.replacement_printed(uuid) from public, anon;
grant execute on function public.replacement_printed(uuid) to authenticated;

notify pgrst, 'reload schema';
