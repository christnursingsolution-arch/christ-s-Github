-- =====================================================================
-- 085 · Uniform colour by gender
--   uniform_items.colour_genders: which colour is for whom, e.g.
--   {"Pink": "female", "Green": "male"}. Colours not listed are for everyone.
--   The Social Auxiliary Worker golf shirt: pink for females, green for males.
-- Safe to run more than once.
-- =====================================================================

alter table public.uniform_items
  add column if not exists colour_genders jsonb not null default '{}'::jsonb;

update public.uniform_items
set colour_genders = '{"Pink": "female", "Green": "male"}'::jsonb
where (name ilike '%social auxiliary%' or name ilike '%golf shirt%')
  and colour_genders = '{}'::jsonb;

notify pgrst, 'reload schema';
