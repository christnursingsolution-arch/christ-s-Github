-- Update 137: MySol Foundation (MySol Holdings & Logistics, mining contractor, Rustenburg) on Funding & sponsors.
insert into public.funding_opportunities (kind, name, funder_type, website, what_is_funded, who_qualifies, status, contact_phone, notes)
select 'sponsor', 'MySol Foundation (MySol Holdings & Logistics)', 'foundation', 'https://mysolholdings.co.za/mysol-foundation/',
  'Bursaries for students who cannot afford their studies, driver and mining-machine operator training, food parcels and school uniforms.',
  'Mainly people from mining-affected communities.', 'to_contact', '014 250 0400',
  'Registered non-profit started by MySol Holdings & Logistics (mining contractor, head office Rustenburg). Approach with the first letter. Beware of fake "MySol" sites and pages: use only the official mysolholdings.co.za site and office number.'
where not exists (select 1 from public.funding_opportunities f where f.name = 'MySol Foundation (MySol Holdings & Logistics)');
notify pgrst, 'reload schema';
