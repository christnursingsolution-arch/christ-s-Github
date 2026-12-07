-- =====================================================================
-- CNS-IMS · Migration 031 · History: who printed / downloaded what
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
--
-- Every print (invoices, payslips, timetables, mark sheets, logbooks,
-- the QCTO report) and every document opened or downloaded is written
-- to activity_log, with who did it and when.
--   * Rows are only added through log_activity(), which fills in the
--     person itself – nobody can write a row in someone else's name.
--   * Nobody can change or delete a row.
--   * Administrators read the history; payslip rows only Super Administrators.
-- =====================================================================

create table if not exists public.activity_log (
  id          uuid primary key default gen_random_uuid(),
  created_at  timestamptz not null default now(),
  user_id     uuid references auth.users (id) on delete set null,
  user_name   text,
  user_email  text,
  action      text not null check (action in ('print', 'download', 'export')),
  item_type   text not null check (char_length(item_type) between 1 and 40),
  item_id     text,
  item_label  text not null,
  details     text
);
create index if not exists activity_log_created_idx on public.activity_log (created_at desc);
create index if not exists activity_log_user_idx on public.activity_log (user_id, created_at desc);
create index if not exists activity_log_item_idx on public.activity_log (item_type, item_id);

alter table public.activity_log enable row level security;

drop policy if exists "Activity log: admins read" on public.activity_log;
create policy "Activity log: admins read" on public.activity_log
  for select to authenticated
  using (
    public.is_staff_admin(auth.uid())
    and (item_type <> 'payslip' or public.has_role(auth.uid(), 'super_admin'))
  );
-- No insert / update / delete policies: rows come only from log_activity().
revoke insert, update, delete on public.activity_log from anon, authenticated;
grant select on public.activity_log to authenticated;

-- ---------------------------------------------------------------------
-- Record one print or download by the logged-in person.
-- ---------------------------------------------------------------------
create or replace function public.log_activity(
  _action text,
  _item_type text,
  _item_id text,
  _item_label text,
  _details text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    return;                                   -- not logged in: nothing to record
  end if;
  if _action not in ('print', 'download', 'export') then
    raise exception 'Unknown action %', _action;
  end if;
  -- Guard against runaway scripts: at most 600 entries per person per hour.
  if (select count(*) from public.activity_log
      where user_id = uid and created_at > now() - interval '1 hour') >= 600 then
    return;
  end if;
  insert into public.activity_log (user_id, user_name, user_email, action, item_type, item_id, item_label, details)
  select uid,
         nullif(trim(p.full_name), ''),
         coalesce(p.email, (select u.email from auth.users u where u.id = uid)),
         _action,
         left(coalesce(nullif(trim(_item_type), ''), 'other'), 40),
         left(_item_id, 100),
         left(coalesce(nullif(trim(_item_label), ''), 'Unnamed'), 300),
         left(_details, 500)
  from (select 1) one
  left join public.profiles p on p.id = uid;
end;
$$;

revoke all on function public.log_activity(text, text, text, text, text) from public;
grant execute on function public.log_activity(text, text, text, text, text) to authenticated;

notify pgrst, 'reload schema';
