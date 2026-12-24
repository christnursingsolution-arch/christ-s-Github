-- Update 134: more companies on Funding & sponsors -> Companies to approach.
-- Researched December 2026; programmes change every year, so check each website before you approach them.
insert into public.funding_opportunities (kind, name, funder_type, website, what_is_funded, who_qualifies, status, notes)
select v.* from (values
  ('sponsor', 'Kumba Iron Ore (Anglo American) – Sishen / Kolomela', 'employer', 'https://www.angloamerican.com',
   'Community projects and skills through its Social and Labour Plan (SLP) in the Northern Cape.', 'People from the communities around its mines (e.g. Kathu, Postmasburg, Dingleton).',
   'to_contact', 'Good match: Northern Cape mine with SLP skills obligations. Ask for the SLP / community development manager.'),
  ('sponsor', 'Petra Diamonds – Finsch / Kimberley area', 'employer', 'https://www.petradiamonds.com',
   'Community and skills projects through its Social and Labour Plan.', 'Communities around its operations.',
   'to_contact', 'Northern Cape mine. Ask for the SLP / social performance manager.'),
  ('sponsor', 'Black Mountain Mining (Vedanta Zinc International) – Aggeneys', 'employer', 'https://vedanta-zincinternational.com',
   'Bursaries, internships and skills development in its 2024–2029 Social and Labour Plan.', 'Communities in the Namakwa area.',
   'to_contact', 'Its published SLP has a bursaries and skills section.'),
  ('sponsor', 'Private hospital groups (Netcare, Mediclinic, Life Healthcare) – local hospitals', 'employer', null,
   'Practical training placements, learnerships, possible sponsorship.', 'Learners in healthcare courses.',
   'to_contact', 'Approach the hospital manager / training & development at your local private hospital. They need care workers.'),
  ('sponsor', 'Shoprite Group (Shoprite / Checkers)', 'employer', 'https://www.shopriteholdings.co.za',
   'Own bursaries for university degrees (e.g. accounting, retail, supply chain) with a work-back; CSI mainly food security.', null,
   'to_contact', 'Low chance for nursing / social care fees: their bursaries are for their own fields at universities. Try the local store / CSI for a once-off donation.'),
  ('sponsor', 'Volkswagen Community Trust', 'foundation', 'https://www.vw.co.za/en/volkswagen-experience/corporate-information/csi.html',
   'Education and NPO support, mainly in Kariega / Nelson Mandela Bay (Eastern Cape).', null,
   'to_contact', 'Low chance outside the Eastern Cape.'),
  ('sponsor', 'BMW Group South Africa', 'foundation', 'https://www.bmw.co.za',
   'CSI: schools and STEM education (mainly Gauteng); bursaries for engineering / IT.', null,
   'to_contact', 'Low chance for healthcare / social care fees.')
) as v(kind, name, funder_type, website, what_is_funded, who_qualifies, status, notes)
where not exists (select 1 from public.funding_opportunities f where f.name = v.name);
notify pgrst, 'reload schema';
