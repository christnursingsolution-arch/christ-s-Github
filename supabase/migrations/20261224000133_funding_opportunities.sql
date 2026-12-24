-- Update 133: Funding & sponsors.
-- Places where the academy can apply for funding for its learners (SETA, government, foundations)
-- and companies that could sponsor learners. Each has its dates and status. The system tells
-- administrators (bell) when something is open, closing soon, expected to open this month, or due
-- for a follow-up. Websites are NOT checked automatically: when a funder announces dates, type them in.

create table if not exists public.funding_opportunities (
  id                uuid primary key default gen_random_uuid(),
  kind              text not null default 'opportunity' check (kind in ('opportunity', 'sponsor')),
  name              text not null,
  funder_type       text not null default 'other' check (funder_type in ('seta', 'government', 'employer', 'foundation', 'other')),
  website           text,
  what_is_funded    text,
  who_qualifies     text,
  documents_needed  text,
  usual_open_month  integer check (usual_open_month between 1 and 12),   -- when it usually opens (a reminder to check)
  opens_on          date,
  closes_on         date,
  follow_up_on      date,
  status            text not null default 'watching',
  amount_requested  numeric(12,2),
  amount_awarded    numeric(12,2),
  learners_funded   integer,
  contact_name      text,
  contact_email     text,
  contact_phone     text,
  notes             text,
  last_checked      date,
  created_by        uuid references auth.users (id) on delete set null default auth.uid(),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

alter table public.funding_opportunities enable row level security;
drop policy if exists funding_admin_all on public.funding_opportunities;
create policy funding_admin_all on public.funding_opportunities
  for all to authenticated
  using (public.is_staff_admin(auth.uid()))
  with check (public.is_staff_admin(auth.uid()));

-- What needs attention today (also used by the page).
create or replace function public.funding_alerts()
returns table (id uuid, name text, alert text, link text)
language sql
stable
security definer
set search_path = public
as $$
  select f.id, f.name,
         case
           when f.closes_on is not null and f.closes_on >= current_date and f.closes_on <= current_date + 7
             then 'Closing ' || case when f.closes_on = current_date then 'TODAY' else 'on ' || to_char(f.closes_on, 'DD Mon YYYY') end || ' – apply now'
           when f.opens_on is not null and f.opens_on <= current_date and (f.closes_on is null or f.closes_on >= current_date)
             then 'Open now' || coalesce(' – apply by ' || to_char(f.closes_on, 'DD Mon YYYY'), '')
           when f.opens_on is not null and f.opens_on > current_date and f.opens_on <= current_date + 14
             then 'Opens on ' || to_char(f.opens_on, 'DD Mon YYYY') || ' – get the documents ready'
           when f.follow_up_on is not null and f.follow_up_on <= current_date
             then 'Follow up today'
           else 'Usually opens this month – check the website'
         end,
         '/funding'
  from public.funding_opportunities f
  where public.is_staff_admin(auth.uid())
    and f.status not in ('applied', 'approved', 'declined', 'closed', 'agreed')
    and (
      (f.closes_on is not null and f.closes_on between current_date and current_date + 7)
      or (f.opens_on is not null and f.opens_on <= current_date and (f.closes_on is null or f.closes_on >= current_date))
      or (f.opens_on is not null and f.opens_on > current_date and f.opens_on <= current_date + 14)
      or (f.follow_up_on is not null and f.follow_up_on <= current_date)
      or (f.usual_open_month = extract(month from current_date)::int
          and (f.last_checked is null or f.last_checked < date_trunc('month', current_date)::date)
          and (f.opens_on is null or f.opens_on < date_trunc('year', current_date)::date))
    );
$$;
revoke all on function public.funding_alerts() from public, anon;
grant execute on function public.funding_alerts() to authenticated;

-- Put today's alerts in the bell of every administrator (once per alert). Called when an administrator opens the system.
create or replace function public.funding_notify()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  a record;
  u record;
  n integer := 0;
begin
  if not public.is_staff_admin(auth.uid()) then return 0; end if;
  for a in select * from public.funding_alerts() loop
    for u in select distinct ur.user_id from public.user_roles ur where ur.role in ('super_admin', 'admin') loop
      if not exists (select 1 from public.notifications x
                     where x.user_id = u.user_id and x.ref_id = a.id and x.category = 'funding' and x.title = a.alert || ': ' || a.name
                       and x.created_at > now() - interval '30 days') then
        insert into public.notifications (user_id, category, title, body, link, ref_id)
        values (u.user_id, 'funding', a.alert || ': ' || a.name, 'Funding & sponsors', a.link, a.id);
        n := n + 1;
      end if;
    end loop;
  end loop;
  return n;
end;
$$;
revoke all on function public.funding_notify() from public, anon;
grant execute on function public.funding_notify() to authenticated;

-- A starting list (check each website: dates and rules change every year).
insert into public.funding_opportunities (kind, name, funder_type, website, what_is_funded, who_qualifies, documents_needed, usual_open_month, status, notes, created_by)
select * from (values
  ('opportunity', 'HWSETA – Discretionary grants (Expression of Interest)', 'seta', 'https://www.hwseta.org.za',
   'Bursaries, learnerships and skills programmes for unemployed and employed learners in health and social development.',
   'Accredited training providers and employers in the health and social development sector.',
   'QCTO / HWSETA accreditation for the course, CIPC documents, tax clearance (SARS PIN), B-BBEE certificate or affidavit, bank letter, partner employer / workplace letters, learner list.',
   1, 'watching', 'The 2026/27 Expression of Interest closed on 20 February 2026. Check the website from January for the next one.', null::uuid),
  ('opportunity', 'Provincial Department of Social Development – learnerships & training provider tenders', 'government', 'https://www.dsd.gov.za',
   'Learnerships and bursaries (e.g. social auxiliary work); the department appoints training providers through tenders.',
   'Accredited training providers registered on the Central Supplier Database (CSD).',
   'CSD registration, tax clearance, accreditation, B-BBEE, company profile, tender forms.',
   null, 'watching', 'Watch the provincial tender bulletin and the eTender portal (etenders.gov.za).', null),
  ('opportunity', 'Provincial Department of Health – bursaries & learnerships', 'government', null,
   'Bursaries / learnerships in health care.', 'Learners in the province; sometimes training providers by tender.', null,
   null, 'watching', 'Check your provincial Department of Health website.', null),
  ('opportunity', 'Municipal / Mayoral bursaries', 'government', null,
   'Bursaries for residents of the municipality.', 'Learners living in the municipality.', 'Learner ID, proof of residence, proof of registration and fees.',
   null, 'watching', 'Ask your local municipality when the mayoral bursary opens.', null),
  ('opportunity', 'EPWP social sector – home and community-based care', 'government', 'https://www.publicworks.gov.za',
   'Training for home and community-based care workers.', 'Organisations taking part in EPWP.', null,
   null, 'watching', null, null),
  ('opportunity', 'Company and family foundations (CSI) – Sponsor a learner', 'foundation', null,
   'Fees for learners who cannot afford them.', 'Learners in need; the academy applies on their behalf (with their written consent).', 'Proposal letter, cost per learner, results, accreditation.',
   null, 'watching', 'Many companies plan their CSI budgets at the start of their financial year.', null),
  ('sponsor', 'Hospitals, frail care / old age homes, home-based care companies', 'employer', null,
   'Fees for learners they could employ later (learnerships).',
   'Companies that pay the skills levy or want B-BBEE skills development points.',
   'Proposal letter; for learnerships: learnership agreement registered with the SETA.',
   null, 'to_contact', 'Selling points: B-BBEE skills development points, Section 12H learnership tax allowance (agreements before 1 April 2027 – confirm with SARS / their accountant), skills levy grants.', null),
  ('sponsor', 'Mines – Social and Labour Plans (community skills)', 'employer', null,
   'Skills training for people in the mine''s community.', 'Learners from the communities around the mine.', 'Proposal letter.',
   null, 'to_contact', null, null)
) as v(kind, name, funder_type, website, what_is_funded, who_qualifies, documents_needed, usual_open_month, status, notes, created_by)
where not exists (select 1 from public.funding_opportunities);

notify pgrst, 'reload schema';
