-- =====================================================================
-- 112 · Leads from online platforms
--   * A public "I want to study" page (/enquire). Each platform gets its
--     own link, e.g. /enquire?src=facebook, so every lead shows where it
--     came from (Facebook, Instagram, TikTok, Google, WhatsApp, posters ...).
--   * The person gives their own details and ticks POPIA consent.
--   * Someone who asks again is not added twice: their lead gets a note and
--     a follow-up for today.
--   * Spam limits like the website enquiry form.
-- =====================================================================

alter table public.leads drop constraint if exists leads_source_check;
alter table public.leads add constraint leads_source_check check (source in (
  'walk_in', 'phone', 'whatsapp', 'facebook', 'instagram', 'tiktok', 'google', 'youtube', 'linkedin', 'website',
  'referral', 'radio', 'poster', 'event', 'other'));
alter table public.leads add column if not exists campaign text;
alter table public.leads add column if not exists consent_at timestamptz;

create or replace function public.submit_lead_enquiry(
  p_name text, p_phone text, p_email text, p_qualification_id uuid, p_message text,
  p_source text, p_campaign text, p_consent boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  n   text := left(trim(coalesce(p_name, '')), 120);
  ph  text := nullif(left(trim(coalesce(p_phone, '')), 30), '');
  em  text := nullif(lower(left(trim(coalesce(p_email, '')), 160)), '');
  msg text := nullif(left(trim(coalesce(p_message, '')), 1000), '');
  src text := lower(coalesce(p_source, ''));
  camp text := nullif(left(trim(coalesce(p_campaign, '')), 80), '');
  q   uuid;
  existing uuid;
  new_id uuid;
  r record;
begin
  if not coalesce(p_consent, false) then raise exception 'Please tick the box so we may contact you.'; end if;
  if length(n) < 2 then raise exception 'Please enter your name.'; end if;
  if ph is null and em is null then raise exception 'Please enter a phone number or email address so we can contact you.'; end if;
  if em is not null and em !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Please check your email address.'; end if;
  if ph is not null and ph !~ '^[0-9+()\s-]{7,30}$' then raise exception 'Please check your phone number.'; end if;
  if src not in ('whatsapp', 'facebook', 'instagram', 'tiktok', 'google', 'youtube', 'linkedin', 'website', 'referral', 'radio', 'poster', 'event') then
    src := 'other';
  end if;
  select id into q from public.qualifications where id = p_qualification_id and is_active;

  if (select count(*) from public.leads where created_by is null and created_at > now() - interval '1 hour') >= 60 then
    raise exception 'We are receiving many enquiries right now – please try again later or phone us.';
  end if;

  -- Already a lead (same phone or email)? Add a note instead of a second lead.
  select l.id into existing from public.leads l
   where (ph is not null and public.phone_key(l.phone) = public.phone_key(ph)) or (em is not null and lower(l.email) = em)
   order by (l.status in ('new', 'contacted', 'interested')) desc, l.created_at desc
   limit 1;
  if existing is not null then
    if (select count(*) from public.lead_activities where lead_id = existing and created_by is null and created_at > now() - interval '1 day') >= 3 then
      raise exception 'We already have your details – we will contact you soon.';
    end if;
    insert into public.lead_activities (lead_id, kind, note)
    values (existing, 'note', 'Asked again online (' || src || coalesce(' · ' || camp, '') || ')' || coalesce(': ' || msg, ''));
    update public.leads
       set next_follow_up = current_date,
           consent_at = coalesce(consent_at, now()),
           status = case when status = 'lost' then 'new' else status end,
           qualification_id = coalesce(qualification_id, q)
     where id = existing;
    return;
  end if;

  insert into public.leads (name, phone, email, qualification_id, source, campaign, notes, next_follow_up, consent_at, created_by)
  values (n, ph, em, q, src, camp, msg, current_date, now(), null)
  returning id into new_id;

  for r in select distinct ur.user_id from public.user_roles ur where ur.role in ('super_admin', 'admin') loop
    perform public.notify_user(r.user_id, 'lead', 'New lead: ' || n,
      'Wants to study' || coalesce(' ' || (select title from public.qualifications where id = q), '') || ' · from ' || src || '. Contact them today.',
      '/leads/' || new_id, new_id);
  end loop;
end;
$$;
revoke execute on function public.submit_lead_enquiry(text, text, text, uuid, text, text, text, boolean) from public;
grant execute on function public.submit_lead_enquiry(text, text, text, uuid, text, text, text, boolean) to anon, authenticated;

notify pgrst, 'reload schema';
