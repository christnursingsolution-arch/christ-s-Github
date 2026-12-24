-- Update 135: more Northern Cape mines and the other SETAs on Funding & sponsors.
-- Researched December 2026; programmes and dates change every year, so check each website before applying.
insert into public.funding_opportunities (kind, name, funder_type, website, what_is_funded, who_qualifies, usual_open_month, status, notes)
select v.* from (values
  -- Mines (Companies to approach)
  ('sponsor', 'SIOC Community Development Trust (Kumba Iron Ore)', 'foundation', null::text,
   'Community development in the areas around Kumba''s mines (John Taolo Gaetsewe / ZF Mgcawu).', 'Projects and people in those communities.', null::int,
   'to_contact', 'Kumba''s community trust; partner of youth development programmes in Kuruman (2026).'),
  ('sponsor', 'Assmang – Black Rock Mine (near Kuruman)', 'employer', 'https://www.arm.co.za',
   'Bursaries (with Ga-Segonyana Local Municipality) and community skills through its Social and Labour Plan.', 'Mainly learners from the mine''s host communities.', null,
   'to_contact', 'Ga-Segonyana municipality runs a bursary with Assmang (skills development facilitator at the municipal offices in Kuruman). Ask about funding care / health training for local learners.'),
  ('sponsor', 'South32 – Hotazel Manganese Mines', 'employer', 'https://www.south32.net',
   'HMM Community Bursary for local students; community projects in John Taolo Gaetsewe district.', 'Learners from its host communities.', null,
   'to_contact', 'Its bursaries have mostly been for university fields – ask the community / social performance team about care and health training.'),
  ('sponsor', 'Tshipi é Ntle Manganese (Tshipi Borwa mine)', 'employer', null,
   'Community and youth development through its Social and Labour Plan.', 'Host communities near Hotazel / Kuruman.', null,
   'to_contact', 'Partner in Kuruman youth development programmes (2026).'),
  ('sponsor', 'Vedanta Zinc International – Gamsberg (Aggeneys)', 'employer', 'https://vedanta-zincinternational.com',
   'Bursaries, internships and community skills in its Social and Labour Plan.', 'Namakwa communities.', null,
   'to_contact', 'Same group as Black Mountain Mining.'),
  ('sponsor', 'Ekapa Minerals – Kimberley', 'employer', null,
   'Earlier: bursaries for students in Frances Baard district.', 'Frances Baard district residents.', null,
   'to_contact', 'LOW chance at the moment: in 2026 the mine was in liquidation / business rescue. Check again later.'),
  ('sponsor', 'Copper mines – Copper 360 (Okiep area), Orion (Prieska)', 'employer', null,
   'Community skills through their Social and Labour Plans.', 'Namakwa / Prieska communities.', null,
   'to_contact', 'Smaller and newer mines – ask for the SLP / community manager.'),
  -- SETAs (Funding to apply for)
  ('opportunity', 'MQA (Mining SETA) – Mine Community Development & Unemployed Youth programmes', 'seta', 'https://mqa.org.za',
   'Skills training for unemployed people (youth 18–35) from mining and labour-sending communities.', 'Applications through the MQA discretionary grant system; often together with a mine.', 1,
   'watching', 'The 2026/27 briefing was in January 2026. A good route together with a Northern Cape mine.'),
  ('opportunity', 'Services SETA – Discretionary grants', 'seta', 'https://www.serviceseta.org.za',
   'Learnerships, skills programmes and bursaries in the services sector.', 'Accredited skills development providers and employers in the services sector.', 5,
   'watching', 'Only for training in the services sector – your nursing / social care courses fall under HWSETA. 2026/27 windows closed (May and November 2026).'),
  ('opportunity', 'LGSETA (Local Government SETA) – bursaries & learnerships', 'seta', 'https://www.lgseta.org.za',
   'Bursaries for unemployed people and learnerships in local government.', 'Municipalities and their communities.', 11,
   'watching', 'The bursary for unemployed people closed on 10 December 2026. Useful together with a municipality (e.g. community health / home-based care projects).'),
  ('opportunity', 'ETDP SETA – Early Childhood Development', 'seta', 'https://www.etdpseta.org.za',
   'Education and early childhood development training.', 'Only if you offer ECD / education courses.', null,
   'watching', 'Not for nursing / social care courses.'),
  ('opportunity', 'National Skills Fund (NSF)', 'government', 'https://www.nsf.gov.za',
   'Large skills projects for unemployed people, through open calls for proposals.', 'Accredited training providers and partners.', null,
   'watching', 'Calls depend on the NSF budget – check the website.')
) as v(kind, name, funder_type, website, what_is_funded, who_qualifies, usual_open_month, status, notes)
where not exists (select 1 from public.funding_opportunities f where f.name = v.name);
notify pgrst, 'reload schema';
