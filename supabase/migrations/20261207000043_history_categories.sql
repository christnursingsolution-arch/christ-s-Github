-- =====================================================================
-- CNS-IMS: History for Management, by category
--   Every order, registration, payment and approval is now written to
--   the history automatically (not only prints and downloads):
--     * Uniforms           – orders captured, ready, collected, cancelled
--     * Payments           – sent for approval, recorded with the code,
--                            accepted, rejected, withdrawn, deleted
--     * Admissions         – applications received, approved, rejected,
--                            enrolled
--     * Registrations      – learners registered, second courses added
--     * Learner requests   – deregistration / deletion asked and decided
--     * Portal access      – staff / learner registrations approved or
--                            rejected
--     * Prints & downloads – as before
--   It also shows whether the manager was on site (security code typed)
--   or the request was sent to Management.
--   History stays Management only. Nobody can change or delete it.
-- Run after 20261207000042.
-- =====================================================================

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
-- Payments
-- ---------------------------------------------------------------------
create or replace function public.history_payment_requests()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  lbl text := coalesce(new.payer_label, 'Payment') || ' – ' || initcap(replace(new.category::text, '_', ' ')) || ' ' || public.rand_text(new.amount);
begin
  if tg_op = 'INSERT' then
    perform public.record_event('payments',
      case when new.status = 'approved' then 'record' else 'submit' end,
      'payment', new.id::text, lbl, public.how_approved(case when new.status = 'approved' then new.approved_with end));
  elsif new.status is distinct from old.status then
    perform public.record_event('payments',
      case new.status when 'approved' then 'approve' when 'rejected' then 'reject' else 'cancel' end,
      'payment', new.id::text, lbl,
      case new.status when 'approved' then 'Payment accepted' when 'rejected' then 'Rejected: ' || coalesce(new.decision_note, '') else 'Withdrawn' || coalesce(': ' || new.decision_note, '') end);
  end if;
  return null;
end;
$$;
drop trigger if exists payment_requests_history on public.payment_requests;
create trigger payment_requests_history after insert or update of status on public.payment_requests
  for each row execute function public.history_payment_requests();

create or replace function public.history_payment_deletions()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.record_event('payments', 'delete', 'payment', new.payment ->> 'id',
    'Payment deleted – ' || public.rand_text((new.payment ->> 'amount')::numeric), new.reason);
  return null;
end;
$$;
drop trigger if exists payment_deletions_history on public.payment_deletions;
create trigger payment_deletions_history after insert on public.payment_deletions
  for each row execute function public.history_payment_deletions();

-- ---------------------------------------------------------------------
-- Uniforms
-- ---------------------------------------------------------------------
create or replace function public.history_uniform_orders()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  who text;
  lbl text;
begin
  select concat_ws(' ', first_names, surname) || ' (' || student_number || ')' into who from public.students where id = new.student_id;
  lbl := coalesce(who, 'Learner') || ' – ' || new.item_name
         || coalesce(' ' || new.colour, '') || coalesce(', size ' || new.size, '')
         || case when new.quantity > 1 then ' × ' || new.quantity else '' end || ' ' || public.rand_text(new.total);
  if tg_op = 'INSERT' then
    perform public.record_event('uniforms', 'create', 'uniform_order', new.id::text, lbl,
      case when new.status <> 'ordered' then 'Order captured – payment sent to Management for approval'
           when public.has_role(auth.uid(), 'super_admin') then 'Order captured – payment recorded by Management'
           else 'Order captured – manager on site, security code typed' end);
  elsif new.status is distinct from old.status then
    perform public.record_event('uniforms', 'status', 'uniform_order', new.id::text, lbl,
      case new.status
        when 'ordered' then case when old.status = 'awaiting_payment' then 'Payment approved – ordered' else 'Back to ordered' end
        when 'ready' then 'Marked ready to collect'
        when 'collected' then 'Marked collected'
        when 'cancelled' then 'Cancelled: ' || coalesce(new.cancel_reason, '')
        else new.status end);
  end if;
  return null;
end;
$$;
drop trigger if exists uniform_orders_history on public.uniform_orders;
create trigger uniform_orders_history after insert or update of status on public.uniform_orders
  for each row execute function public.history_uniform_orders();

create or replace function public.history_uniform_items()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    perform public.record_event('uniforms', 'create', 'uniform_item', new.id::text, new.name || ' ' || public.rand_text(new.price), 'Uniform added');
  elsif new.price is distinct from old.price or new.active is distinct from old.active or new.size_prices is distinct from old.size_prices then
    perform public.record_event('uniforms', 'status', 'uniform_item', new.id::text, new.name,
      concat_ws(' · ',
        case when new.price is distinct from old.price then 'Price ' || public.rand_text(old.price) || ' → ' || public.rand_text(new.price) end,
        case when new.size_prices is distinct from old.size_prices then 'Size prices changed' end,
        case when new.active is distinct from old.active then case when new.active then 'Made available' else 'Made unavailable' end end));
  end if;
  return null;
end;
$$;
drop trigger if exists uniform_items_history on public.uniform_items;
create trigger uniform_items_history after insert or update on public.uniform_items
  for each row execute function public.history_uniform_items();

-- ---------------------------------------------------------------------
-- Admissions and registrations
-- ---------------------------------------------------------------------
create or replace function public.history_applications()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  lbl text := concat_ws(' ', new.first_names, new.surname) || ' (' || coalesce(new.reference_number, 'application') || ')';
begin
  if tg_op = 'INSERT' then
    perform public.record_event('admissions', 'submit', 'application', new.id::text, lbl, 'Application received');
  elsif new.status is distinct from old.status then
    perform public.record_event('admissions',
      case new.status::text when 'approved' then 'approve' when 'provisionally_accepted' then 'approve'
                            when 'rejected' then 'reject' when 'enrolled' then 'register'
                            when 'withdrawn' then 'cancel' else 'status' end,
      'application', new.id::text, lbl,
      'Status: ' || replace(old.status::text, '_', ' ') || ' → ' || replace(new.status::text, '_', ' '));
  end if;
  return null;
end;
$$;
drop trigger if exists applications_history on public.applications;
create trigger applications_history after insert or update of status on public.applications
  for each row execute function public.history_applications();

create or replace function public.history_students()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.record_event('registrations', 'register', 'learner', new.id::text,
    concat_ws(' ', new.first_names, new.surname) || ' (' || new.student_number || ')',
    case when new.application_id is not null then 'Registered from an online application' else 'Learner file created' end);
  return null;
end;
$$;
drop trigger if exists students_history on public.students;
create trigger students_history after insert on public.students
  for each row execute function public.history_students();

create or replace function public.history_student_courses()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  who text;
  course text;
begin
  select concat_ws(' ', first_names, surname) || ' (' || student_number || ')' into who from public.students where id = new.student_id;
  select title into course from public.qualifications where id = new.qualification_id;
  perform public.record_event('registrations', 'register', 'learner_course', new.id::text,
    coalesce(who, 'Learner') || ' – ' || coalesce(course, 'course'), 'Second course added');
  return null;
end;
$$;
drop trigger if exists student_courses_history on public.student_courses;
create trigger student_courses_history after insert on public.student_courses
  for each row execute function public.history_student_courses();

-- ---------------------------------------------------------------------
-- Deregistration and deletion requests
-- ---------------------------------------------------------------------
create or replace function public.history_student_requests()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  what text := case new.action when 'delete' then 'Delete learner' else 'Deregister' || coalesce(' from ' || new.course_label, '') end;
  lbl text := new.student_label || ' – ' || what;
begin
  if tg_op = 'INSERT' then
    perform public.record_event('learner_requests',
      case when new.status = 'approved' then case new.action when 'delete' then 'delete' else 'record' end else 'request' end,
      'learner_request', new.id::text, lbl,
      public.how_approved(case when new.status = 'approved' then new.approved_with end) || ' · Reason: ' || new.reason);
  elsif new.status is distinct from old.status then
    perform public.record_event('learner_requests',
      case new.status when 'approved' then 'approve' when 'rejected' then 'reject' else 'cancel' end,
      'learner_request', new.id::text, lbl, coalesce(new.decision_note, initcap(new.status)));
  end if;
  return null;
end;
$$;
drop trigger if exists student_requests_history on public.student_requests;
create trigger student_requests_history after insert or update of status on public.student_requests
  for each row execute function public.history_student_requests();

-- ---------------------------------------------------------------------
-- Staff and learner registrations for the portal (access approval)
-- ---------------------------------------------------------------------
create or replace function public.history_profiles_access()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.access_status is distinct from old.access_status and new.access_status in ('approved', 'rejected') then
    perform public.record_event('access', case new.access_status when 'approved' then 'approve' else 'reject' end,
      'portal_access', new.id::text,
      coalesce(nullif(trim(new.full_name), ''), new.email, 'User') || coalesce(' – joining as ' || new.requested_as, ''),
      case when new.access_status = 'rejected' then 'Rejected: ' || coalesce(new.access_note, '') else 'Registration approved' end);
  end if;
  return null;
end;
$$;
drop trigger if exists profiles_access_history on public.profiles;
create trigger profiles_access_history after update of access_status on public.profiles
  for each row execute function public.history_profiles_access();

notify pgrst, 'reload schema';
