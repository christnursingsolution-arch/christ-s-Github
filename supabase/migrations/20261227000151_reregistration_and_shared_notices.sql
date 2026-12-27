-- =====================================================================
-- Update 151:
--  1. RE-REGISTRATION. Settings → Institution → Re-registration: the year and the deadline.
--     Learners registered before that year must re-register. On the learner's file the office ticks
--     "Re-registered"; until then a red notice shows at the top. After the deadline the learner must
--     bring a sworn affidavit from the police station (also ticked on the file).
--  2. NOTIFICATIONS SHARED BY THE TEAM. When one person attends to a notification (opens it or presses
--     "Done"), it goes away for everyone else who got the same notification, and the history shows who did it.
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- =====================================================================

-- 1. Re-registration
alter table public.institution_settings add column if not exists reregistration_year integer check (reregistration_year is null or reregistration_year between 2020 and 2100);
alter table public.institution_settings add column if not exists reregistration_deadline date;

alter table public.students add column if not exists reregistered_year integer;
alter table public.students add column if not exists reregistered_at timestamptz;
alter table public.students add column if not exists reregistered_by uuid references auth.users (id) on delete set null;
alter table public.students add column if not exists reregistration_late boolean not null default false;
alter table public.students add column if not exists reregistration_affidavit boolean not null default false;
alter table public.students add column if not exists reregistration_note text;

-- 2. Notifications attended to by someone
alter table public.notifications add column if not exists handled_at timestamptz;
alter table public.notifications add column if not exists handled_by uuid references auth.users (id) on delete set null;
alter table public.notifications add column if not exists handled_by_name text;

-- The same notification sent to several people: same subject, text, link and request, sent within a minute.
create or replace function public.attend_notification(_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  n  public.notifications;
  who text;
  cnt integer;
begin
  select * into n from public.notifications where id = _id and user_id = auth.uid();
  if n.id is null then raise exception 'Notification not found'; end if;
  if n.handled_at is not null then return 0; end if;
  select coalesce(nullif(trim(p.full_name), ''), p.email, 'Someone') into who from public.profiles p where p.id = auth.uid();
  update public.notifications x
     set handled_at = now(), handled_by = auth.uid(), handled_by_name = coalesce(who, 'Someone'),
         read_at = coalesce(x.read_at, now())
   where x.handled_at is null
     and x.category = n.category
     and x.title = n.title
     and x.body is not distinct from n.body
     and x.link is not distinct from n.link
     and x.ref_id is not distinct from n.ref_id
     and x.created_at between n.created_at - interval '1 minute' and n.created_at + interval '1 minute'
     -- Notices, chat messages, online classes and decisions are for each person to read: only their own copy.
     and (x.id = n.id or n.category not in ('notice', 'message', 'class', 'decision'));
  get diagnostics cnt = row_count;
  return cnt;
end;
$$;
revoke all on function public.attend_notification(uuid) from public, anon;
grant execute on function public.attend_notification(uuid) to authenticated;

notify pgrst, 'reload schema';
