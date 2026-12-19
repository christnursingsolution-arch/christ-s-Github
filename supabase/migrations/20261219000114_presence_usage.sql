-- =====================================================================
-- 114 · Who is online + system usage report (Management only)
--   * Every signed-in person's browser says "I am here" about once a
--     minute (only while the page is open on the screen).
--   * user_presence: where each person is now (green dot when seen in the
--     last 2½ minutes).
--   * usage_daily: per person, per day, per portal: visits, time in the
--     system, pages opened and which parts were used.
--   * Only Management can see either table (functions check the role).
-- =====================================================================

create table if not exists public.user_presence (
  user_id      uuid primary key references auth.users (id) on delete cascade,
  portal       text not null,
  page         text,
  device       text,
  visit_start  timestamptz not null default now(),
  last_seen    timestamptz not null default now(),
  signed_out   boolean not null default false
);

create table if not exists public.usage_daily (
  user_id     uuid not null references auth.users (id) on delete cascade,
  day         date not null,
  portal      text not null,
  visits      integer not null default 0,
  seconds     integer not null default 0,
  page_views  integer not null default 0,
  pages       jsonb not null default '{}'::jsonb,
  first_seen  timestamptz,
  last_seen   timestamptz,
  primary key (user_id, day, portal)
);
create index if not exists usage_daily_day_idx on public.usage_daily (day);

alter table public.user_presence enable row level security;
alter table public.usage_daily enable row level security;

drop policy if exists "Presence: Management reads" on public.user_presence;
create policy "Presence: Management reads" on public.user_presence for select to authenticated
  using (public.has_role(auth.uid(), 'super_admin'));
drop policy if exists "Usage: Management reads" on public.usage_daily;
create policy "Usage: Management reads" on public.usage_daily for select to authenticated
  using (public.has_role(auth.uid(), 'super_admin'));
grant select on public.user_presence, public.usage_daily to authenticated;

-- "I am here" from the browser. p_new_page = a page was opened (not only the minute tick).
create or replace function public.presence_ping(p_portal text, p_page text, p_device text, p_new_page boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  uid     uuid := auth.uid();
  prev    public.user_presence%rowtype;
  por     text := lower(coalesce(p_portal, ''));
  pg      text := left(coalesce(nullif(trim(p_page), ''), '/'), 120);
  part    text;
  today   date := (now() at time zone 'Africa/Johannesburg')::date;
  new_visit boolean;
  add_sec integer := 0;
begin
  if uid is null then return; end if;
  if por not in ('management', 'admin', 'facilitator', 'staff', 'students', 'finance') then por := 'admin'; end if;
  part := left(coalesce(nullif(split_part(ltrim(pg, '/'), '/', 1), ''), 'home'), 40);

  select * into prev from public.user_presence where user_id = uid;
  -- A minute tick sooner than 20 seconds after the last one adds nothing.
  if found and not coalesce(p_new_page, false) and prev.last_seen > now() - interval '20 seconds' then return; end if;

  new_visit := not found or prev.signed_out or prev.last_seen < now() - interval '30 minutes';
  if not new_visit then
    -- Count the time since the last sign of life, at most 90 seconds (the page may have been hidden).
    add_sec := least(greatest(extract(epoch from now() - prev.last_seen)::integer, 0), 90);
  end if;

  insert into public.user_presence (user_id, portal, page, device, visit_start, last_seen, signed_out)
  values (uid, por, pg, left(p_device, 60), now(), now(), false)
  on conflict (user_id) do update set
    portal = excluded.portal, page = excluded.page, device = coalesce(excluded.device, user_presence.device),
    visit_start = case when new_visit then now() else user_presence.visit_start end,
    last_seen = now(), signed_out = false;

  insert into public.usage_daily as u (user_id, day, portal, visits, seconds, page_views, pages, first_seen, last_seen)
  values (uid, today, por,
          case when new_visit or prev.portal is distinct from por then 1 else 0 end,
          add_sec,
          case when coalesce(p_new_page, false) then 1 else 0 end,
          case when coalesce(p_new_page, false) then jsonb_build_object(part, 1) else '{}'::jsonb end,
          now(), now())
  on conflict (user_id, day, portal) do update set
    visits = u.visits + excluded.visits,
    seconds = u.seconds + excluded.seconds,
    page_views = u.page_views + excluded.page_views,
    pages = case when coalesce(p_new_page, false)
                 then u.pages || jsonb_build_object(part, coalesce((u.pages ->> part)::integer, 0) + 1)
                 else u.pages end,
    last_seen = now();
end;
$$;
revoke all on function public.presence_ping(text, text, text, boolean) from public, anon;
grant execute on function public.presence_ping(text, text, text, boolean) to authenticated;

-- Signing out: the green dot goes off straight away.
create or replace function public.presence_leave()
returns void
language sql
security definer
set search_path = public
as $$
  update public.user_presence set signed_out = true, last_seen = now() where user_id = auth.uid();
$$;
revoke all on function public.presence_leave() from public, anon;
grant execute on function public.presence_leave() to authenticated;

-- Everyone who can use the system, with where they are now.
create or replace function public.presence_list()
returns table (user_id uuid, full_name text, email text, roles text[], portal text, page text, device text,
               visit_start timestamptz, last_seen timestamptz, signed_out boolean, online boolean)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.has_role(auth.uid(), 'super_admin') then raise exception 'Only Management can see who is online.'; end if;
  return query
  select p.id, nullif(trim(p.full_name), ''), p.email,
         array(select r.role::text from public.user_roles r where r.user_id = p.id order by r.role::text),
         pr.portal, pr.page, pr.device, pr.visit_start, pr.last_seen, coalesce(pr.signed_out, false),
         coalesce(not pr.signed_out and pr.last_seen > now() - interval '150 seconds', false)
  from public.profiles p
  left join public.user_presence pr on pr.user_id = p.id
  where exists (select 1 from public.user_roles r where r.user_id = p.id);
end;
$$;
revoke all on function public.presence_list() from public, anon;
grant execute on function public.presence_list() to authenticated;

-- Usage per person for a period (days in South African time).
create or replace function public.usage_report(p_from date, p_to date)
returns table (user_id uuid, full_name text, email text, roles text[], portals text[], days_active integer,
               visits integer, seconds integer, page_views integer, actions integer, pages jsonb, last_seen timestamptz)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.has_role(auth.uid(), 'super_admin') then raise exception 'Only Management can see the usage report.'; end if;
  return query
  with u as (
    select d.user_id,
           array_agg(distinct d.portal order by d.portal) as portals,
           count(distinct d.day)::integer as days_active,
           sum(d.visits)::integer as visits, sum(d.seconds)::integer as seconds, sum(d.page_views)::integer as page_views,
           max(d.last_seen) as last_seen
    from public.usage_daily d
    where d.day between p_from and p_to
    group by d.user_id
  ), pg as (
    select d.user_id, jsonb_object_agg(k, n) as pages
    from (select d.user_id, e.key as k, sum(e.value::integer) as n
          from public.usage_daily d, jsonb_each_text(d.pages) e
          where d.day between p_from and p_to
          group by d.user_id, e.key) d
    group by d.user_id
  ), a as (
    select l.user_id, count(*)::integer as actions
    from public.activity_log l
    where l.user_id is not null
      and (l.created_at at time zone 'Africa/Johannesburg')::date between p_from and p_to
    group by l.user_id
  )
  select p.id, nullif(trim(p.full_name), ''), p.email,
         array(select r.role::text from public.user_roles r where r.user_id = p.id order by r.role::text),
         coalesce(u.portals, '{}'), coalesce(u.days_active, 0), coalesce(u.visits, 0), coalesce(u.seconds, 0),
         coalesce(u.page_views, 0), coalesce(a.actions, 0), coalesce(pg.pages, '{}'::jsonb),
         coalesce(u.last_seen, (select pr.last_seen from public.user_presence pr where pr.user_id = p.id))
  from public.profiles p
  left join u on u.user_id = p.id
  left join pg on pg.user_id = p.id
  left join a on a.user_id = p.id
  where exists (select 1 from public.user_roles r where r.user_id = p.id);
end;
$$;
revoke all on function public.usage_report(date, date) from public, anon;
grant execute on function public.usage_report(date, date) to authenticated;

-- One person, day by day.
create or replace function public.usage_report_days(p_user uuid, p_from date, p_to date)
returns table (day date, portal text, visits integer, seconds integer, page_views integer, pages jsonb, first_seen timestamptz, last_seen timestamptz, actions integer)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.has_role(auth.uid(), 'super_admin') then raise exception 'Only Management can see the usage report.'; end if;
  return query
  select d.day, d.portal, d.visits, d.seconds, d.page_views, d.pages, d.first_seen, d.last_seen,
         (select count(*)::integer from public.activity_log l
           where l.user_id = p_user and (l.created_at at time zone 'Africa/Johannesburg')::date = d.day)
  from public.usage_daily d
  where d.user_id = p_user and d.day between p_from and p_to
  order by d.day desc, d.portal;
end;
$$;
revoke all on function public.usage_report_days(uuid, date, date) from public, anon;
grant execute on function public.usage_report_days(uuid, date, date) to authenticated;

notify pgrst, 'reload schema';
