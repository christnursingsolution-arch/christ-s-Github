-- =====================================================================
-- CNS-IMS · Migration 125 · Staff signatures (sign once, used on letters)
--   Each manager / staff member signs once (Forms & signatures → My signature).
--   Their saved signature is placed on the letters and forms they print, and
--   used as the witness / supervisor signature when a learner signs a form.
--
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- =====================================================================

create table if not exists public.staff_signatures (
  user_id     uuid primary key references auth.users (id) on delete cascade,
  signature   text not null check (signature like 'data:image/png;base64,%' and length(signature) < 600000),
  full_name   text,
  job_title   text,
  updated_at  timestamptz not null default now()
);

alter table public.staff_signatures enable row level security;

drop policy if exists "Staff signatures: own read" on public.staff_signatures;
create policy "Staff signatures: own read" on public.staff_signatures for select to authenticated
  using (user_id = auth.uid() or public.has_role(auth.uid(), 'super_admin'));

drop policy if exists "Staff signatures: own add" on public.staff_signatures;
create policy "Staff signatures: own add" on public.staff_signatures for insert to authenticated
  with check (user_id = auth.uid()
              and (public.is_staff_admin(auth.uid()) or public.has_role(auth.uid(), 'facilitator') or public.has_role(auth.uid(), 'staff')));

drop policy if exists "Staff signatures: own change" on public.staff_signatures;
create policy "Staff signatures: own change" on public.staff_signatures for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "Staff signatures: own delete" on public.staff_signatures;
create policy "Staff signatures: own delete" on public.staff_signatures for delete to authenticated
  using (user_id = auth.uid());

grant select, insert, update, delete on public.staff_signatures to authenticated;

notify pgrst, 'reload schema';

-- Forms are signed by the supervisor / manager only: the learner's signature is no longer required.
alter table public.signed_forms alter column signature drop not null;
alter table public.signed_forms drop constraint if exists signed_forms_signature_check;
alter table public.signed_forms add constraint signed_forms_signature_check
  check (signature is null or (signature like 'data:image/png;base64,%' and length(signature) < 600000));
