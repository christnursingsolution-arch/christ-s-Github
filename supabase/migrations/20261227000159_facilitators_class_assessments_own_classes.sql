-- =====================================================================
-- Update 159:
--  1. ASSESSMENTS: every facilitator allocated to a class may edit its assessments and enter
--     marks – also assessments that Management or another facilitator created. Moderated
--     (locked) assessments stay locked. Only the creator or Management can delete one.
--  2. CLASSES: a facilitator sees only the classes allocated to them (class facilitator or a
--     module of that class) – not every class (e.g. in Practical training, Assessments).
-- Run after update 157. Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- =====================================================================

-- 1. Assessments of their classes
drop policy if exists "Assessments: facilitators update own" on public.assessments;
drop policy if exists "Assessments: facilitators update class" on public.assessments;
create policy "Assessments: facilitators update class" on public.assessments for update to authenticated
  using (public.has_role(auth.uid(), 'facilitator') and not moderated and public.teaches_group(auth.uid(), group_id))
  with check (public.has_role(auth.uid(), 'facilitator') and not moderated and public.teaches_group(auth.uid(), group_id));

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
                   and public.has_role(auth.uid(), 'facilitator')
                   and public.teaches_group(auth.uid(), a.group_id));
$$;

-- 2. Classes: only their own
drop policy if exists "Groups: staff read" on public.learner_groups;
create policy "Groups: staff read" on public.learner_groups
  for select to authenticated
  using (public.is_staff_admin(auth.uid())
         or (public.has_role(auth.uid(), 'facilitator') and public.teaches_group(auth.uid(), id)));

notify pgrst, 'reload schema';
