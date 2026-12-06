-- =====================================================================
-- CNS-IMS · Migration 010 · Printable invoices with a permanent record
--   * create_invoice(): builds an invoice for a learner from their
--     tuition schedule (fees and late fees due so far, less payments)
--     and SAVES it with its own number (INV2026-0001). The saved copy
--     never changes, so a reprint always matches what was given out.
--   * every print is counted; invoices are never deleted, only cancelled
--   * learners can view and print their own invoices in their portal
--
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
-- =====================================================================

alter table public.institution_settings
  add column if not exists physical_address text,
  add column if not exists accreditation_number text;

create table public.invoice_number_counters (
  year        integer primary key,
  last_value  integer not null
);
alter table public.invoice_number_counters enable row level security;

create table public.invoices (
  id                uuid primary key default gen_random_uuid(),
  invoice_number    text not null unique,
  student_id        uuid references public.students (id) on delete set null,
  student_snapshot  jsonb not null,      -- learner details as they were on the invoice
  issue_date        date not null default current_date,
  pay_by_date       date,
  lines             jsonb not null,      -- [{description, amount}]
  total_charges     numeric(10,2) not null,
  total_paid        numeric(10,2) not null,
  amount_due        numeric(10,2) not null,
  notes             text,
  print_count       integer not null default 0,
  last_printed_at   timestamptz,
  cancelled         boolean not null default false,
  cancelled_reason  text,
  created_by        uuid references auth.users (id) on delete set null default auth.uid(),
  created_at        timestamptz not null default now()
);
create index invoices_student_idx on public.invoices (student_id);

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
  insert into public.invoice_number_counters (year, last_value)
  values (_year, 1)
  on conflict (year) do update set last_value = public.invoice_number_counters.last_value + 1
  returning last_value into _next;
  new.invoice_number := 'INV' || _year || '-' || lpad(_next::text, 4, '0');
  return new;
end;
$$;

create trigger invoices_assign_number before insert on public.invoices
  for each row execute function public.assign_invoice_number();

alter table public.invoices enable row level security;

create policy "Invoices: admins read" on public.invoices
  for select to authenticated using (public.is_staff_admin(auth.uid()));
create policy "Invoices: learner reads own" on public.invoices
  for select to authenticated
  using (not cancelled and exists (select 1 from public.students s where s.id = student_id and s.user_id = auth.uid()));
-- Invoices are created only through create_invoice(); admins may only
-- update the print counter and cancel. Nobody can delete them.
create policy "Invoices: admins update" on public.invoices
  for update to authenticated
  using (public.is_staff_admin(auth.uid())) with check (public.is_staff_admin(auth.uid()));

-- Only these columns may be changed after an invoice is issued.
create or replace function public.protect_invoice()
returns trigger
language plpgsql
as $$
begin
  if new.invoice_number <> old.invoice_number or new.student_snapshot <> old.student_snapshot
     or new.lines <> old.lines or new.total_charges <> old.total_charges or new.total_paid <> old.total_paid
     or new.amount_due <> old.amount_due or new.issue_date <> old.issue_date
     or new.pay_by_date is distinct from old.pay_by_date then
    raise exception 'An issued invoice cannot be changed. Cancel it and create a new one.';
  end if;
  if old.cancelled and not new.cancelled then
    raise exception 'A cancelled invoice cannot be restored.';
  end if;
  return new;
end;
$$;

create trigger invoices_protect before update on public.invoices
  for each row execute function public.protect_invoice();

-- ---------------------------------------------------------------------
-- Build and save an invoice for a learner (administrators only).
-- ---------------------------------------------------------------------
create or replace function public.create_invoice(_student_id uuid, _notes text default null)
returns public.invoices
language plpgsql
security definer
set search_path = public
as $$
declare
  s        public.students;
  q        public.qualifications;
  p        public.student_fee_plans;
  r        record;
  _lines   jsonb := '[]'::jsonb;
  _charges numeric := 0;
  _paid    numeric := 0;
  _pay_by  date;
  inv      public.invoices;
begin
  if not public.is_staff_admin(auth.uid()) then
    raise exception 'Only administrators can create invoices';
  end if;

  select * into s from public.students where id = _student_id;
  if s.id is null then raise exception 'Learner not found'; end if;
  select * into p from public.student_fee_plans where student_id = _student_id;
  if p.id is null then raise exception 'This learner has no payment plan yet. Set one up under Tuition fees first.'; end if;
  select * into q from public.qualifications where id = s.qualification_id;

  for r in select * from public.student_fee_schedule(_student_id) order by instalment loop
    -- Include every month whose payment window has opened (and a full-fee plan always).
    if r.window_opens <= current_date or p.plan = 'full' then
      _lines := _lines || jsonb_build_object(
        'description', case when p.plan = 'full'
          then 'Full tuition fee' || coalesce(' – ' || q.title, '')
          else 'Tuition fee – month ' || r.instalment || ' (pay ' || to_char(r.window_opens, 'DD Mon YYYY') || ' – ' || to_char(r.due_date, 'DD Mon YYYY') || ')' end,
        'amount', r.amount);
      _charges := _charges + r.amount;
      if r.penalty > 0 then
        _lines := _lines || jsonb_build_object(
          'description', 'Late payment fee – month ' || r.instalment || ' (not paid in full by ' || to_char(r.due_date, 'DD Mon YYYY') || ')',
          'amount', r.penalty);
        _charges := _charges + r.penalty;
      end if;
      _paid := _paid + r.paid;
      if r.balance > 0 then _pay_by := r.due_date; end if;  -- latest month still owing
    end if;
  end loop;

  if _lines = '[]'::jsonb then
    raise exception 'Nothing to invoice yet: the first payment window has not opened.';
  end if;

  insert into public.invoices (invoice_number, student_id, student_snapshot, pay_by_date, lines, total_charges, total_paid, amount_due, notes)
  values ('', s.id,
    jsonb_build_object(
      'student_number', s.student_number, 'first_names', s.first_names, 'surname', s.surname,
      'id_number', s.id_number, 'phone', s.phone, 'email', s.email,
      'address', concat_ws(', ', nullif(s.address_line1, ''), nullif(s.address_line2, ''), nullif(s.city, ''), nullif(s.province, ''), nullif(s.postal_code, '')),
      'course', q.title, 'plan', p.plan),
    case when _charges - _paid > 0 then greatest(coalesce(_pay_by, current_date), current_date) end,
    _lines, _charges, _paid, greatest(_charges - _paid, 0), nullif(trim(coalesce(_notes, '')), ''))
  returning * into inv;
  return inv;
end;
$$;

revoke all on function public.create_invoice(uuid, text) from public;
grant execute on function public.create_invoice(uuid, text) to authenticated;
