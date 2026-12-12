-- =====================================================================
-- 084 · Social Auxiliary Worker golf shirt in the uniform reminder
--   * switched on, for the Social Auxiliary Worker course(s) only, for
--     females and males, colours Pink and Green, with the pictures
--   * no price yet: the reminder email shows "Price: ask the office".
--     Set the price in Inventory & uniforms → Uniforms & prices to let
--     the office order it.
--   * the jackets are for every course, Social Auxiliary Worker included.
-- Safe to run more than once. Run after 083.
-- =====================================================================

alter table public.uniform_items add column if not exists gender text not null default 'all';

do $$
declare
  saw  uuid[] := coalesce((select array_agg(id) from public.qualifications where title ilike '%social auxiliary%'), '{}');
  sz   text[] := array['XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL'];
begin
  if exists (select 1 from public.uniform_items where name ilike '%social auxiliary%' or name ilike '%golf shirt%') then
    update public.uniform_items set
      active = true, gender = 'all', audience = 'only', qualification_ids = saw,
      colours = case when coalesce(array_length(colours, 1), 0) = 0 then array['Pink', 'Green'] else colours end,
      images = case when coalesce(array_length(images, 1), 0) = 0 then array['/uniforms/saw-shirt-pink.jpg', '/uniforms/saw-shirt-green.jpg'] else images end,
      sizes = case when coalesce(array_length(sizes, 1), 0) = 0 then sz else sizes end
    where name ilike '%social auxiliary%' or name ilike '%golf shirt%';
  else
    insert into public.uniform_items (name, description, sizes, colours, images, price, size_prices, active, sort_order, audience, qualification_ids, personalised, order_note, gender)
    values ('Social Auxiliary Worker golf shirt', 'Golf shirt with the academy emblem. For females and males.', sz,
      array['Pink', 'Green'], array['/uniforms/saw-shirt-pink.jpg', '/uniforms/saw-shirt-green.jpg'],
      0, '{}'::jsonb, true, 1, 'only', saw, false,
      'This uniform is for Females & Males. Kindly indicate your size and colour when ordering. No refunds or exchanges will be allowed.', 'all');
  end if;
  update public.uniform_items set audience = 'all', qualification_ids = '{}' where name ilike '%jacket%';
end $$;

notify pgrst, 'reload schema';
