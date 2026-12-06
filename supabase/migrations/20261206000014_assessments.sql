-- =====================================================================
-- CNS-IMS · Migration 014 · Assessment Management
--   * assessments per group and module: formative, summative, practical
--     and workplace tasks, with total marks and a pass mark
--   * a mark sheet per assessment: marks, percentage and the outcome
--     (Competent / Not yet competent) are worked out by the database
--   * re-assessments (2nd and 3rd attempt) for learners not yet competent
--   * moderation sign-off by an administrator; a moderated mark sheet is
--     locked for facilitators
--   * learners only see results once the assessment is published
--
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- (Migrations 001-013 must already have been run.)
-- =====================================================================

create type public.assessment_type as enum ('formative', 'summative', 'practical', 'workplace');
create type public.assessment_mark_status as enum ('marked', 'absent', 'exempt');
create type public.assessment_outcome as enum ('competent', 'not_yet_competent');

alter table public.institution_settings
  add column if not exists default_pass_mark_percent numeric(5, 2) not null default 50
    check (default_pass_mark_percent between 0 and 100);

-- ---------------------------------------------------------------------
-- Assessments
-- ---------------------------------------------------------------------
create table public.assessments (
  id                 uuid primary key default gen_random_uuid(),
  group_id           uuid not null references public.learner_groups (id) on delete cascade,
  module_id          uuid references public.modules (id) on delete set null,
  title              text not null,
  assessment_type    public.assessment_type not null default 'formative',
  assessment_date    date not null default current_date,
  total_marks        numeric(7, 2) not null check (total_marks > 0),
  pass_mark_percent  numeric(5, 2) not null default 50 check (pass_mark_percent between 0 and 100),
  instructions       text,
  attempt            integer not null default 1 check (attempt between 1 and 3),
  parent_id          uuid references public.assessments (id) on delete set null,
  facilitator_id     uuid references public.profiles (id) on delete set null default auth.uid(),
  published          boolean not null default false,
  published_at       timestamptz,
  moderated          boolean not null default false,
  moderated_by       uuid references public.profiles (id) on delete set null,
  moderated_at       timestamptz,
  moderation_notes   text,
  created_by         uuid references auth.users (id) on delete set null default auth.uid(),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create index assessments_group_idx on public.assessments (group_id, assessment_date);
create index assessments_module_idx on public.assessments (module_id);
create trigger assessments_updated_at before update on public.assessments
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------
-- Results (one row per learner per assessment)
-- ---------------------------------------------------------------------
create table public.assessment_results (
  id             uuid primary key default gen_random_uuid(),
  assessment_id  uuid not null references public.assessments (id) on delete cascade,
  student_id     uuid not null references public.students (id) on delete cascade,
  status         public.assessment_mark_status not null default 'marked',
  marks          numeric(7, 2) check (marks >= 0),
  percent        numeric(5, 1),
  outcome        public.assessment_outcome,
  feedback       text,
  marked_by      uuid references auth.users (id) on delete set null default auth.uid(),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (assessment_id, student_id)
);
create index assessment_results_student_idx on public.assessment_results (student_id);
create trigger assessment_results_updated_at before update on public.assessment_results
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------
-- Access helpers (security definer, so policies don't refer to each other)
-- ---------------------------------------------------------------------
create or replace function public.can_view_assessment(_assessment_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_staff_admin(auth.uid())
      or exists (select 1 from public.assessments a
                 where a.id = _assessment_id
                   and public.has_role(auth.uid(), 'facilitator')
                   and public.teaches_group(auth.uid(), a.group_id));
$$;

create or replace function public.can_mark_assessment(_assessment_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_staff_admin(auth.uid())
      or exists (select 1 from public.assessments a
                 where a.id = _assessment_id
                   and not a.moderated
                   and a.facilitator_id = auth.uid()
                   and public.has_role(auth.uid(), 'facilitator')
                   and public.teaches_group(auth.uid(), a.group_id));
$$;

create or replace function public.assessment_is_published(_assessment_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.assessments a where a.id = _assessment_id and a.published);
$$;

-- ---------------------------------------------------------------------
-- Work out percentage and outcome for every result
-- ---------------------------------------------------------------------
create or replace function public.calculate_assessment_result()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  a public.assessments;
begin
  select * into a from public.assessments where id = new.assessment_id;
  if new.status = 'marked' then
    if new.marks is null then
      raise exception 'Enter the marks, or mark the learner as absent or exempt.';
    end if;
    if new.marks > a.total_marks then
      raise exception 'Marks (%) cannot be more than the total of %.', new.marks, a.total_marks;
    end if;
    new.percent := round(new.marks / a.total_marks * 100, 1);
    new.outcome := case when new.percent >= a.pass_mark_percent then 'competent' else 'not_yet_competent' end;
  elsif new.status = 'absent' then
    new.marks := null;
    new.percent := null;
    new.outcome := 'not_yet_competent';
  else -- exempt
    new.marks := null;
    new.percent := null;
    new.outcome := null;
  end if;
  if tg_op = 'UPDATE' and (new.marks is distinct from old.marks or new.status is distinct from old.status
                           or new.feedback is distinct from old.feedback) then
    new.marked_by := coalesce(auth.uid(), old.marked_by);
  end if;
  return new;
end;
$$;

create trigger assessment_results_calculate before insert or update on public.assessment_results
  for each row execute function public.calculate_assessment_result();

-- Only learners of the assessment's group can be added (administrators may add anyone).
create or replace function public.check_assessment_learner()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_staff_admin(auth.uid()) and not exists (
    select 1 from public.students s join public.assessments a on a.id = new.assessment_id
    where s.id = new.student_id and s.group_id = a.group_id
  ) then
    raise exception 'This learner is not in the group for this assessment.';
  end if;
  return new;
end;
$$;

create trigger assessment_results_check_learner before insert on public.assessment_results
  for each row execute function public.check_assessment_learner();

-- Recalculate results when the total or pass mark changes; protect moderation fields.
create or replace function public.protect_assessment()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_staff_admin(auth.uid()) then
    if new.moderated is distinct from old.moderated or new.moderation_notes is distinct from old.moderation_notes
       or new.moderated_by is distinct from old.moderated_by or new.moderated_at is distinct from old.moderated_at then
      raise exception 'Only an administrator can moderate an assessment.';
    end if;
    if old.moderated then
      raise exception 'This assessment has been moderated and is locked. Ask an administrator to make changes.';
    end if;
  end if;
  if new.moderated and not old.moderated then
    new.moderated_by := auth.uid();
    new.moderated_at := now();
  elsif not new.moderated then
    new.moderated_by := null;
    new.moderated_at := null;
  end if;
  if new.published and not old.published then
    new.published_at := now();
  elsif not new.published then
    new.published_at := null;
  end if;
  return new;
end;
$$;

create trigger assessments_protect before update on public.assessments
  for each row execute function public.protect_assessment();

create or replace function public.recalculate_assessment_results()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.total_marks is distinct from old.total_marks or new.pass_mark_percent is distinct from old.pass_mark_percent then
    update public.assessment_results set marks = marks where assessment_id = new.id;
  end if;
  return new;
end;
$$;

create trigger assessments_recalculate after update on public.assessments
  for each row execute function public.recalculate_assessment_results();

-- ---------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------
alter table public.assessments enable row level security;
alter table public.assessment_results enable row level security;

create policy "Assessments: admins manage" on public.assessments for all to authenticated
  using (public.is_staff_admin(auth.uid())) with check (public.is_staff_admin(auth.uid()));
create policy "Assessments: facilitators read own groups" on public.assessments for select to authenticated
  using (public.has_role(auth.uid(), 'facilitator') and public.teaches_group(auth.uid(), group_id));
create policy "Assessments: facilitators create" on public.assessments for insert to authenticated
  with check (public.has_role(auth.uid(), 'facilitator') and public.teaches_group(auth.uid(), group_id)
              and facilitator_id = auth.uid() and not moderated);
create policy "Assessments: facilitators update own" on public.assessments for update to authenticated
  using (facilitator_id = auth.uid() and public.teaches_group(auth.uid(), group_id))
  with check (facilitator_id = auth.uid() and public.teaches_group(auth.uid(), group_id));
create policy "Assessments: facilitators delete own" on public.assessments for delete to authenticated
  using (facilitator_id = auth.uid() and not moderated and public.teaches_group(auth.uid(), group_id));
create policy "Assessments: learners read own published" on public.assessments for select to authenticated
  using (published and exists (
    select 1 from public.assessment_results r join public.students s on s.id = r.student_id
    where r.assessment_id = assessments.id and s.user_id = auth.uid()));

create policy "Results: staff read" on public.assessment_results for select to authenticated
  using (public.can_view_assessment(assessment_id));
create policy "Results: markers add" on public.assessment_results for insert to authenticated
  with check (public.can_mark_assessment(assessment_id));
create policy "Results: markers update" on public.assessment_results for update to authenticated
  using (public.can_mark_assessment(assessment_id)) with check (public.can_mark_assessment(assessment_id));
create policy "Results: markers remove" on public.assessment_results for delete to authenticated
  using (public.can_mark_assessment(assessment_id));
create policy "Results: learners read own published" on public.assessment_results for select to authenticated
  using (public.assessment_is_published(assessment_id)
         and exists (select 1 from public.students s where s.id = student_id and s.user_id = auth.uid()));

grant select, insert, update, delete on public.assessments, public.assessment_results to authenticated;

notify pgrst, 'reload schema';
