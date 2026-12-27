-- =====================================================================
-- Update 160: LESSON PLANS. When a facilitator uploads a lesson plan (Lesson plans page),
-- Management gets a notification in the bell. When Management marks it reviewed or asks for
-- changes, the notification closes and the facilitator is told.
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- =====================================================================
create or replace function public.lesson_plan_notices()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  who text;
  cls text;
  staff_user uuid;
begin
  if new.category <> 'lesson_plan' then return null; end if;
  select trim(m.first_names || ' ' || m.surname), m.user_id into who, staff_user from public.staff_members m where m.id = new.staff_id;
  select g.name into cls from public.learner_groups g where g.id = new.group_id;
  begin
    if new.status = 'submitted' and (tg_op = 'INSERT' or old.status is distinct from 'submitted') then
      perform public.notify_roles(array['super_admin']::public.app_role[], 'lesson_plan',
        'Lesson plan uploaded: ' || new.title,
        concat_ws(' · ', 'By ' || coalesce(who, 'a facilitator'), cls), '/lesson-plans', new.id);
    elsif tg_op = 'UPDATE' and old.status = 'submitted' and new.status <> 'submitted' then
      perform public.close_notifications(new.id);
      if staff_user is not null then
        perform public.notify_user(staff_user, 'decision',
          case when new.status = 'reviewed' then 'Lesson plan reviewed: ' else 'Lesson plan needs changes: ' end || new.title,
          new.review_comment, '/lesson-plans', null);
      end if;
    end if;
  exception when others then null;
  end;
  return null;
end;
$$;
drop trigger if exists lesson_plan_notices on public.staff_submissions;
create trigger lesson_plan_notices after insert or update of status on public.staff_submissions
  for each row execute function public.lesson_plan_notices();

notify pgrst, 'reload schema';
