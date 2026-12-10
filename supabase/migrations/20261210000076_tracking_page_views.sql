-- =====================================================================
-- CNS-IMS · Update 076 · Did the applicant open "Track my application"?
-- Every time an applicant opens their application page (from the link in
-- the email, or by typing their reference + ID number), it is noted, so
-- staff can see when they last looked. At most one note per 10 minutes.
-- =====================================================================
create table if not exists public.application_page_views (
  id              uuid primary key default gen_random_uuid(),
  application_id  uuid not null references public.applications (id) on delete cascade,
  via             text not null default 'link' check (via in ('link', 'reference')),
  viewed_at       timestamptz not null default now()
);
create index if not exists application_page_views_app_idx on public.application_page_views (application_id, viewed_at desc);

alter table public.application_page_views enable row level security;
drop policy if exists "Application page views: staff read" on public.application_page_views;
create policy "Application page views: staff read" on public.application_page_views for select to authenticated
  using (public.is_staff_admin(auth.uid()));
grant select on public.application_page_views to authenticated;

-- Called by the "Track my application" page after the application was found.
create or replace function public.note_application_view(
  p_token uuid default null,
  p_reference text default null,
  p_id_number text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  _id uuid;
  _via text := 'link';
begin
  if p_token is not null then
    select id into _id from public.applications where tracking_token = p_token;
  elsif coalesce(trim(p_reference), '') <> '' and coalesce(trim(p_id_number), '') <> '' then
    select id into _id from public.applications
     where upper(reference_number) = upper(trim(p_reference))
       and replace(id_number, ' ', '') = replace(trim(p_id_number), ' ', '');
    _via := 'reference';
  end if;
  if _id is null then return; end if;
  -- Staff looking at the page themselves are not counted.
  if auth.uid() is not null and public.is_staff_admin(auth.uid()) then return; end if;
  if exists (select 1 from public.application_page_views where application_id = _id and viewed_at > now() - interval '10 minutes') then return; end if;
  insert into public.application_page_views (application_id, via) values (_id, _via);
end;
$$;
revoke all on function public.note_application_view(uuid, text, text) from public;
grant execute on function public.note_application_view(uuid, text, text) to anon, authenticated;

notify pgrst, 'reload schema';
