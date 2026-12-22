-- =====================================================================
-- CNS-IMS · Migration 119 · Register: knowledge, practical or both
--   class_sessions.session_type   knowledge / practical / both
--   class_sessions.second_module_id  the practical module when a class
--                                    covered a knowledge AND a practical module
--
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- =====================================================================

alter table public.class_sessions
  add column if not exists session_type text check (session_type is null or session_type in ('knowledge', 'practical', 'both')),
  add column if not exists second_module_id uuid references public.modules (id) on delete set null;

create index if not exists class_sessions_second_module_idx on public.class_sessions (second_module_id);

notify pgrst, 'reload schema';
