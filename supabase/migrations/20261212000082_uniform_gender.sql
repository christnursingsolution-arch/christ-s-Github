-- =====================================================================
-- 082 · Uniforms by gender
--   * uniform_items.gender: all / female / male. The uniform reminder email
--     sends each learner the uniforms for their gender (from their
--     registration) plus the uniforms for everyone. Learners with no gender
--     (or "Other") get all of them.
--   * Existing items are set from their name (Female … / Male …).
--   * The scrubs and jackets from the order forms are added again if they are
--     missing, and the scrubs are switched on (R650).
-- Safe to run more than once. Run after 042.
-- =====================================================================

alter table public.uniform_items
  add column if not exists gender text not null default 'all';
do $$ begin
  alter table public.uniform_items add constraint uniform_items_gender_check check (gender in ('all', 'female', 'male'));
exception when duplicate_object then null; end $$;

update public.uniform_items set gender = 'female' where gender = 'all' and name ilike 'female%';
update public.uniform_items set gender = 'male'   where gender = 'all' and name ilike 'male%';

do $$
declare
  saw  uuid[] := coalesce((select array_agg(id) from public.qualifications where title ilike '%Social Auxiliary%'), '{}');
  sz   text[] := array['XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL'];
  note text := 'No refunds or exchanges will be allowed.';
begin
  insert into public.uniform_items (name, description, sizes, colours, images, price, size_prices, active, sort_order, audience, qualification_ids, personalised, order_note, gender)
  select v.* from (values
    ('Female scrubs', 'Berry scrub top and pants with your name and the school emblem.', sz,
      '{}'::text[], array['/uniforms/scrubs-female.jpg'],
      650::numeric, '{}'::jsonb, true, 2, 'except', saw, true, 'This is for the female uniform. Kindly indicate your size when ordering. ' || note, 'female'),
    ('Male scrubs', 'Green scrub top and pants with your name and the school emblem.', sz,
      '{}'::text[], array['/uniforms/scrubs-male.jpg'],
      650::numeric, '{}'::jsonb, true, 3, 'except', saw, true, 'This is for the male uniform. Kindly indicate your size when ordering. ' || note, 'male'),
    ('Female jacket', 'Grey fleece jacket with your name.', sz,
      '{}'::text[], array['/uniforms/jacket-female.jpg'],
      450::numeric, '{"XXL": 550, "XXXL": 550}'::jsonb, true, 4, 'all', '{}'::uuid[], true, 'R450 for XS to XL and R550 for XXL to XXXL. Kindly indicate your size when ordering. ' || note, 'female'),
    ('Male jacket', 'Grey fleece jacket with your name.', sz,
      '{}'::text[], array['/uniforms/jacket-male.jpg'],
      450::numeric, '{"XXL": 550, "XXXL": 550}'::jsonb, true, 5, 'all', '{}'::uuid[], true, 'R450 for XS to XL and R550 for XXL to XXXL. Kindly indicate your size when ordering. ' || note, 'male')
  ) as v(name, description, sizes, colours, images, price, size_prices, active, sort_order, audience, qualification_ids, personalised, order_note, gender)
  where not exists (select 1 from public.uniform_items u where lower(u.name) = lower(v.name));

  -- The scrubs must be orderable (they had been left off in some systems).
  update public.uniform_items set active = true, price = case when price > 0 then price else 650 end
  where name in ('Female scrubs', 'Male scrubs');
end $$;

notify pgrst, 'reload schema';
