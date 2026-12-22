-- =====================================================================
-- CNS-IMS · Migration 126 · Practical placement letter: supervision only for
-- the Social Auxiliary Worker course; supervisor optional
--   * CNS-F22: the sentence that the learner will be supervised and assessed
--     is shown only when the learner's course is Social Auxiliary Work
--     (placeholder {supervision}).
--   * CNS-F14: the supervisor / mentor name is optional.
--
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- =====================================================================

update public.form_templates
   set body = replace(body,
         'The practical training is a requirement of the programme. The learner will be supervised and assessed according to the programme''s practical requirements and will follow your facility''s rules, uniform and confidentiality requirements.',
         'The practical training is a requirement of the programme.{supervision} The learner will follow your facility''s rules, uniform and confidentiality requirements.'),
       updated_at = now()
 where code = 'CNS-F22' and body not like '%{supervision}%';

update public.form_templates
   set fields = (select jsonb_agg(case when f->>'label' = 'Supervisor / mentor name' then f || '{"required": false}'::jsonb else f end)
                 from jsonb_array_elements(fields) f),
       updated_at = now()
 where code = 'CNS-F14' and jsonb_array_length(fields) > 0;

select code, title, body like '%{supervision}%' as supervision_placeholder from public.form_templates where code in ('CNS-F14', 'CNS-F22');
