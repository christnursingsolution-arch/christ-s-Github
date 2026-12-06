-- =====================================================================
-- CNS-IMS · Migration 023 · Public website, controlled from the system
--   * website_settings: the home page text, contact details, socials,
--     and the switch "published" (off = visitors still go to sign-in)
--   * website_courses: courses advertised on the website (optionally
--     linked to a qualification so "Apply" picks it on the form)
--   * website_posts: adverts, news and events, with show-from/until dates
--   * website_enquiries: "Contact us / Enquire" form, read by management
--   * public bucket "website" for pictures
--
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- (Migrations 001-022 must already have been run.)
-- =====================================================================

create table public.website_settings (
  id               boolean primary key default true check (id),
  published        boolean not null default false,
  hero_title       text not null default 'Start your nursing career with us',
  hero_subtitle    text default 'Accredited, practical nursing training at Christ Nursing Solution Academy.',
  hero_image_path  text,
  about_title      text default 'About us',
  about_text       text,
  why_us           text,            -- one reason per line
  phone            text,
  whatsapp         text,
  email            text,
  address          text,
  office_hours     text,
  map_url          text,
  facebook_url     text,
  instagram_url    text,
  tiktok_url       text,
  show_fees        boolean not null default true,
  applications_open boolean not null default true,
  applications_note text,
  updated_at       timestamptz not null default now()
);
create trigger website_settings_updated_at before update on public.website_settings
  for each row execute function public.set_updated_at();
insert into public.website_settings (id) values (true) on conflict do nothing;

create table public.website_courses (
  id                uuid primary key default gen_random_uuid(),
  title             text not null check (length(trim(title)) > 0),
  summary           text,
  description       text,
  duration          text,
  requirements      text,
  fee_text          text,
  start_text        text,
  image_path        text,
  qualification_id  uuid references public.qualifications (id) on delete set null,
  published         boolean not null default true,
  sort_order        integer not null default 0,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create trigger website_courses_updated_at before update on public.website_courses
  for each row execute function public.set_updated_at();

create table public.website_posts (
  id            uuid primary key default gen_random_uuid(),
  kind          text not null default 'advert' check (kind in ('advert', 'news', 'event')),
  title         text not null check (length(trim(title)) > 0),
  summary       text,
  body          text,
  image_path    text,
  button_label  text,
  button_url    text,
  event_date    date,
  pinned        boolean not null default false,
  published     boolean not null default true,
  show_from     date,
  show_until    date,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check (show_until is null or show_from is null or show_until >= show_from)
);
create index website_posts_list_idx on public.website_posts (published, pinned desc, created_at desc);
create trigger website_posts_updated_at before update on public.website_posts
  for each row execute function public.set_updated_at();

create table public.website_enquiries (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  phone       text,
  email       text,
  course      text,
  message     text,
  status      text not null default 'new' check (status in ('new', 'contacted', 'closed')),
  notes       text,
  created_at  timestamptz not null default now()
);
create index website_enquiries_status_idx on public.website_enquiries (status, created_at desc);

-- Visitors send enquiries only through this function (checks + spam limits).
create or replace function public.submit_website_enquiry(p_name text, p_phone text, p_email text, p_course text, p_message text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  n text := left(trim(coalesce(p_name, '')), 120);
  ph text := nullif(left(trim(coalesce(p_phone, '')), 30), '');
  em text := nullif(lower(left(trim(coalesce(p_email, '')), 160)), '');
begin
  if length(n) < 2 then raise exception 'Please enter your name.'; end if;
  if ph is null and em is null then raise exception 'Please enter a phone number or email address so we can contact you.'; end if;
  if em is not null and em !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Please check your email address.'; end if;
  if ph is not null and ph !~ '^[0-9+()\s-]{7,30}$' then raise exception 'Please check your phone number.'; end if;
  if (select count(*) from public.website_enquiries
       where created_at > now() - interval '1 day'
         and ((ph is not null and phone = ph) or (em is not null and email = em))) >= 3 then
    raise exception 'We already have your enquiry – we will contact you soon.';
  end if;
  if (select count(*) from public.website_enquiries where created_at > now() - interval '1 hour') >= 60 then
    raise exception 'We are receiving many enquiries right now – please try again later or phone us.';
  end if;
  insert into public.website_enquiries (name, phone, email, course, message)
  values (n, ph, em, nullif(left(trim(coalesce(p_course, '')), 200), ''), nullif(left(trim(coalesce(p_message, '')), 2000), ''));
end;
$$;
revoke execute on function public.submit_website_enquiry(text, text, text, text, text) from public;
grant execute on function public.submit_website_enquiry(text, text, text, text, text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Access
-- ---------------------------------------------------------------------
alter table public.website_settings enable row level security;
alter table public.website_courses enable row level security;
alter table public.website_posts enable row level security;
alter table public.website_enquiries enable row level security;

create policy "Website settings: everyone reads" on public.website_settings for select to anon, authenticated using (true);
create policy "Website settings: admins update" on public.website_settings for update to authenticated
  using (public.is_staff_admin(auth.uid())) with check (public.is_staff_admin(auth.uid()));

create policy "Website courses: everyone reads published" on public.website_courses for select to anon, authenticated
  using (published or public.is_staff_admin(auth.uid()));
create policy "Website courses: admins manage" on public.website_courses for all to authenticated
  using (public.is_staff_admin(auth.uid())) with check (public.is_staff_admin(auth.uid()));

create policy "Website posts: everyone reads live" on public.website_posts for select to anon, authenticated
  using ((published and (show_from is null or show_from <= current_date) and (show_until is null or show_until >= current_date))
         or public.is_staff_admin(auth.uid()));
create policy "Website posts: admins manage" on public.website_posts for all to authenticated
  using (public.is_staff_admin(auth.uid())) with check (public.is_staff_admin(auth.uid()));

create policy "Website enquiries: admins manage" on public.website_enquiries for all to authenticated
  using (public.is_staff_admin(auth.uid())) with check (public.is_staff_admin(auth.uid()));

grant select on public.website_settings, public.website_courses, public.website_posts to anon, authenticated;
grant update on public.website_settings to authenticated;
grant insert, update, delete on public.website_courses, public.website_posts to authenticated;
grant select, update, delete on public.website_enquiries to authenticated;

-- ---------------------------------------------------------------------
-- Pictures: public bucket "website" (anyone can view, admins upload)
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('website', 'website', true)
on conflict (id) do update set public = true;

create policy "Website files: admins manage" on storage.objects for all to authenticated
  using (bucket_id = 'website' and public.is_staff_admin(auth.uid()))
  with check (bucket_id = 'website' and public.is_staff_admin(auth.uid()));

notify pgrst, 'reload schema';
