-- =====================================================================
-- CNS-IMS · Migration 045
-- 1. More actions need Management: approving / provisionally accepting /
--    enrolling an application, cancelling a paid uniform order and
--    cancelling an invoice. An administrator either asks a manager on site
--    to type the security code (done at once) or sends it to Management
--    (it waits on the Approvals page and the admin carries on working).
-- 2. Notifications: a bell in the system that shows what is waiting for
--    you (requests for Management, decisions for the admin who asked,
--    new registrations and new applications).
-- Safe to run more than once.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 0. Helpers (also in 043 – repeated so this update works on its own)
-- ---------------------------------------------------------------------
alter table public.activity_log drop constraint if exists activity_log_action_check;
alter table public.activity_log add constraint activity_log_action_check check (action in (
  'print', 'download', 'export',
  'create', 'submit', 'record', 'approve', 'reject', 'cancel', 'register', 'status', 'delete', 'request'));
alter table public.activity_log add column if not exists category text not null default 'prints';
create index if not exists activity_log_category_idx on public.activity_log (category, created_at desc);

-- Write one history entry as the logged-in person (or "Online form" when
-- nobody is logged in). Only the triggers below call it.
create or replace function public.record_event(
  _category text, _action text, _item_type text, _item_id text, _label text, _details text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
begin
  insert into public.activity_log (user_id, user_name, user_email, action, category, item_type, item_id, item_label, details)
  select uid,
         case when uid is null then 'Online form' else nullif(trim(p.full_name), '') end,
         case when uid is null then null else coalesce(p.email, (select u.email from auth.users u where u.id = uid)) end,
         _action, _category, left(_item_type, 40), left(_item_id, 100),
         left(coalesce(nullif(trim(_label), ''), 'Unnamed'), 300), left(_details, 500)
  from (select 1) one
  left join public.profiles p on p.id = uid;
exception when others then
  -- History must never stop the real work.
  null;
end;
$$;
revoke all on function public.record_event(text, text, text, text, text, text) from public, anon, authenticated;

create or replace function public.how_approved(_with text)
returns text
language sql
immutable
as $$
  select case _with
    when 'key' then 'Manager on site – security code typed'
    when 'management' then 'Done by Management'
    else 'Sent to Management for approval' end;
$$;

create or replace function public.rand_text(_n numeric)
returns text
language sql
immutable
as $$ select 'R' || to_char(coalesce(_n, 0), 'FM999G999G990D00'); $$;

-- ---------------------------------------------------------------------
-- 1. Notifications
-- ---------------------------------------------------------------------
create table if not exists public.notifications (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  category    text not null default 'general',
  title       text not null,
  body        text,
  link        text,
  ref_id      uuid,           -- the request it is about (so it can be closed when handled)
  created_at  timestamptz not null default now(),
  read_at     timestamptz
);
create index if not exists notifications_user_idx on public.notifications (user_id, created_at desc);
create index if not exists notifications_unread_idx on public.notifications (user_id) where read_at is null;
create index if not exists notifications_ref_idx on public.notifications (ref_id) where ref_id is not null;

alter table public.notifications enable row level security;
drop policy if exists "Notifications: own read" on public.notifications;
create policy "Notifications: own read" on public.notifications
  for select to authenticated using (user_id = auth.uid());
drop policy if exists "Notifications: own update" on public.notifications;
create policy "Notifications: own update" on public.notifications
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "Notifications: own delete" on public.notifications;
create policy "Notifications: own delete" on public.notifications
  for delete to authenticated using (user_id = auth.uid());
-- Added only by the database (functions below).

-- Only the read time may be changed by the person.
create or replace function public.guard_notification_update()
returns trigger
language plpgsql
as $$
begin
  new.user_id := old.user_id; new.title := old.title; new.body := old.body;
  new.link := old.link; new.category := old.category; new.ref_id := old.ref_id; new.created_at := old.created_at;
  return new;
end;
$$;
drop trigger if exists notifications_guard on public.notifications;
create trigger notifications_guard before update on public.notifications
  for each row execute function public.guard_notification_update();

create or replace function public.notify_user(
  _user_id uuid, _category text, _title text, _body text default null, _link text default null, _ref uuid default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if _user_id is null or _user_id is not distinct from auth.uid() then return; end if;
  insert into public.notifications (user_id, category, title, body, link, ref_id)
  values (_user_id, _category, left(_title, 200), left(_body, 500), _link, _ref);
exception when others then
  null; -- a notification must never stop the real work
end;
$$;
revoke all on function public.notify_user(uuid, text, text, text, text, uuid) from public, anon, authenticated;

-- Everyone with one of the roles (except the person doing it).
create or replace function public.notify_roles(
  _roles public.app_role[], _category text, _title text, _body text default null, _link text default null, _ref uuid default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  u uuid;
begin
  for u in select distinct r.user_id from public.user_roles r where r.role = any (_roles) loop
    perform public.notify_user(u, _category, _title, _body, _link, _ref);
  end loop;
exception when others then
  null;
end;
$$;
revoke all on function public.notify_roles(public.app_role[], text, text, text, text, uuid) from public, anon, authenticated;

-- A request was handled: Management's "waiting" notices for it are closed.
create or replace function public.close_notifications(_ref uuid)
returns void
language sql
security definer
set search_path = public
as $$
  update public.notifications set read_at = coalesce(read_at, now()) where ref_id = _ref and read_at is null;
$$;
revoke all on function public.close_notifications(uuid) from public, anon, authenticated;

-- Short words for a decision.
create or replace function public.decision_word(_status text)
returns text
language sql
immutable
as $$ select case _status when 'approved' then 'approved' when 'rejected' then 'rejected' else 'cancelled' end; $$;

-- ---------------------------------------------------------------------
-- 2. General requests for Management
-- ---------------------------------------------------------------------
create table if not exists public.action_requests (
  id              uuid primary key default gen_random_uuid(),
  kind            text not null check (kind in ('application_status', 'application_enrol', 'uniform_cancel', 'invoice_cancel')),
  target_id       uuid not null,
  label           text not null,
  details         text,
  payload         jsonb not null default '{}'::jsonb,
  link            text,
  status          text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  approved_with   text check (approved_with in ('management', 'key')),
  result          jsonb,
  requested_by    uuid references auth.users (id) on delete set null default auth.uid(),
  requested_at    timestamptz not null default now(),
  decided_by      uuid references auth.users (id) on delete set null,
  decided_at      timestamptz,
  decision_note   text
);
create index if not exists action_requests_status_idx on public.action_requests (status, requested_at desc);
create index if not exists action_requests_target_idx on public.action_requests (target_id, status);

alter table public.action_requests enable row level security;
drop policy if exists "Action requests: admins read" on public.action_requests;
create policy "Action requests: admins read" on public.action_requests
  for select to authenticated using (public.is_staff_admin(auth.uid()));
-- Written only through the functions below.

-- Set while an approved request is carried out.
create or replace function public.management_ok()
returns boolean
language sql
stable
as $$
  select coalesce(current_setting('cns.mgmt_ok', true), '') = 'on'
      or coalesce(current_setting('cns.approved_action', true), '') = 'on'
      or auth.uid() is null
      or public.has_role(auth.uid(), 'super_admin');
$$;

-- Applications: approving, provisionally accepting and enrolling need Management.
create or replace function public.guard_application_acceptance()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status is distinct from old.status
     and new.status in ('approved', 'provisionally_accepted', 'enrolled')
     and not public.management_ok() then
    raise exception 'Management approval is needed: ask a manager on site to type the security code, or send it to Management.';
  end if;
  return new;
end;
$$;
-- The name sorts before the other triggers so it sees the person's own change.
drop trigger if exists applications_acceptance_guard on public.applications;
create trigger applications_acceptance_guard before update of status on public.applications
  for each row execute function public.guard_application_acceptance();

-- Uniform orders: cancelling a paid order needs Management.
create or replace function public.guard_uniform_cancel()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'cancelled' and old.status in ('ordered', 'ready', 'collected') and not public.management_ok() then
    raise exception 'This order has been paid. Cancelling it needs Management approval.';
  end if;
  return new;
end;
$$;
drop trigger if exists uniform_orders_cancel_guard on public.uniform_orders;
create trigger uniform_orders_cancel_guard before update of status on public.uniform_orders
  for each row execute function public.guard_uniform_cancel();

-- Invoices: cancelling needs Management.
create or replace function public.guard_invoice_cancel()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.cancelled and not old.cancelled and not public.management_ok() then
    raise exception 'Cancelling an invoice needs Management approval.';
  end if;
  return new;
end;
$$;
drop trigger if exists invoices_cancel_guard on public.invoices;
create trigger invoices_cancel_guard before update of cancelled on public.invoices
  for each row execute function public.guard_invoice_cancel();

-- Carries out an approved request. Returns extra details (e.g. the new learner).
create or replace function public.apply_action_request(_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.action_requests;
  p jsonb;
  _out jsonb := '{}'::jsonb;
  _sid uuid;
begin
  select * into r from public.action_requests where id = _request_id;
  p := r.payload;
  perform set_config('cns.mgmt_ok', 'on', true);

  if r.kind = 'application_status' then
    update public.applications set
      status = (p->>'status')::public.application_status,
      reviewed_by = coalesce(r.requested_by, auth.uid()),
      reviewed_at = now(),
      review_notes = case when p ? 'review_notes' then nullif(p->>'review_notes', '') else review_notes end,
      group_id = case when p ? 'group_id' then nullif(p->>'group_id', '')::uuid else group_id end,
      provisional_reason = case when p ? 'provisional_reason' then nullif(p->>'provisional_reason', '') else provisional_reason end,
      provisional_requirements = case when p ? 'provisional_requirements' then nullif(p->>'provisional_requirements', '') else provisional_requirements end,
      provisional_due = case when p ? 'provisional_due' then nullif(p->>'provisional_due', '')::date else provisional_due end,
      registration_fee_due = case when p ? 'registration_fee_due' and nullif(p->>'registration_fee_due', '') is not null
                                  then (p->>'registration_fee_due')::numeric else registration_fee_due end
    where id = r.target_id;
    if not found then raise exception 'The application no longer exists'; end if;
    _out := jsonb_build_object('application_id', r.target_id);

  elsif r.kind = 'application_enrol' then
    _sid := public.enrol_application(r.target_id, nullif(p->>'group_id', '')::uuid);
    _out := jsonb_build_object('application_id', r.target_id, 'student_id', _sid);

  elsif r.kind = 'uniform_cancel' then
    perform set_config('cns.approved_action', 'on', true);
    update public.uniform_orders set status = 'cancelled', cancel_reason = coalesce(nullif(p->>'reason', ''), 'Cancelled')
    where id = r.target_id and status <> 'cancelled';
    if not found then raise exception 'That uniform order is already cancelled or no longer exists'; end if;
    perform set_config('cns.approved_action', '', true);
    _out := jsonb_build_object('order_id', r.target_id);

  elsif r.kind = 'invoice_cancel' then
    update public.invoices set cancelled = true, cancelled_reason = coalesce(nullif(p->>'reason', ''), 'Cancelled')
    where id = r.target_id and not cancelled;
    if not found then raise exception 'That invoice is already cancelled or no longer exists'; end if;
    _out := jsonb_build_object('invoice_id', r.target_id);
  end if;

  perform set_config('cns.mgmt_ok', '', true);
  update public.action_requests set result = _out where id = r.id;
  return _out;
end;
$$;
revoke execute on function public.apply_action_request(uuid) from public, anon, authenticated;

-- An administrator (or Management) asks for one of the actions above.
-- With the security code it is done at once; without it (admins only) it
-- waits for Management.
-- Returns { status: 'done' | 'pending' | 'wrong_key' | 'locked' | 'no_key_set' | 'key_required', request_id, result }.
create or replace function public.request_action(_kind text, _target_id uuid, _payload jsonb default '{}'::jsonb, _key text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  p jsonb := coalesce(_payload, '{}'::jsonb);
  a public.applications;
  o public.uniform_orders;
  i public.invoices;
  _label text;
  _details text;
  _link text;
  _check text;
  _with text;
  _id uuid;
  _out jsonb;
  _who text;
begin
  if not public.is_staff_admin(auth.uid()) then
    raise exception 'Only administrators can do this';
  end if;

  if _kind in ('application_status', 'application_enrol') then
    select * into a from public.applications where id = _target_id;
    if not found then raise exception 'Application not found'; end if;
    _who := concat_ws(' ', a.first_names, a.surname) || ' (' || a.reference_number || ')';
    _link := '/admissions/' || a.id;
    if _kind = 'application_status' then
      if coalesce(p->>'status', '') not in ('approved', 'provisionally_accepted') then
        raise exception 'Unknown decision';
      end if;
      if a.status in ('enrolled', 'withdrawn') then raise exception 'This application is already closed'; end if;
      if p->>'status' = 'provisionally_accepted' and coalesce(trim(p->>'provisional_requirements'), '') = '' then
        raise exception 'List what is still needed';
      end if;
      _label := case p->>'status' when 'approved' then 'Approve application' else 'Provisionally accept application' end || ' – ' || _who;
      _details := case when p->>'status' = 'provisionally_accepted'
                       then 'Still needed: ' || replace(trim(p->>'provisional_requirements'), E'\n', '; ')
                            || coalesce(' · Registration fee ' || public.rand_text(nullif(p->>'registration_fee_due', '')::numeric), '')
                       else coalesce('Notes: ' || nullif(trim(p->>'review_notes'), ''), null) end;
    else
      if a.status = 'enrolled' then raise exception 'This applicant has already been enrolled'; end if;
      if a.status <> 'approved' then raise exception 'Approve the application before enrolling'; end if;
      _label := 'Enrol ' || _who;
      _details := coalesce('Class: ' || (select g.name from public.learner_groups g where g.id = nullif(p->>'group_id', '')::uuid), null);
    end if;

  elsif _kind = 'uniform_cancel' then
    select * into o from public.uniform_orders where id = _target_id;
    if not found then raise exception 'Uniform order not found'; end if;
    if o.status = 'cancelled' then raise exception 'This order is already cancelled'; end if;
    if o.status = 'awaiting_payment' then raise exception 'This order is still waiting for payment approval – cancel the payment request instead'; end if;
    if coalesce(trim(p->>'reason'), '') = '' then raise exception 'Give a reason for cancelling.'; end if;
    if o.status in ('ready', 'collected') and coalesce(_key, '') <> '' and not public.has_role(auth.uid(), 'super_admin') then
      raise exception 'Only Management can cancel an order that is ready or collected. Send it to Management.';
    end if;
    _label := 'Cancel uniform order – ' || o.item_name || coalesce(' size ' || o.size, '') || ' (' || public.rand_text(o.total) || ') – '
              || coalesce((select concat_ws(' ', s.first_names, s.surname) || ' (' || s.student_number || ')' from public.students s where s.id = o.student_id), 'learner');
    _details := 'Reason: ' || trim(p->>'reason');
    _link := '/students/' || o.student_id;

  elsif _kind = 'invoice_cancel' then
    select * into i from public.invoices where id = _target_id;
    if not found then raise exception 'Invoice not found'; end if;
    if i.cancelled then raise exception 'This invoice is already cancelled'; end if;
    if coalesce(trim(p->>'reason'), '') = '' then raise exception 'Give a reason for cancelling.'; end if;
    _label := 'Cancel invoice ' || i.invoice_number || ' (' || public.rand_text(i.amount_due) || ' due) – '
              || coalesce((select concat_ws(' ', s.first_names, s.surname) || ' (' || s.student_number || ')' from public.students s where s.id = i.student_id), 'learner');
    _details := 'Reason: ' || trim(p->>'reason');
    _link := '/invoices/' || i.id;
  else
    raise exception 'Unknown request';
  end if;

  if exists (select 1 from public.action_requests where target_id = _target_id and kind = _kind and status = 'pending') then
    raise exception 'This is already waiting for Management approval';
  end if;

  if coalesce(_key, '') <> '' then
    _check := public.check_management_key(_key);
    if _check = 'not_set' then return jsonb_build_object('status', 'no_key_set'); end if;
    if _check = 'locked' then return jsonb_build_object('status', 'locked'); end if;
    if _check = 'wrong' then return jsonb_build_object('status', 'wrong_key'); end if;
    _with := case when public.has_role(auth.uid(), 'super_admin') then 'management' else 'key' end;
  elsif public.has_role(auth.uid(), 'super_admin') then
    return jsonb_build_object('status', 'key_required');
  end if;

  insert into public.action_requests (kind, target_id, label, details, payload, link, status, approved_with, decided_by, decided_at)
  values (_kind, _target_id, _label, _details, p, _link,
          case when _with is null then 'pending' else 'approved' end, _with,
          case when _with is null then null else auth.uid() end,
          case when _with is null then null else now() end)
  returning id into _id;

  if _with is null then
    return jsonb_build_object('status', 'pending', 'request_id', _id);
  end if;
  _out := public.apply_action_request(_id);
  return jsonb_build_object('status', 'done', 'request_id', _id, 'result', _out);
end;
$$;
revoke execute on function public.request_action(text, uuid, jsonb, text) from public, anon;
grant execute on function public.request_action(text, uuid, jsonb, text) to authenticated;

-- Management approves or rejects; the admin who asked may cancel.
-- Returns { status: 'done' | 'wrong_key' | 'locked' | 'no_key_set' | 'key_required', result }.
create or replace function public.decide_action_request(_request_id uuid, _decision text, _note text default null, _key text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.action_requests;
  _check text;
  _out jsonb;
begin
  select * into r from public.action_requests where id = _request_id for update;
  if not found then raise exception 'Request not found'; end if;
  if r.status <> 'pending' then raise exception 'This request has already been handled'; end if;

  if _decision = 'cancel' then
    if r.requested_by is distinct from auth.uid() and not public.has_role(auth.uid(), 'super_admin') then
      raise exception 'Only the person who asked can cancel this request';
    end if;
    update public.action_requests set status = 'cancelled', decided_by = auth.uid(), decided_at = now(),
      decision_note = _note where id = r.id;
    return jsonb_build_object('status', 'done');
  end if;

  if not public.has_role(auth.uid(), 'super_admin') then
    raise exception 'Only Management can approve or reject this request';
  end if;
  if _decision not in ('approve', 'reject') then raise exception 'Unknown decision'; end if;
  if coalesce(_key, '') = '' then return jsonb_build_object('status', 'key_required'); end if;
  _check := public.check_management_key(_key);
  if _check = 'not_set' then return jsonb_build_object('status', 'no_key_set'); end if;
  if _check = 'locked' then return jsonb_build_object('status', 'locked'); end if;
  if _check = 'wrong' then return jsonb_build_object('status', 'wrong_key'); end if;

  update public.action_requests set
    status = case when _decision = 'approve' then 'approved' else 'rejected' end,
    approved_with = case when _decision = 'approve' then 'management' end,
    decided_by = auth.uid(), decided_at = now(), decision_note = nullif(trim(coalesce(_note, '')), '')
  where id = r.id;

  if _decision = 'approve' then
    _out := public.apply_action_request(r.id);
  end if;
  return jsonb_build_object('status', 'done', 'result', _out);
end;
$$;
revoke execute on function public.decide_action_request(uuid, text, text, text) from public, anon;
grant execute on function public.decide_action_request(uuid, text, text, text) to authenticated;

-- History for these requests.
create or replace function public.history_action_requests()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  cat text := case when new.kind like 'application%' then 'admissions' when new.kind = 'uniform_cancel' then 'uniforms' else 'payments' end;
begin
  if tg_op = 'INSERT' then
    perform public.record_event(cat, case when new.status = 'approved' then 'approve' else 'request' end,
      'approval_request', new.id::text, new.label,
      public.how_approved(case when new.status = 'approved' then new.approved_with end) || coalesce(' · ' || new.details, ''));
  elsif new.status is distinct from old.status then
    perform public.record_event(cat,
      case new.status when 'approved' then 'approve' when 'rejected' then 'reject' else 'cancel' end,
      'approval_request', new.id::text, new.label, coalesce(new.decision_note, initcap(new.status)));
  end if;
  return null;
end;
$$;
drop trigger if exists action_requests_history on public.action_requests;
create trigger action_requests_history after insert or update of status on public.action_requests
  for each row execute function public.history_action_requests();

-- ---------------------------------------------------------------------
-- 3. Who gets notified
-- ---------------------------------------------------------------------

-- Requests waiting for Management, and the answer back to the admin who asked.
create or replace function public.notify_action_requests()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  begin
    if tg_op = 'INSERT' then
      if new.status = 'pending' then
        perform public.notify_roles(array['super_admin']::public.app_role[], 'approval', 'Waiting for your approval: ' || new.label,
          coalesce(new.details, 'Sent by ' || coalesce((select full_name from public.profiles where id = new.requested_by), 'an administrator')),
          '/approvals', new.id);
      end if;
    elsif new.status is distinct from old.status and old.status = 'pending' then
      perform public.close_notifications(new.id);
      if new.status <> 'cancelled' or new.decided_by is distinct from new.requested_by then
        perform public.notify_user(new.requested_by, 'decision',
          'Management ' || public.decision_word(new.status) || ': ' || new.label,
          new.decision_note, coalesce(new.link, '/'), null);
      end if;
    end if;
  exception when others then
    null; -- a notification must never stop the real work
  end;
  return null;
end;
$$;
drop trigger if exists action_requests_notify on public.action_requests;
create trigger action_requests_notify after insert or update of status on public.action_requests
  for each row execute function public.notify_action_requests();

create or replace function public.notify_payment_requests()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  what text;
  lnk text;
begin
  begin
    what := case when new.category = 'uniform' then 'Uniform payment' else 'Payment' end
                 || ' ' || public.rand_text(new.amount) || ' – ' || new.payer_label;
    lnk := case when new.student_id is not null then '/students/' || new.student_id
                     when new.application_id is not null then '/admissions/' || new.application_id else '/' end;
    if tg_op = 'INSERT' then
      if new.status = 'pending' then
        perform public.notify_roles(array['super_admin']::public.app_role[], 'approval', 'Waiting for your approval: ' || what,
          'Sent by ' || coalesce((select full_name from public.profiles where id = new.requested_by), 'an administrator')
            || case when new.pop_path is null then '' else ' · proof of payment attached' end,
          '/approvals', new.id);
      end if;
    elsif new.status is distinct from old.status and old.status = 'pending' then
      perform public.close_notifications(new.id);
      if new.status <> 'cancelled' or new.decided_by is distinct from new.requested_by then
        perform public.notify_user(new.requested_by, 'decision', 'Management ' || public.decision_word(new.status) || ': ' || what,
          new.decision_note, lnk, null);
      end if;
    end if;
  exception when others then
    null; -- a notification must never stop the real work
  end;
  return null;
end;
$$;
drop trigger if exists payment_requests_notify on public.payment_requests;
create trigger payment_requests_notify after insert or update of status on public.payment_requests
  for each row execute function public.notify_payment_requests();

create or replace function public.notify_student_requests()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  what text;
begin
  begin
    what := case new.action when 'delete' then 'Delete learner file' else 'Deregister' || coalesce(' from ' || new.course_label, '') end
                 || ' – ' || new.student_label;
    if tg_op = 'INSERT' then
      if new.status = 'pending' then
        perform public.notify_roles(array['super_admin']::public.app_role[], 'approval', 'Waiting for your approval: ' || what,
          'Reason: ' || new.reason, '/approvals', new.id);
      end if;
    elsif new.status is distinct from old.status and old.status = 'pending' then
      perform public.close_notifications(new.id);
      if new.status <> 'cancelled' or new.decided_by is distinct from new.requested_by then
        perform public.notify_user(new.requested_by, 'decision', 'Management ' || public.decision_word(new.status) || ': ' || what,
          new.decision_note, case when new.student_id is null or (new.status = 'approved' and new.action = 'delete') then '/students' else '/students/' || new.student_id end, null);
      end if;
    end if;
  exception when others then
    null; -- a notification must never stop the real work
  end;
  return null;
end;
$$;
drop trigger if exists student_requests_notify on public.student_requests;
create trigger student_requests_notify after insert or update of status on public.student_requests
  for each row execute function public.notify_student_requests();

-- New portal registrations wait for Management (Settings → Users & roles).
create or replace function public.notify_access_requests()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  begin
    if new.access_status = 'pending' and (tg_op = 'INSERT' or old.access_status is distinct from 'pending') then
      perform public.notify_roles(array['super_admin']::public.app_role[], 'registration',
        'New registration waiting: ' || coalesce(nullif(trim(new.full_name), ''), new.email, 'someone'),
        coalesce('Joining as ' || new.requested_as, null), '/settings', new.id);
    elsif tg_op = 'UPDATE' and old.access_status = 'pending' and new.access_status <> 'pending' then
      perform public.close_notifications(new.id);
    end if;
  exception when others then
    null; -- a notification must never stop the real work
  end;
  return null;
end;
$$;
drop trigger if exists profiles_access_notify on public.profiles;
create trigger profiles_access_notify after insert or update of access_status on public.profiles
  for each row execute function public.notify_access_requests();

-- New online applications: for the administrators.
create or replace function public.notify_new_application()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  begin
    perform public.notify_roles(array['admin', 'super_admin']::public.app_role[], 'application',
      'New application: ' || concat_ws(' ', new.first_names, new.surname),
      coalesce(new.reference_number, '') || coalesce(' · ' || (select q.title from public.qualifications q where q.id = new.qualification_id), ''),
      '/admissions/' || new.id, null);
  exception when others then
    null; -- a notification must never stop the real work
  end;
  return null;
end;
$$;
drop trigger if exists applications_notify_new on public.applications;
create trigger applications_notify_new after insert on public.applications
  for each row execute function public.notify_new_application();

-- Remove old read notices after 90 days (called when the bell opens).
create or replace function public.tidy_my_notifications()
returns void
language sql
security definer
set search_path = public
as $$
  delete from public.notifications where user_id = auth.uid() and read_at is not null and read_at < now() - interval '90 days';
$$;
revoke execute on function public.tidy_my_notifications() from public, anon;
grant execute on function public.tidy_my_notifications() to authenticated;

-- Live updates for the bell.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'notifications') then
    execute 'alter publication supabase_realtime add table public.notifications';
  end if;
end $$;

notify pgrst, 'reload schema';
