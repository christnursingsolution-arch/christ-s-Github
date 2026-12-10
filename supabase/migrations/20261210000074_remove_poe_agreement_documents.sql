-- =====================================================================
-- CNS-IMS · Update 074 · Remove "Portfolio of Evidence" and "Student agreement"
-- from the learners' document checklist.
--   * new learners no longer get them on their checklist
--   * they are removed from every learner's checklist, except where a file
--     was already uploaded (that file is kept on the learner's file)
--   * the document types are deleted once no learner uses them any more
-- =====================================================================
update public.document_types set is_required = false
 where name in ('Portfolio of Evidence', 'Student agreement');

delete from public.student_documents sd
 using public.document_types dt
 where sd.document_type_id = dt.id
   and dt.name in ('Portfolio of Evidence', 'Student agreement')
   and sd.file_path is null;

delete from public.document_types dt
 where dt.name in ('Portfolio of Evidence', 'Student agreement')
   and not exists (select 1 from public.student_documents sd where sd.document_type_id = dt.id);

notify pgrst, 'reload schema';
