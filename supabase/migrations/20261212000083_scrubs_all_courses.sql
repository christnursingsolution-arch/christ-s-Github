-- =====================================================================
-- 083 · Scrubs for every course except Social Auxiliary Worker
--   Puts the scrubs exactly as on the order forms, whatever they look like now:
--   * Female scrubs (female learners) and Male scrubs (male learners)
--   * R650 each, sizes XS–XXXL, name and school emblem on it
--   * available to order, for ALL courses EXCEPT Social Auxiliary Worker
--   * with the pictures from the order forms
--   Any scrubs item with another name (e.g. "Female Scrubs Uniform") is
--   switched off, so the learner gets one female or one male scrubs only.
-- Safe to run more than once. Run after 082.
-- =====================================================================

alter table public.uniform_items add column if not exists gender text not null default 'all';
-- Jackets and other items by their name (also done in 082).
update public.uniform_items set gender = 'female' where gender = 'all' and name ilike 'female%';
update public.uniform_items set gender = 'male'   where gender = 'all' and name ilike 'male%';

do $$
declare
  saw  uuid[] := coalesce((select array_agg(id) from public.qualifications where title ilike '%social auxiliary%'), '{}');
  sz   text[] := array['XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL'];
  note text := 'No refunds or exchanges will be allowed.';
  r    record;
begin
  for r in select * from (values
      ('Female scrubs', 'female', 'Berry scrub top and pants with your name and the school emblem.', '/uniforms/scrubs-female.jpg', 'This is for the female uniform. Kindly indicate your size when ordering. ', 2),
      ('Male scrubs',   'male',   'Green scrub top and pants with your name and the school emblem.', '/uniforms/scrubs-male.jpg',   'This is for the male uniform. Kindly indicate your size when ordering. ', 3)
    ) as v(name, gender, description, image, order_note, sort_order)
  loop
    if exists (select 1 from public.uniform_items where lower(trim(name)) = lower(r.name)) then
      update public.uniform_items set
        name = r.name, gender = r.gender, active = true,
        price = case when price > 0 then price else 650 end,
        sizes = case when coalesce(array_length(sizes, 1), 0) = 0 then sz else sizes end,
        images = case when coalesce(array_length(images, 1), 0) = 0 then array[r.image] else images end,
        description = coalesce(nullif(trim(description), ''), r.description),
        order_note = coalesce(nullif(trim(order_note), ''), r.order_note || note),
        audience = 'except', qualification_ids = saw, personalised = true
      where lower(trim(name)) = lower(r.name);
    else
      insert into public.uniform_items (name, description, sizes, colours, images, price, size_prices, active, sort_order, audience, qualification_ids, personalised, order_note, gender)
      values (r.name, r.description, sz, '{}', array[r.image], 650, '{}'::jsonb, true, r.sort_order, 'except', saw, true, r.order_note || note, r.gender);
    end if;
  end loop;

  -- Other scrubs items (duplicates under another name) are switched off – not deleted.
  update public.uniform_items set active = false
  where name ilike '%scrub%' and lower(trim(name)) not in ('female scrubs', 'male scrubs');
end $$;

notify pgrst, 'reload schema';
