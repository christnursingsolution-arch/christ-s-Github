-- =====================================================================
-- CNS-IMS · Migration 070 · Was the email delivered / opened?
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- Brevo tells the email function what happened to each email (delivered,
-- opened, link clicked, bounced, blocked, marked as spam). The result is kept
-- on the email's row in email_log and shown on the application and the
-- learner file. Needs the Brevo webhook (see the README).
-- Safe to run more than once.
-- =====================================================================

alter table public.email_log
  add column if not exists message_id      text,
  add column if not exists delivery_status text,
  add column if not exists delivery_note   text,
  add column if not exists delivered_at    timestamptz,
  add column if not exists opened_at       timestamptz,
  add column if not exists open_count      integer not null default 0,
  add column if not exists clicked_at      timestamptz,
  add column if not exists bounced_at      timestamptz;
create index if not exists email_log_message_id_idx on public.email_log (message_id);
create index if not exists email_log_to_email_idx on public.email_log (lower(trim(to_email)), created_at desc);

-- One event from Brevo. Only the email function (service role) may call it.
create or replace function public.record_email_event(
  _message_id text, _email text, _subject text, _event text, _at timestamptz default now(), _reason text default null)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  _id uuid;
  _ev text := lower(coalesce(_event, ''));
  _rank_new int;
  _status text;
begin
  if nullif(trim(coalesce(_message_id, '')), '') is not null then
    select id into _id from public.email_log where message_id = trim(_message_id) order by created_at desc limit 1;
  end if;
  if _id is null and nullif(trim(coalesce(_email, '')), '') is not null then
    -- The first event for an email: find it by address and subject, then remember its message id.
    select l.id into _id from public.email_log l
    where lower(trim(l.to_email)) = lower(trim(_email))
      and l.success and l.message_id is null
      and l.email_type not like 'sms:%' and l.email_type not like 'whatsapp:%'
      and l.created_at between coalesce(_at, now()) - interval '3 days' and coalesce(_at, now()) + interval '10 minutes'
      and (_subject is null or regexp_replace(trim(l.subject), '\s+', ' ', 'g') = regexp_replace(trim(_subject), '\s+', ' ', 'g'))
    order by l.created_at desc limit 1;
    if _id is not null and nullif(trim(coalesce(_message_id, '')), '') is not null then
      update public.email_log set message_id = trim(_message_id) where id = _id;
    end if;
  end if;
  if _id is null then return 0; end if;

  _status := case
    when _ev in ('hard_bounce', 'invalid_email') then 'bounced'
    when _ev in ('blocked', 'error') then 'blocked'
    when _ev in ('spam', 'complaint') then 'spam'
    when _ev in ('click', 'clicked') then 'clicked'
    when _ev in ('opened', 'unique_opened', 'proxy_open', 'unique_proxy_open') then 'opened'
    when _ev = 'delivered' then 'delivered'
    when _ev in ('soft_bounce', 'deferred') then 'delayed'
    when _ev in ('request', 'sent') then 'sent'
    else null end;
  if _status is null then return 0; end if;
  -- A later, "bigger" event wins: sent < delayed < delivered < opened < clicked; problems always show.
  _rank_new := case _status when 'sent' then 1 when 'delayed' then 2 when 'delivered' then 3 when 'opened' then 4 when 'clicked' then 5 else 9 end;

  update public.email_log l set
    delivery_status = case
      when _rank_new >= coalesce(case l.delivery_status when 'sent' then 1 when 'delayed' then 2 when 'delivered' then 3
                                   when 'opened' then 4 when 'clicked' then 5 when null then 0 else 9 end, 0)
        or l.delivery_status is null then _status
      else l.delivery_status end,
    delivery_note = case when _status in ('bounced', 'blocked', 'spam', 'delayed') then left(coalesce(nullif(trim(_reason), ''), _ev), 300) else l.delivery_note end,
    delivered_at = case when _status in ('delivered', 'opened', 'clicked') then coalesce(l.delivered_at, _at) else l.delivered_at end,
    opened_at = case when _status in ('opened', 'clicked') then coalesce(l.opened_at, _at) else l.opened_at end,
    open_count = case when _ev in ('opened', 'proxy_open') then l.open_count + 1 else l.open_count end,
    clicked_at = case when _status = 'clicked' then coalesce(l.clicked_at, _at) else l.clicked_at end,
    bounced_at = case when _status in ('bounced', 'blocked') then coalesce(l.bounced_at, _at) else l.bounced_at end
  where l.id = _id;
  return 1;
end;
$$;
revoke all on function public.record_email_event(text, text, text, text, timestamptz, text) from public, anon, authenticated;
