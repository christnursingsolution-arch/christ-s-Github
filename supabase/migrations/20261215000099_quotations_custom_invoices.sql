-- =====================================================================
-- Update 099: quotations, and invoices for anyone.
--
--  * invoices.doc_type: 'invoice' (INV2026-0001) or 'quotation' (QUO2026-0001).
--  * create_custom_invoice(): administrators write an invoice or a quotation
--    with their own lines, for a learner, for a bursary sponsor (bill the
--    sponsor for a learner) or for anyone else (a person or company that is
--    not a learner). The details are copied into student_snapshot so the
--    document never changes after it is issued.
-- Safe to run more than once.
-- =====================================================================

alter table public.invoices
  add column if not exists doc_type text not null default 'invoice';
alter table public.invoices
  add column if not exists bursary_id uuid references public.bursaries (id) on delete set null;
do $$ begin
  alter table public.invoices add constraint invoices_doc_type_check check (doc_type in ('invoice', 'quotation'));
exception when duplicate_object then null; end $$;

create table if not exists public.quotation_number_counters (
  year        integer primary key,
  last_value  integer not null
);
alter table public.quotation_number_counters enable row level security;

create or replace function public.assign_invoice_number()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  _year integer := extract(year from now())::integer;
  _next integer;
begin
  if coalesce(new.doc_type, 'invoice') = 'quotation' then
    insert into public.quotation_number_counters (year, last_value)
    values (_year, 1)
    on conflict (year) do update set last_value = public.quotation_number_counters.last_value + 1
    returning last_value into _next;
    new.invoice_number := 'QUO' || _year || '-' || lpad(_next::text, 4, '0');
  else
    insert into public.invoice_number_counters (year, last_value)
    values (_year, 1)
    on conflict (year) do update set last_value = public.invoice_number_counters.last_value + 1
    returning last_value into _next;
    new.invoice_number := 'INV' || _year || '-' || lpad(_next::text, 4, '0');
  end if;
  return new;
end;
$$;

-- The document type may not change after it is issued either.
create or replace function public.protect_invoice()
returns trigger
language plpgsql
as $$
begin
  if new.invoice_number <> old.invoice_number or new.student_snapshot <> old.student_snapshot
     or new.lines <> old.lines or new.total_charges <> old.total_charges or new.total_paid <> old.total_paid
     or new.amount_due <> old.amount_due or new.issue_date <> old.issue_date
     or new.pay_by_date is distinct from old.pay_by_date
     or new.doc_type is distinct from old.doc_type
     or new.student_id is distinct from old.student_id
     or new.bursary_id is distinct from old.bursary_id then
    raise exception 'An issued invoice cannot be changed. Cancel it and create a new one.';
  end if;
  if old.cancelled and not new.cancelled then
    raise exception 'A cancelled invoice cannot be restored.';
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------
-- _customer: {"name", "company", "contact", "email", "phone", "address", "vat_number"}
--   With a learner and no name, the learner is billed.
--   With _bursary_id, the sponsor is billed for that bursary's learner.
-- _lines: [{"description": "...", "amount": 123.45}, ...] (1 to 30 lines)
-- _due:   pay-by date (invoice) or valid-until date (quotation)
-- ---------------------------------------------------------------------
create or replace function public.create_custom_invoice(
  _doc_type   text,
  _student_id uuid,
  _bursary_id uuid,
  _customer   jsonb,
  _lines      jsonb,
  _paid       numeric default 0,
  _due        date default null,
  _notes      text default null
)
returns public.invoices
language plpgsql
security definer
set search_path = public
as $$
declare
  s        public.students;
  b        public.bursaries;
  _course  text;
  _plan    text;
  _clean   jsonb := '[]'::jsonb;
  _line    jsonb;
  _desc    text;
  _amt     numeric;
  _charges numeric := 0;
  _paid2   numeric := greatest(coalesce(_paid, 0), 0);
  _cust    jsonb := coalesce(_customer, '{}'::jsonb);
  _name    text;
  _kind    text;
  _snap    jsonb;
  inv      public.invoices;
begin
  if not public.is_staff_admin(auth.uid()) then
    raise exception 'Only administrators can create invoices and quotations';
  end if;
  if _doc_type is null or _doc_type not in ('invoice', 'quotation') then
    raise exception 'Choose invoice or quotation';
  end if;

  if _bursary_id is not null then
    select * into b from public.bursaries where id = _bursary_id;
    if b.id is null then raise exception 'Bursary not found'; end if;
    if _student_id is null then _student_id := b.student_id; end if;
    if _student_id is null and b.application_id is not null then
      select a.student_id into _student_id from public.applications a where a.id = b.application_id;
    end if;
  end if;

  if _student_id is not null then
    select * into s from public.students where id = _student_id;
    if s.id is null then raise exception 'Learner not found'; end if;
    select q.title into _course from public.qualifications q where q.id = s.qualification_id;
    select p.plan::text into _plan from public.student_fee_plans p where p.student_id = s.id;
  end if;

  if jsonb_typeof(coalesce(_lines, 'null'::jsonb)) <> 'array' or jsonb_array_length(_lines) = 0 then
    raise exception 'Add at least one line';
  end if;
  if jsonb_array_length(_lines) > 30 then
    raise exception 'At most 30 lines';
  end if;
  for _line in select * from jsonb_array_elements(_lines) loop
    _desc := left(trim(coalesce(_line->>'description', '')), 300);
    begin
      _amt := round((_line->>'amount')::numeric, 2);
    exception when others then
      raise exception 'Each line needs an amount';
    end;
    if _desc = '' then raise exception 'Each line needs a description'; end if;
    if _amt is null then raise exception 'Each line needs an amount'; end if;
    _clean := _clean || jsonb_build_object('description', _desc, 'amount', _amt);
    _charges := _charges + _amt;
  end loop;
  if _charges < 0 then raise exception 'The total cannot be below R0'; end if;
  if _doc_type = 'quotation' then _paid2 := 0; end if;

  _name := nullif(trim(coalesce(_cust->>'name', '')), '');
  if b.id is not null then
    _kind := 'sponsor';
    _name := coalesce(_name, b.provider);
  elsif _name is null and s.id is not null then
    _kind := 'student';
  else
    _kind := case when s.id is not null then 'student' else 'customer' end;
  end if;
  if _name is null and s.id is null then
    raise exception 'Enter the name of the person or company';
  end if;

  _snap := jsonb_build_object(
    'kind', _kind,
    'bill_name', coalesce(_name, concat_ws(' ', s.first_names, s.surname)),
    'company', nullif(trim(coalesce(_cust->>'company', '')), ''),
    'contact', coalesce(nullif(trim(coalesce(_cust->>'contact', '')), ''), case when _kind = 'sponsor' then b.contact_name end),
    'vat_number', nullif(trim(coalesce(_cust->>'vat_number', '')), ''),
    'email', coalesce(nullif(trim(coalesce(_cust->>'email', '')), ''), case when _kind = 'sponsor' then b.contact_email end, case when _kind = 'student' then s.email end),
    'phone', coalesce(nullif(trim(coalesce(_cust->>'phone', '')), ''), case when _kind = 'sponsor' then b.contact_phone end, case when _kind = 'student' then s.phone end),
    'address', coalesce(nullif(trim(coalesce(_cust->>'address', '')), ''), case when _kind = 'student' then
      concat_ws(', ', nullif(s.address_line1, ''), nullif(s.address_line2, ''), nullif(s.city, ''), nullif(s.province, ''), nullif(s.postal_code, '')) end),
    'sponsor_reference', case when _kind = 'sponsor' then b.reference end,
    -- The learner (when there is one) – used on the document and for the payment reference.
    'student_number', coalesce(s.student_number, ''),
    'first_names', coalesce(s.first_names, coalesce(_name, '')),
    'surname', coalesce(s.surname, ''),
    'id_number', coalesce(s.id_number, ''),
    'course', _course,
    'plan', _plan
  );

  insert into public.invoices (invoice_number, doc_type, student_id, bursary_id, student_snapshot, pay_by_date, lines,
                               total_charges, total_paid, amount_due, notes, created_by)
  values ('', _doc_type, s.id, b.id, _snap, _due, _clean,
          _charges, _paid2, greatest(_charges - _paid2, 0), nullif(trim(coalesce(_notes, '')), ''), auth.uid())
  returning * into inv;
  return inv;
end;
$$;
revoke all on function public.create_custom_invoice(text, uuid, uuid, jsonb, jsonb, numeric, date, text) from public;
grant execute on function public.create_custom_invoice(text, uuid, uuid, jsonb, jsonb, numeric, date, text) to authenticated;
