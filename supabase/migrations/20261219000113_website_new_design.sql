-- =====================================================================
-- 113 · New website design ("Modern")
--   * New layout "modern": a full website with pages for Programmes,
--     each programme, Fees, Admissions, About us, FAQ, Contact and
--     Privacy policy.
--   * Programmes get "Career opportunities".
--   * The six programmes, the FAQ and the home page get the wording of
--     the new design. Everything stays editable under Website.
-- =====================================================================

alter table public.website_settings drop constraint if exists website_settings_layout_check;
alter table public.website_settings add constraint website_settings_layout_check check (layout in ('classic', 'photo', 'light', 'modern'));

alter table public.website_courses add column if not exists careers text;

update public.website_settings set
  layout        = 'modern',
  site_name     = 'Christ Nursing Solutions',
  tagline       = 'Healthcare & social care training',
  hero_title    = 'Accredited healthcare and social care training',
  hero_subtitle = 'Accredited occupational qualifications and skills-based healthcare programmes that prepare students for rewarding careers in healthcare and social care, and equip them to be workplace-ready.',
  hero_image_path = '/site/gallery-class-group.jpg',
  phone         = '067 781 6652',
  whatsapp      = '067 781 6652',
  address       = E'16 Market Street, Kimberley, 8301\nNorthern Cape',
  about_text    = 'A healthcare and social care training academy offering accredited occupational qualifications and skills-based healthcare programmes that prepare students for meaningful, workplace-ready careers.'
where id;

-- The six programmes, as in the design (matched on their names).
with v(pattern, title, course_type, nqf, credits, duration, entry, monthly, summary, learn, careers, saqa, curriculum, accreditation, image, notice, sort) as (values
  ('%care assistant%', 'Home Based Personal Care Assistant', 'Part qualification', 2, 68, '12 months', 'Grade 10, 11 or 12', 'R800',
   'Develops the skills to assist individuals with personal care and daily activities in home-based settings.',
   E'Safe care practices in the home\nPersonal hygiene and assistance with daily living\nRespectful, effective communication\nUpholding the dignity of the person in care',
   E'Home-based care assistant\nCommunity care projects\nProgression to Home Based Personal Care Worker (NQF Level 3)',
   '104779', '532904-001-00-01', '03-QCTO/SDP030326171014', '/site/home-based-care-assistant.jpg', null, 1),
  ('%care worker%', 'Home Based Personal Care Worker', 'Occupational certificate', 3, 135, '18 months', 'Grade 10, 11 or 12', 'R800',
   'Prepares students to provide personal care and support to individuals in their homes and communities.',
   E'Basic personal care\nAssistance with activities of daily living\nMaintaining a safe care environment\nPromoting wellbeing and dignity',
   E'Home-based personal care worker\nCaregiver in frail care and residential facilities\nCommunity-based care programmes',
   '104792', '532904-001-00-00', '03-QCTO/SDP210524100802', '/site/care-at-home.jpg', null, 2),
  ('%health promotion%', 'Health Promotion Officer', 'Occupational certificate', 3, 163, '18 months', 'Grade 10, 11 or 12', 'R1,000',
   'Equips students to promote healthier communities through health education, disease prevention and awareness.',
   E'Health education and promotion\nDisease prevention\nCommunity awareness initiatives\nHealthy lifestyle practices',
   E'Health promotion officer\nCommunity health awareness programmes\nOutreach teams at clinics and NGOs',
   '94597', '325301-001', '03-QCTO/SDP030326171014', '/site/health-promotion-officer.jpg', null, 3),
  ('%social auxiliary%', 'Social Auxiliary Worker', 'Occupational certificate', 5, 129, '18 months', 'Grade 12 (National Senior Certificate)', 'R850',
   'Prepares students to support individuals, families and communities under the guidance of social work professionals.',
   E'Communication and helping skills\nSupport for individuals and families\nCommunity services\nSocial auxiliary work practice',
   E'Social auxiliary worker under the supervision of a social worker\nNon-profit and welfare organisations\nChild, youth and family programmes',
   '98890', '341203000', '03-QCTO/SDP191124141352', '/site/social-auxiliary-worker.jpg',
   'Professional registration: students enrolled for this qualification register with the South African Council for Social Service Professions (SACSSP). Christ Nursing Solutions is recognised by the SACSSP as a skills development provider.', 4),
  ('%foundation nursing%', 'Foundation Nursing Skills', 'Skills-based CPD programme', null, null, '12 months', 'Grade 10, 11 or 12', 'R400',
   'An introduction to healthcare, covering basic patient care and nursing support skills.',
   E'Fundamental healthcare principles\nPersonal hygiene and patient support\nCommunication in care settings\nSafe care practices',
   E'Support roles in care settings\nA foundation for further studies, including nursing',
   null, null, null, '/site/foundation-nursing-skills.jpg',
   'This is a skills-based programme and not a professional nursing qualification. It develops valuable patient care skills and provides a sound foundation for further studies in nursing.', 5),
  ('%clinical nursing%', 'Clinical Nursing Skills', 'Skills-based CPD programme', null, null, '12 months', 'Grade 12 (National Senior Certificate)', 'R500',
   'Develops essential clinical and patient care skills for the healthcare environment.',
   E'Safe patient care\nInfection prevention and control\nBasic clinical procedures\nProfessional healthcare practice',
   E'Support roles in clinical settings\nPreparation for further healthcare studies, including nursing',
   null, null, null, '/site/clinical-nursing-skills.jpg',
   'This is a skills-based programme and not a professional nursing qualification. It develops valuable patient care skills and provides a sound foundation for further studies in nursing.', 6)
)
update public.website_courses c set
  title = v.title, course_type = v.course_type, nqf_level = v.nqf, credits = v.credits, duration = v.duration,
  entry_text = v.entry, requirements = v.entry, monthly_fee_text = v.monthly, summary = v.summary,
  learn_points = v.learn, careers = v.careers,
  saqa_id = coalesce(v.saqa, c.saqa_id), curriculum_code = coalesce(v.curriculum, c.curriculum_code),
  accreditation_no = coalesce(v.accreditation, c.accreditation_no),
  image_path = v.image, notice = v.notice, sort_order = v.sort,
  delivery = 'Face-to-face or online, depending on the programme', published = true
from v
where c.title ilike v.pattern;

-- FAQ from the design. The five first questions from update 024 are hidden (not deleted) if nobody changed them.
update public.website_faqs f set published = false
from (values
  ('Can I apply with Grade 10 or Grade 11?', 'Yes. Health Promotion Officer, Home-Based Personal Care Worker, Home-Based Personal Care Assistant and Foundation Nursing Skills accept Grade 10, 11 or 12. Social Auxiliary Worker and Clinical Nursing Skills require Grade 12 (Matric).'),
  ('Do my documents need to be certified?', 'Your ID and your Matric certificate or last school report must be certified copies.'),
  ('When are fees paid?', 'The registration fee is payable upon registration. Monthly fees are payable between the 25th and the 7th of each month.'),
  ('Will I become a registered nurse?', 'No. Clinical Nursing Skills and Foundation Nursing Skills do not confer registration as a Professional Nurse. They serve as a stepping stone towards further healthcare studies.'),
  ('Are the qualifications accredited?', 'Our occupational qualifications are QCTO-accredited and registered with SAQA. Accreditation numbers and SAQA IDs are listed on each programme page.')
) as o(q, a)
where f.question = o.q and f.answer = o.a;

insert into public.website_faqs (question, answer, sort_order)
select v.q, v.a, v.s
from (values
  ('Are your programmes nursing qualifications?', 'Our programmes are occupational qualifications and skills-based programmes in healthcare and social care; they are not professional nursing qualifications. They build a solid foundation in patient care and professional practice, and some of our students have gone on to further their studies in nursing.', 1),
  ('What is the difference between a QCTO qualification and a CPD programme?', 'A QCTO occupational qualification is registered on the National Qualifications Framework, carries an NQF level and credits, and includes an external assessment quality-assured by the Quality Council for Trades and Occupations. A skills-based CPD programme is a shorter programme that develops specific practical competencies.', 2),
  ('What are the entry requirements?', 'Home Based Personal Care Assistant, Home Based Personal Care Worker, Health Promotion Officer and Foundation Nursing Skills require Grade 10, 11 or 12. Social Auxiliary Worker and Clinical Nursing Skills require Grade 12 (National Senior Certificate).', 3),
  ('How do I apply?', 'Apply online through our application system, which takes approximately ten minutes, or visit our office, where our friendly staff will gladly assist you.', 4),
  ('How are fees structured?', 'Tuition is spread across convenient monthly instalments for the duration of the programme, ranging from R400 to R1,000 per month depending on the programme. A once-off registration fee confirms enrolment. Fees for bursary and sponsored students differ, and a quotation is available on request.', 5),
  ('What payment reference should I use?', 'Please use your name and surname as the payment reference. Our banking details are provided in the online application form once a programme has been selected, and are also available at our office.', 6),
  ('Do Social Auxiliary Worker students register with a professional council?', 'Yes. Social Auxiliary Worker students register with the South African Council for Social Service Professions (SACSSP). Christ Nursing Solutions is recognised by the SACSSP as a skills development provider.', 7),
  ('Are classes presented face-to-face or online?', 'Classes are offered face-to-face and online, depending on the programme selected. The available mode of study is confirmed during the application process.', 8),
  ('How can I verify the accreditation?', 'SAQA IDs and QCTO accreditation numbers are published on each programme page and on our About us page. Accreditation may be verified on the QCTO website at qcto.org.za, or by contacting the QCTO directly. Our CPD programmes are accredited by the SA CPD Body under accreditation number 50502026/0031.', 9),
  ('What is the Student Portal?', 'The Student Portal gives enrolled students access to their learning information and resources. Learners sign in at student.christnursingsolution.co.za, or through the Student Portal link at the bottom of every page.', 10)
) as v(q, a, s)
where not exists (select 1 from public.website_faqs f where f.question = v.q);

notify pgrst, 'reload schema';
