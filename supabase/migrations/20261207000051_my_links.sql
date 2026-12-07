-- =====================================================================
-- CNS-IMS · Migration 051 – "My links" on the Dashboard
-- Everyone can save their own links (name + web address). Each person sees
-- only their own links. Safe to run more than once.
-- =====================================================================

create table if not exists public.user_links (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade default auth.uid(),
  title       text not null check (length(trim(title)) between 1 and 120),
  url         text not null check (length(url) <= 2000 and (url ~* '^https?://[^\s]+$' or url ~ '^/[^\s]*$')),
  sort        integer not null default 0,
  created_at  timestamptz not null default now()
);
create index if not exists user_links_user_idx on public.user_links (user_id, sort, created_at);

alter table public.user_links enable row level security;
drop policy if exists "My links: own" on public.user_links;
create policy "My links: own" on public.user_links for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

grant select, insert, update, delete on public.user_links to authenticated;

notify pgrst, 'reload schema';
