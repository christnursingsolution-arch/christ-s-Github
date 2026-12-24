-- Update 136: more Northern Cape manganese mines (Kalahari manganese field, Hotazel / Kuruman) on Funding & sponsors.
-- Check each mine's community / SLP contact before you approach them.
insert into public.funding_opportunities (kind, name, funder_type, website, what_is_funded, who_qualifies, status, notes)
select v.* from (values
  ('sponsor', 'Mokala Manganese Mine (near Hotazel)', 'employer', null::text,
   'Community skills and development through its Social and Labour Plan.', 'Host communities around Hotazel / Kuruman (John Taolo Gaetsewe district).',
   'to_contact', 'Newer mine about 4 km north-west of Hotazel on the R380 (Kuruman – Black Rock road). Ask for the SLP / community development officer.'),
  ('sponsor', 'Kudumane Manganese Resources (KMR) – Hotazel', 'employer', null,
   'Community skills and development through its Social and Labour Plan.', 'Host communities around Hotazel.',
   'to_contact', 'About 1 km from Hotazel. Ask for the SLP / community development officer.'),
  ('sponsor', 'United Manganese of Kalahari (UMK) – Hotazel area', 'employer', null,
   'Community skills and development through its Social and Labour Plan.', 'Host communities in John Taolo Gaetsewe district.',
   'to_contact', 'Ask for the SLP / community development officer.'),
  ('sponsor', 'Kalagadi Manganese – Hotazel area', 'employer', null,
   'Community skills and development through its Social and Labour Plan.', 'Host communities in John Taolo Gaetsewe district.',
   'to_contact', 'Ask for the SLP / community development officer.')
) as v(kind, name, funder_type, website, what_is_funded, who_qualifies, status, notes)
where not exists (select 1 from public.funding_opportunities f where f.name = v.name);
notify pgrst, 'reload schema';
