-- =====================================================================
-- Update 100: course duration, due date and the no-refund rule on
-- invoices and quotations.
--
--  * Every new invoice / quotation stores the course's duration (from
--    Settings → Courses "Duration", or the class's start and end dates).
--  * Quotations: pay_by_date is the payment due date; the "valid until"
--    date is kept in student_snapshot.valid_until.
-- Run update 099 first. Safe to run more than once.
-- =====================================================================

-- Fill in the course and its duration when the learner is known and they were not typed.
create or replace function public.invoice_fill_course()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  _title text;
  _dur   text;
  _start date;
  _end   date;
begin
  if new.student_id is null then return new; end if;
  select q.title, nullif(trim(q.duration_text), ''), g.start_date, g.end_date
    into _title, _dur, _start, _end
  from public.students s
  left join public.qualifications q on q.id = s.qualification_id
  left join public.learner_groups g on g.id = s.group_id
  where s.id = new.student_id;
  if coalesce(new.student_snapshot->>'course', '') = '' and _title is not null then
    new.student_snapshot := new.student_snapshot || jsonb_build_object('course', _title);
  end if;
  if coalesce(new.student_snapshot->>'duration', '') = '' and _dur is not null then
    new.student_snapshot := new.student_snapshot || jsonb_build_object('duration', _dur);
  end if;
  if _start is not null and coalesce(new.student_snapshot->>'start_date', '') = '' then
    new.student_snapshot := new.student_snapshot || jsonb_build_object('start_date', _start, 'end_date', _end);
  end if;
  return new;
end;
$$;
drop trigger if exists invoices_fill_course on public.invoices;
create trigger invoices_fill_course before insert on public.invoices
  for each row execute function public.invoice_fill_course();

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
  _dur     text;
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
    select q.title, q.duration_text into _course, _dur from public.qualifications q where q.id = s.qualification_id;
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
    'course', coalesce(nullif(trim(coalesce(_cust->>'course', '')), ''), _course),
    'duration', coalesce(nullif(trim(coalesce(_cust->>'duration', '')), ''), _dur),
    'valid_until', case when _doc_type = 'quotation' then nullif(trim(coalesce(_cust->>'valid_until', '')), '') end,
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
