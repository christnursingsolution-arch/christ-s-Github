-- =====================================================================
-- Update 101: everything that is sent goes into the History.
--
--  * Every email, SMS and WhatsApp message the system sends (also resends,
--    reminders, replies from the mailbox, payslips and automatic emails) is
--    recorded under the new History category "Emails, SMS & WhatsApp sent",
--    with who sent it (or "Automatic"), to whom, and whether it worked.
--  * Every new invoice and quotation is recorded under "Payments".
-- Prints were already recorded; the pages that were missing are added in the app.
-- Safe to run more than once.
-- =====================================================================

alter table public.activity_log drop constraint if exists activity_log_action_check;
alter table public.activity_log add constraint activity_log_action_check check (action in (
  'print', 'download', 'export',
  'create', 'submit', 'record', 'approve', 'reject', 'cancel', 'register', 'status', 'delete', 'request',
  'send'));

create or replace function public.history_from_email_log()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  _row    jsonb := to_jsonb(new);
  _by     uuid;
  _name   text;
  _email  text;
  _type   text := coalesce(new.email_type, 'email');
  _kind   text;
  _who    text;
begin
  begin
    _by := nullif(_row->>'sent_by', '')::uuid;
  exception when others then _by := null; end;
  if _by is null then _by := auth.uid(); end if;
  if _by is not null then
    select nullif(trim(p.full_name), ''), coalesce(p.email, (select u.email from auth.users u where u.id = _by))
      into _name, _email
    from public.profiles p where p.id = _by;
    if _name is null and _email is null then
      select u.email into _email from auth.users u where u.id = _by;
    end if;
  end if;

  _kind := case when _type like 'sms%' then 'sms' when _type like 'whatsapp%' then 'whatsapp' else 'email' end;

  -- The learner or applicant it is about, by name.
  if new.student_id is not null then
    select concat_ws(' ', s.first_names, s.surname) || coalesce(' (' || s.student_number || ')', '') into _who
    from public.students s where s.id = new.student_id;
  elsif new.application_id is not null then
    select concat_ws(' ', a.first_names, a.surname) || coalesce(' (' || a.reference_number || ')', '') into _who
    from public.applications a where a.id = new.application_id;
  end if;

  insert into public.activity_log (user_id, user_name, user_email, action, category, item_type, item_id, item_label, details)
  values (
    _by,
    coalesce(_name, _email, 'Automatic (system)'),
    _email,
    'send', 'sent', _kind,
    left(coalesce(new.student_id::text, new.application_id::text, new.id::text), 100),
    left(coalesce(nullif(trim(new.subject), ''), _type) || ' → ' || coalesce(new.to_email, '?'), 300),
    left(concat_ws(' · ',
      case when new.success then 'Sent' else 'NOT sent' || coalesce(': ' || nullif(new.error, ''), '') end,
      _who,
      'Type: ' || _type), 500)
  );
  return new;
exception when others then
  -- The History must never stop an email from being recorded.
  return new;
end;
$$;

drop trigger if exists email_log_history on public.email_log;
create trigger email_log_history after insert on public.email_log
  for each row execute function public.history_from_email_log();

-- New invoices and quotations.
create or replace function public.history_from_invoice()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  _sn   jsonb := new.student_snapshot;
  _q    boolean := coalesce(to_jsonb(new)->>'doc_type', 'invoice') = 'quotation';
  _name text := coalesce(nullif(_sn->>'bill_name', ''), concat_ws(' ', _sn->>'first_names', _sn->>'surname'));
begin
  perform public.record_event('payments', 'create', case when _q then 'quotation' else 'invoice' end, new.id::text,
    new.invoice_number || ' – ' || coalesce(nullif(trim(_name), ''), 'Unnamed'),
    case when _q then 'Quotation total ' else 'Invoice, amount due ' end
      || public.rand_text(case when _q then new.total_charges else new.amount_due end));
  return new;
exception when others then
  return new;
end;
$$;

drop trigger if exists invoices_history on public.invoices;
create trigger invoices_history after insert on public.invoices
  for each row execute function public.history_from_invoice();
