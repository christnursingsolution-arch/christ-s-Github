-- =====================================================================
-- 111 · Leads: people who are interested in studying at the academy
--   * A lead is anyone who asked about a course (walk-in, phone call,
--     WhatsApp, Facebook, website, referral ...).
--   * Steps: new → contacted → interested → applied → enrolled, or lost.
--   * Each call / WhatsApp / visit / note is kept on the lead's timeline,
--     with a "next follow-up" date so nobody is forgotten.
--   * Website enquiries become leads by themselves.
--   * When the person applies (same phone or email) the lead moves to
--     "applied" by itself, and to "enrolled" when the application is enrolled.
--   * Administrators and Management only.
-- =====================================================================

-- Phone numbers compared on their last 9 digits (082… and +2782… match).
create or replace function public.phone_key(_p text)
returns text
language sql
immutable
as $$
  select nullif(right(regexp_replace(coalesce(_p, ''), '\D', '', 'g'), 9), '');
$$;

create table if not exists public.leads (
  id                uuid primary key default gen_random_uuid(),
  name              text not null check (length(trim(name)) between 1 and 160),
  phone             text,
  email             text,
  qualification_id  uuid references public.qualifications (id) on delete set null,
  course_text       text,            -- what they asked about, in their words
  source            text not null default 'walk_in' check (source in (
                      'walk_in', 'phone', 'whatsapp', 'facebook', 'instagram', 'tiktok', 'website',
                      'referral', 'radio', 'poster', 'event', 'other')),
  status            text not null default 'new' check (status in ('new', 'contacted', 'interested', 'applied', 'enrolled', 'lost')),
  lost_reason       text,
  next_follow_up    date,
  last_contact_at   timestamptz,
  assigned_to       uuid references auth.users (id) on delete set null,
  notes             text,
  website_enquiry_id uuid unique references public.website_enquiries (id) on delete set null,
  application_id    uuid references public.applications (id) on delete set null,
  created_by        uuid references auth.users (id) on delete set null default auth.uid(),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index if not exists leads_status_idx on public.leads (status, created_at desc);
create index if not exists leads_follow_idx on public.leads (next_follow_up) where status not in ('enrolled', 'lost');
create index if not exists leads_phone_idx on public.leads (public.phone_key(phone));
create index if not exists leads_email_idx on public.leads (lower(email));

drop trigger if exists leads_updated_at on public.leads;
create trigger leads_updated_at before update on public.leads
  for each row execute function public.set_updated_at();

create table if not exists public.lead_activities (
  id              uuid primary key default gen_random_uuid(),
  lead_id         uuid not null references public.leads (id) on delete cascade,
  kind            text not null default 'note' check (kind in ('call', 'whatsapp', 'sms', 'email', 'visit', 'note', 'status')),
  note            text,
  created_by      uuid references auth.users (id) on delete set null default auth.uid(),
  created_by_name text,
  created_at      timestamptz not null default now()
);
create index if not exists lead_activities_lead_idx on public.lead_activities (lead_id, created_at desc);

alter table public.leads enable row level security;
alter table public.lead_activities enable row level security;

drop policy if exists "Leads: staff admin" on public.leads;
create policy "Leads: staff admin" on public.leads
  for select to authenticated using (public.is_staff_admin(auth.uid()));
drop policy if exists "Leads: staff admin add" on public.leads;
create policy "Leads: staff admin add" on public.leads
  for insert to authenticated with check (public.is_staff_admin(auth.uid()));
drop policy if exists "Leads: staff admin change" on public.leads;
create policy "Leads: staff admin change" on public.leads
  for update to authenticated using (public.is_staff_admin(auth.uid())) with check (public.is_staff_admin(auth.uid()));
drop policy if exists "Leads: management delete" on public.leads;
create policy "Leads: management delete" on public.leads
  for delete to authenticated using (public.has_role(auth.uid(), 'super_admin'));

drop policy if exists "Lead activities: staff admin" on public.lead_activities;
create policy "Lead activities: staff admin" on public.lead_activities
  for select to authenticated using (public.is_staff_admin(auth.uid()));
drop policy if exists "Lead activities: staff admin add" on public.lead_activities;
create policy "Lead activities: staff admin add" on public.lead_activities
  for insert to authenticated with check (public.is_staff_admin(auth.uid()));
drop policy if exists "Lead activities: own delete" on public.lead_activities;
create policy "Lead activities: own delete" on public.lead_activities
  for delete to authenticated using (created_by = auth.uid() or public.has_role(auth.uid(), 'super_admin'));

-- Timeline entries carry the writer's name; a call / WhatsApp / visit updates "last contact".
create or replace function public.lead_activity_stamp()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.created_by := auth.uid();
  select nullif(p.full_name, '') into new.created_by_name from public.profiles p where p.id = auth.uid();
  if new.kind in ('call', 'whatsapp', 'sms', 'email', 'visit') then
    update public.leads set last_contact_at = now(),
           status = case when status = 'new' then 'contacted' else status end
     where id = new.lead_id;
  end if;
  return new;
end;
$$;
drop trigger if exists lead_activities_stamp on public.lead_activities;
create trigger lead_activities_stamp before insert on public.lead_activities
  for each row execute function public.lead_activity_stamp();

-- Status changes go on the timeline; new leads go to History.
create or replace function public.lead_changed()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  labels jsonb := '{"new":"New","contacted":"Contacted","interested":"Interested","applied":"Applied","enrolled":"Enrolled","lost":"Lost"}';
begin
  if tg_op = 'INSERT' then
    perform public.record_event('admissions', 'create', 'lead', new.id::text, new.name,
      'New lead from ' || replace(new.source, '_', ' '));
  elsif new.status is distinct from old.status then
    insert into public.lead_activities (lead_id, kind, note, created_by, created_by_name)
    values (new.id, 'status', 'Status: ' || (labels ->> old.status) || ' → ' || (labels ->> new.status)
              || case when new.status = 'lost' and coalesce(new.lost_reason, '') <> '' then ' (' || new.lost_reason || ')' else '' end,
            auth.uid(), (select nullif(p.full_name, '') from public.profiles p where p.id = auth.uid()));
  end if;
  return new;
end;
$$;
drop trigger if exists leads_changed on public.leads;
create trigger leads_changed after insert or update of status on public.leads
  for each row execute function public.lead_changed();

-- Website enquiries become leads.
create or replace function public.lead_from_enquiry()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.leads (name, phone, email, course_text, source, notes, website_enquiry_id, next_follow_up, created_by)
  values (new.name, new.phone, new.email, new.course, 'website', new.message, new.id, current_date, null)
  on conflict (website_enquiry_id) do nothing;
  return new;
exception when others then
  return new; -- a lead must never stop the enquiry
end;
$$;
drop trigger if exists website_enquiries_lead on public.website_enquiries;
create trigger website_enquiries_lead after insert on public.website_enquiries
  for each row execute function public.lead_from_enquiry();

-- Earlier website enquiries that are still open.
insert into public.leads (name, phone, email, course_text, source, status, notes, website_enquiry_id, created_at, created_by)
select e.name, e.phone, e.email, e.course, 'website', case when e.status = 'contacted' then 'contacted' else 'new' end,
       concat_ws(E'\n', e.message, e.notes), e.id, e.created_at, null
from public.website_enquiries e
where e.status in ('new', 'contacted')
on conflict (website_enquiry_id) do nothing;

-- An application (or enrolment) moves the matching lead along.
create or replace function public.lead_from_application()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  target text;
begin
  target := case when new.status::text = 'enrolled' then 'enrolled'
                 when new.status::text in ('rejected', 'withdrawn') then null
                 else 'applied' end;
  if target is null then return new; end if;
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then return new; end if;
  update public.leads l
     set status = target,
         application_id = new.id,
         qualification_id = coalesce(l.qualification_id, new.qualification_id)
   where l.status not in ('enrolled', case when target = 'enrolled' then 'enrolled' else 'applied' end)
     and (l.application_id = new.id
          or (l.application_id is null and (
                (public.phone_key(new.phone) is not null and public.phone_key(l.phone) = public.phone_key(new.phone))
             or (coalesce(new.email, '') <> '' and lower(l.email) = lower(new.email)))));
  return new;
exception when others then
  return new; -- a lead must never stop an application
end;
$$;
drop trigger if exists applications_lead on public.applications;
create trigger applications_lead after insert or update of status on public.applications
  for each row execute function public.lead_from_application();

notify pgrst, 'reload schema';
