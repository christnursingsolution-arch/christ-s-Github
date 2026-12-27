-- =====================================================================
-- Update 162: lecturers see only their OWN communication.
--  • Notices: a facilitator sees only the notices they posted themselves (not Management's,
--    not automatic ones). Learners still see everything meant for them.
--  • Emails sent by Management: a facilitator sees one only when they were CC'd.
--  • Schedule a notice: "Post on" a later day. Learners see it (and get the notification) from that day.
--  • The pending Christmas / New Year emails are cancelled (they come back next December).
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- =====================================================================
alter table public.notices add column if not exists publish_on date;
alter table public.notices add column if not exists notified_at timestamptz;
update public.notices set notified_at = created_at where notified_at is null and publish_on is null;

drop policy if exists "Notices: facilitators read" on public.notices;
create policy "Notices: facilitators read" on public.notices for select to authenticated
  using (public.has_role(auth.uid(), 'facilitator') and created_by = public.rights_uid(auth.uid()));

drop policy if exists "Notices: learners read theirs" on public.notices;
create policy "Notices: learners read theirs" on public.notices for select to authenticated
  using ((publish_on is null or publish_on <= current_date)
         and exists (select 1 from public.students s where s.user_id = auth.uid()
                     and (notices.group_id is null or notices.group_id = s.group_id)));

-- Notify learners now, or only on the "Post on" day.
create or replace function public.notify_notice()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  st record;
begin
  if new.publish_on is not null and new.publish_on > current_date then
    return null;
  end if;
  for st in select s.user_id from public.students s
            where s.user_id is not null and s.status in ('active', 'pending')
              and (new.group_id is null or s.group_id = new.group_id) loop
    perform public.notify_user(st.user_id, 'notice', case when new.important then 'Important: ' else 'Notice: ' end || new.title,
      left(new.body, 300), '/my-file', new.id);
  end loop;
  update public.notices set notified_at = now() where id = new.id;
  return null;
end;
$$;

-- Scheduled notices whose day has come: notify the learners once.
-- Called when the learner portal or the Notices page opens.
create or replace function public.release_due_notices()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  n record;
  c integer := 0;
begin
  for n in select * from public.notices
            where notified_at is null and publish_on is not null and publish_on <= current_date
            for update skip locked loop
    -- Straight into notifications (notify_user skips the person who opened the page).
    insert into public.notifications (user_id, category, title, body, link, ref_id)
    select s.user_id, 'notice', left(case when n.important then 'Important: ' else 'Notice: ' end || n.title, 200), left(n.body, 300), '/my-file', n.id
      from public.students s
     where s.user_id is not null and s.status in ('active', 'pending')
       and (n.group_id is null or s.group_id = n.group_id);
    update public.notices set notified_at = now() where id = n.id;
    c := c + 1;
  end loop;
  return c;
end;
$$;
revoke all on function public.release_due_notices() from public, anon;
grant execute on function public.release_due_notices() to authenticated;

-- Emails from Management: a facilitator reads those they were CC'd on.
drop policy if exists "Inbox: cc'd facilitator reads" on public.inbox_messages;
create policy "Inbox: cc'd facilitator reads" on public.inbox_messages for select to authenticated
  using (public.has_role(auth.uid(), 'facilitator') and cc is not null
         and exists (select 1 from public.profiles p where p.id = public.rights_uid(auth.uid())
                     and p.email is not null and position(lower(p.email) in lower(cc)) > 0));

-- Christmas / New Year emails still waiting: cancel (they return next December).
update public.scheduled_greetings set status = 'cancelled'
 where status = 'pending' and theme in ('festive', 'christmas', 'santa', 'newyear');

notify pgrst, 'reload schema';
