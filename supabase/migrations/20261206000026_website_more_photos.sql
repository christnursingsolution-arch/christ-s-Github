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
