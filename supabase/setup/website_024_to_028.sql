-- =====================================================================
-- CNS-IMS · Website steps 024 to 028 in ONE go
-- Run in Supabase: SQL Editor -> New query -> make sure the box is EMPTY
-- -> paste -> Run.  Safe to run more than once.
-- (Step 023, the first website step, must already have been run.)
-- =====================================================================


-- ---------------- 20261206000024_website_design.sql ----------------
-- =====================================================================
-- CNS-IMS · Migration 024 · Website: the Christ Nursing Solutions design
--   * extra website settings: name/tagline, highlights strip, "How to
--     apply" steps, fees boxes, payment terms, prospectus & guide PDFs
--   * extra course details: type, NQF, credits, entry, fees, SAQA ID,
--     curriculum code, accreditation, what you learn, modules
--   * FAQ and learner reviews (testimonials)
--   * fills the website with the content of the design (only where
--     nothing has been filled in yet – your own changes are kept)
--
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- (Migrations 001-023 must already have been run.)
-- =====================================================================

alter table public.website_settings
  add column if not exists site_name        text not null default 'Christ Nursing Solutions',
  add column if not exists tagline          text default 'Healthcare & Social Care',
  add column if not exists company_reg      text,
  add column if not exists email2           text,
  add column if not exists highlights       text,   -- one per line: Title | text
  add column if not exists programmes_note  text,
  add column if not exists apply_steps      text,   -- one per line: Title | text
  add column if not exists documents_note   text,
  add column if not exists fees_boxes       text,   -- one per line: Title | text
  add column if not exists payment_terms    text,
  add column if not exists prospectus_path  text,
  add column if not exists guide_path       text;

alter table public.website_courses
  add column if not exists category          text not null default 'qualification' check (category in ('qualification', 'skills', 'short')),
  add column if not exists course_type       text,   -- e.g. OCCUPATIONAL CERTIFICATE
  add column if not exists nqf_level         integer check (nqf_level is null or nqf_level between 1 and 10),
  add column if not exists credits           integer check (credits is null or credits >= 0),
  add column if not exists entry_text        text,
  add column if not exists registration_fee_text text,
  add column if not exists monthly_fee_text  text,
  add column if not exists saqa_id           text,
  add column if not exists curriculum_code   text,
  add column if not exists accreditation_no  text,
  add column if not exists delivery          text,
  add column if not exists learn_points      text,   -- one per line
  add column if not exists modules           text,   -- one per line: Group | Module | credits
  add column if not exists notice            text;

create table if not exists public.website_faqs (
  id          uuid primary key default gen_random_uuid(),
  question    text not null check (length(trim(question)) > 0),
  answer      text not null,
  sort_order  integer not null default 0,
  published   boolean not null default true,
  created_at  timestamptz not null default now()
);

create table if not exists public.website_testimonials (
  id          uuid primary key default gen_random_uuid(),
  quote       text not null check (length(trim(quote)) > 0),
  name        text not null,
  detail      text,            -- e.g. Programme, year
  sort_order  integer not null default 0,
  published   boolean not null default true,
  created_at  timestamptz not null default now()
);

alter table public.website_faqs enable row level security;
alter table public.website_testimonials enable row level security;
drop policy if exists "Website FAQ: everyone reads published" on public.website_faqs;
create policy "Website FAQ: everyone reads published" on public.website_faqs for select to anon, authenticated
  using (published or public.is_staff_admin(auth.uid()));
drop policy if exists "Website FAQ: admins manage" on public.website_faqs;
create policy "Website FAQ: admins manage" on public.website_faqs for all to authenticated
  using (public.is_staff_admin(auth.uid())) with check (public.is_staff_admin(auth.uid()));
drop policy if exists "Website reviews: everyone reads published" on public.website_testimonials;
create policy "Website reviews: everyone reads published" on public.website_testimonials for select to anon, authenticated
  using (published or public.is_staff_admin(auth.uid()));
drop policy if exists "Website reviews: admins manage" on public.website_testimonials;
create policy "Website reviews: admins manage" on public.website_testimonials for all to authenticated
  using (public.is_staff_admin(auth.uid())) with check (public.is_staff_admin(auth.uid()));
grant select on public.website_faqs, public.website_testimonials to anon, authenticated;
grant insert, update, delete on public.website_faqs, public.website_testimonials to authenticated;

-- ---------------------------------------------------------------------
-- Content from the design (only fills what is still empty)
-- ---------------------------------------------------------------------
update public.website_settings set
  hero_title = case when hero_title = 'Start your nursing career with us' then E'Build your skills.\nCreate your future.\nStart today.' else hero_title end,
  hero_subtitle = case when hero_subtitle is null or hero_subtitle = 'Accredited, practical nursing training at Christ Nursing Solution Academy.'
    then 'QCTO-accredited occupational qualifications and CPD-certified healthcare skills programmes in Kimberley.' else hero_subtitle end,
  hero_image_path = coalesce(hero_image_path, '/site/hero.jpg'),
  applications_note = coalesce(applications_note, '2027 registration now open'),
  company_reg = coalesce(company_reg, '2019/069752/07'),
  phone = coalesce(phone, '041 379 1708'),
  whatsapp = coalesce(whatsapp, '067 781 6652'),
  email = coalesce(email, 'info@christnursingsolution.co.za'),
  address = coalesce(address, E'16 Market Street, City Centre\nKimberley, 8301'),
  about_text = coalesce(about_text, 'Christ Nursing Solutions offers Healthcare & Social Care training in Kimberley: QCTO-accredited occupational qualifications and CPD-certified skills programmes that combine classroom theory, practical skills and work experience.'),
  highlights = coalesce(highlights, E'QCTO accredited | Accreditation numbers listed on every programme\nSAQA-registered | Occupational qualifications, NQF Levels 2–5\nTheory + practice | Classroom, practical skills and work experience\nRegistered company | Reg. No. 2019/069752/07'),
  programmes_note = coalesce(programmes_note, 'Clinical Nursing Skills and Foundation Nursing Skills do not confer registration as a Professional Nurse. They serve as a stepping stone towards further healthcare studies.'),
  apply_steps = coalesce(apply_steps, E'Choose your programme | Check you meet the entry requirement.\nPrepare your documents | Certified ID, certified Matric or last school report, proof of address, passport photo.\nSubmit your application | Online, on WhatsApp, by email or at our office.\nSecure your seat | Pay the registration fee upon registration.'),
  documents_note = coalesce(documents_note, 'Documents must be clearly scanned. Make sure every page can be read easily.'),
  fees_boxes = coalesce(fees_boxes, E'Registration fee | Payable upon registration to secure your place.\nMonthly fees | Payable between the 25th and the 7th of each month.\nFull fee table | Every programme''s total cost is in the 2027 Prospectus.'),
  payment_terms = coalesce(payment_terms, 'Registration fee payable upon registration. Monthly fees payable between the 25th and the 7th of each month.')
where id;

insert into public.website_courses
  (title, category, course_type, nqf_level, credits, duration, entry_text, requirements, registration_fee_text, monthly_fee_text, fee_text,
   summary, description, image_path, saqa_id, curriculum_code, accreditation_no, delivery, learn_points, modules, notice, sort_order, qualification_id)
select v.title, v.category, v.course_type, v.nqf, v.credits, v.duration, v.entry, v.entry, v.reg, v.monthly, v.total,
       v.summary, v.description, v.image, v.saqa, v.curriculum, v.accreditation, v.delivery, v.learn, v.modules, v.notice, v.sort,
       (select q.id from public.qualifications q where q.title ilike '%' || v.title || '%' order by q.is_active desc limit 1)
from (values
  ('Social Auxiliary Worker', 'qualification', 'Occupational certificate', 5, 129, '18 months', 'Grade 12 (Matric pass)', 'R700', 'R850', 'R16,000',
   'Support social workers in delivering welfare services to individuals, families and communities.',
   'Support social workers in delivering welfare services to individuals, families and communities – from counselling and support groups to community development.',
   '/site/social-auxiliary-worker.jpg', '98890', '341203000', '03-QCTO/SDP191124141352', 'Theory, practical & work experience',
   E'Basic counselling and support for individuals and families\nRunning educational, life-skills and support-group programmes\nAssisting with community development projects\nCollecting and keeping data for social services\nSupervised work experience in social work settings',
   E'Knowledge modules | Social auxiliary work & welfare services in SA | 28\nKnowledge modules | Social work: methods and principles | 9\nKnowledge modules | Communication and life skills | 13\nPractical skill modules | Basic counselling and support | 7\nPractical skill modules | Intervening with individuals and families | 4\nPractical skill modules | Educational, life skills & support groups | 7\nPractical skill modules | Community development process | 8\nPractical skill modules | Data for social services strategies | 7\nWork experience modules | Client counselling and referral | 10\nWork experience modules | Non-therapeutic group processes | 14\nWork experience modules | Community development processes | 12\nWork experience modules | Social work administration | 10',
   null, 1),
  ('Health Promotion Officer', 'qualification', 'Occupational certificate', 3, 163, '18 months', 'Grade 10, 11 or 12', 'R700', 'R1,000', null,
   'Promote healthy lifestyles and disease prevention in communities.', null, '/site/health-promotion-officer.jpg',
   null, null, null, 'Theory, practical & work experience', null, null, null, 2),
  ('Home-Based Personal Care Worker', 'qualification', 'Occupational certificate', 3, 135, '18 months', 'Grade 10, 11 or 12', 'R700', 'R800', null,
   'Care for clients at home and in care settings.', null, '/site/home-based-care-worker.jpg',
   null, null, null, 'Theory, practical & work experience', null, null, null, 3),
  ('Home-Based Personal Care Assistant', 'qualification', 'Part-qualification', 2, 68, '12 months', 'Grade 10, 11 or 12', 'R700', 'R800', null,
   'Assist with the personal care of clients at home.', null, '/site/home-based-care-assistant.jpg',
   null, null, null, 'Theory, practical & work experience', null, null, null, 4),
  ('Clinical Nursing Skills', 'skills', 'Skills-based CPD programme', null, null, '12 months', 'Grade 12 (Matric)', 'R500', 'R500', null,
   'CPD-certified clinical nursing skills programme.', null, '/site/clinical-nursing-skills.jpg',
   null, null, null, 'Theory and practical', null, null,
   'This programme does not confer registration as a Professional Nurse. It serves as a stepping stone towards further healthcare studies.', 5),
  ('Foundation Nursing Skills', 'skills', 'Skills-based CPD programme', null, null, '12 months', 'Grade 10, 11 or 12', 'R500', 'R400', null,
   'CPD-certified foundation programme in basic nursing skills.', null, '/site/foundation-nursing-skills.jpg',
   null, null, null, 'Theory and practical', null, null,
   'This programme does not confer registration as a Professional Nurse. It serves as a stepping stone towards further healthcare studies.', 6)
) as v(title, category, course_type, nqf, credits, duration, entry, reg, monthly, total, summary, description, image, saqa, curriculum, accreditation, delivery, learn, modules, notice, sort)
where not exists (select 1 from public.website_courses);

insert into public.website_faqs (question, answer, sort_order)
select v.q, v.a, v.s
from (values
  ('Can I apply with Grade 10 or Grade 11?', 'Yes. Health Promotion Officer, Home-Based Personal Care Worker, Home-Based Personal Care Assistant and Foundation Nursing Skills accept Grade 10, 11 or 12. Social Auxiliary Worker and Clinical Nursing Skills require Grade 12 (Matric).', 1),
  ('Do my documents need to be certified?', 'Your ID and your Matric certificate or last school report must be certified copies.', 2),
  ('When are fees paid?', 'The registration fee is payable upon registration. Monthly fees are payable between the 25th and the 7th of each month.', 3),
  ('Will I become a registered nurse?', 'No. Clinical Nursing Skills and Foundation Nursing Skills do not confer registration as a Professional Nurse. They serve as a stepping stone towards further healthcare studies.', 4),
  ('Are the qualifications accredited?', 'Our occupational qualifications are QCTO-accredited and registered with SAQA. Accreditation numbers and SAQA IDs are listed on each programme page.', 5)
) as v(q, a, s)
where not exists (select 1 from public.website_faqs);

notify pgrst, 'reload schema';


-- ---------------- 20261206000025_website_gallery.sql ----------------
-- =====================================================================
-- CNS-IMS · Migration 025 · Website photo gallery
--   * photos at the bottom of the website (graduations, classes, events)
--   * managed in Website -> Photos
--   * starts with the two graduation photos
--
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- (Migrations 001-024 must already have been run.)
-- =====================================================================

alter table public.website_settings
  add column if not exists gallery_title text default 'Our graduates';

create table if not exists public.website_gallery (
  id          uuid primary key default gen_random_uuid(),
  image_path  text not null,
  caption     text,
  sort_order  integer not null default 0,
  published   boolean not null default true,
  created_at  timestamptz not null default now()
);

alter table public.website_gallery enable row level security;
drop policy if exists "Website gallery: everyone reads published" on public.website_gallery;
create policy "Website gallery: everyone reads published" on public.website_gallery for select to anon, authenticated
  using (published or public.is_staff_admin(auth.uid()));
drop policy if exists "Website gallery: admins manage" on public.website_gallery;
create policy "Website gallery: admins manage" on public.website_gallery for all to authenticated
  using (public.is_staff_admin(auth.uid())) with check (public.is_staff_admin(auth.uid()));
grant select on public.website_gallery to anon, authenticated;
grant insert, update, delete on public.website_gallery to authenticated;

insert into public.website_gallery (image_path, caption, sort_order)
select v.p, v.c, v.s
from (values
  ('/site/gallery-graduate-1.jpg', 'Certificate hand-over', 1),
  ('/site/gallery-graduation-2.jpg', 'Graduation ceremony', 2)
) as v(p, c, s)
where not exists (select 1 from public.website_gallery);

notify pgrst, 'reload schema';


-- ---------------- 20261206000026_website_more_photos.sql ----------------
-- =====================================================================
-- CNS-IMS · Migration 026 · Three more photos for the website gallery
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- (Migration 025 must already have been run.)
-- =====================================================================

insert into public.website_gallery (image_path, caption, sort_order)
select v.p, v.c, v.s
from (values
  ('/site/gallery-ceremony-stage.jpg', 'Our graduates on stage', 3),
  ('/site/gallery-graduates-2.jpg', 'Proud graduates', 4),
  ('/site/gallery-class-group.jpg', 'Our learners and staff', 5)
) as v(p, c, s)
where not exists (select 1 from public.website_gallery g where g.image_path = v.p);

-- The photos now show learners as well as graduates.
update public.website_settings set gallery_title = 'Our learners & graduates'
where gallery_title is null or gallery_title = 'Our graduates';

notify pgrst, 'reload schema';


-- ---------------- 20261206000027_website_layout.sql ----------------
-- =====================================================================
-- CNS-IMS · Migration 027 · Website layout choice
--   classic = green top with the photo next to the heading (the design)
--   photo   = big photo across the whole top, heading on the photo
--   light   = light and airy: white/mint top, rounded photo
-- Choose it in Website -> Home page & contact -> Website layout.
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- =====================================================================

alter table public.website_settings
  add column if not exists layout text not null default 'classic' check (layout in ('classic', 'photo', 'light'));

notify pgrst, 'reload schema';


-- ---------------- 20261206000028_website_slideshow.sql ----------------
-- =====================================================================
-- CNS-IMS · Migration 028 · Slideshow at the top of the website
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- (Migration 027 must already have been run.)
-- The main picture shows first; the photos in hero_slides follow,
-- fading from one to the next.
-- =====================================================================

do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'website_settings' and column_name = 'hero_slides'
  ) then
    alter table public.website_settings
      add column hero_slides text[] not null default '{}',
      add column hero_slide_seconds int not null default 5 check (hero_slide_seconds between 3 and 15);
    -- Start the slideshow with photos that came with the design.
    update public.website_settings set hero_slides = array[
      '/site/clinical-nursing-skills.jpg',
      '/site/gallery-graduates-2.jpg',
      '/site/home-based-care-worker.jpg'
    ];
  end if;
end $$;

alter table public.website_settings drop constraint if exists website_settings_hero_slides_max;
alter table public.website_settings
  add constraint website_settings_hero_slides_max check (coalesce(array_length(hero_slides, 1), 0) <= 12);

notify pgrst, 'reload schema';

