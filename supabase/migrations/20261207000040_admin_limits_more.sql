-- =====================================================================
-- CNS-IMS: Administrators lose Assessment management.
-- Assessments are created, marked and moderated by Management and
-- facilitators only. Administrators can still READ results (they show on
-- the learner file) but cannot create, change or mark them.
-- Finance, Graduation, Inventory and Approvals pages are Management only
-- in the app; payments were already read-only for administrators (036)
-- and approvals already need Management with the security code.
-- Run after 20261207000039.
-- =====================================================================

drop policy if exists "Assessments: admins manage" on public.assessments;
drop policy if exists "Assessments: management manage" on public.assessments;
create policy "Assessments: management manage" on public.assessments for all to authenticated
  using (public.has_role(auth.uid(), 'super_admin')) with check (public.has_role(auth.uid(), 'super_admin'));
drop policy if exists "Assessments: admins read" on public.assessments;
create policy "Assessments: admins read" on public.assessments for select to authenticated
  using (public.is_staff_admin(auth.uid()));

create or replace function public.can_mark_assessment(_assessment_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.has_role(auth.uid(), 'super_admin')
      or exists (select 1 from public.assessments a
                 where a.id = _assessment_id
                   and not a.moderated
                   and a.facilitator_id = auth.uid()
                   and public.has_role(auth.uid(), 'facilitator')
                   and public.teaches_group(auth.uid(), a.group_id));
$$;

-- Only Management may moderate (lock) an assessment.
create or replace function public.protect_assessment()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.has_role(auth.uid(), 'super_admin') then
    if new.moderated is distinct from old.moderated or new.moderation_notes is distinct from old.moderation_notes
       or new.moderated_by is distinct from old.moderated_by or new.moderated_at is distinct from old.moderated_at then
      raise exception 'Only Management can moderate an assessment.';
    end if;
    if old.moderated then
      raise exception 'This assessment has been moderated and is locked. Ask Management to make changes.';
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

notify pgrst, 'reload schema';
