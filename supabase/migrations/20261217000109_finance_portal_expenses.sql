-- =====================================================================
-- CNS-IMS update 109: Finance Portal – expenses
--   * expenses: every amount the academy pays out (rent for the training
--     building, electricity & water, stationery, transport, accreditation
--     fees, ...), with the receipt / invoice as a picture or PDF.
--   * recurring_expenses: bills that come every month (e.g. rent). The
--     Finance Portal shows which of them are still to pay this month and
--     records the payment with one press.
--   Management only (the Finance Portal is for Management).
-- Safe to run more than once.
-- =====================================================================

create table if not exists public.recurring_expenses (
  id            uuid primary key default gen_random_uuid(),
  name          text not null check (length(trim(name)) between 1 and 200),
  category      text not null default 'other',
  supplier      text,
  amount        numeric(12, 2) not null check (amount > 0),
  day_of_month  integer not null default 1 check (day_of_month between 1 and 28),
  starts_on     date not null default date_trunc('month', current_date)::date,
  ends_on       date,
  active        boolean not null default true,
  notes         text,
  created_by    uuid references auth.users (id) on delete set null default auth.uid(),
  created_at    timestamptz not null default now()
);

create table if not exists public.expenses (
  id            uuid primary key default gen_random_uuid(),
  expense_date  date not null default current_date,
  category      text not null default 'other',
  supplier      text,
  description   text not null check (length(trim(description)) between 1 and 500),
  amount        numeric(12, 2) not null check (amount > 0),
  vat_amount    numeric(12, 2) not null default 0 check (vat_amount >= 0),
  method        text not null default 'eft' check (method in ('eft', 'cash', 'card', 'debit_order', 'other')),
  reference     text,
  receipt_path  text,
  recurring_id  uuid references public.recurring_expenses (id) on delete set null,
  for_month     date,          -- the month a recurring bill is for (e.g. rent for March)
  created_by    uuid references auth.users (id) on delete set null default auth.uid(),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists expenses_date_idx on public.expenses (expense_date desc);
create unique index if not exists expenses_recurring_month_idx on public.expenses (recurring_id, for_month) where recurring_id is not null;

drop trigger if exists expenses_updated_at on public.expenses;
create trigger expenses_updated_at before update on public.expenses
  for each row execute function public.set_updated_at();

alter table public.expenses enable row level security;
alter table public.recurring_expenses enable row level security;

drop policy if exists "Expenses: management" on public.expenses;
create policy "Expenses: management" on public.expenses for all to authenticated
  using (public.has_role(auth.uid(), 'super_admin')) with check (public.has_role(auth.uid(), 'super_admin'));
drop policy if exists "Recurring expenses: management" on public.recurring_expenses;
create policy "Recurring expenses: management" on public.recurring_expenses for all to authenticated
  using (public.has_role(auth.uid(), 'super_admin')) with check (public.has_role(auth.uid(), 'super_admin'));
grant select, insert, update, delete on public.expenses, public.recurring_expenses to authenticated;

-- History: every expense added, changed or deleted.
create or replace function public.expenses_history()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    perform public.record_event('payments', 'record', 'expense', new.id::text,
      new.description, format('Expense R %s on %s', to_char(new.amount, 'FM999G999G990D00'), to_char(new.expense_date, 'DD Mon YYYY')));
  elsif tg_op = 'DELETE' then
    perform public.record_event('payments', 'delete', 'expense', old.id::text,
      old.description, format('Expense of R %s deleted', to_char(old.amount, 'FM999G999G990D00')));
    return old;
  end if;
  return new;
end; $$;
drop trigger if exists expenses_history on public.expenses;
create trigger expenses_history after insert or delete on public.expenses
  for each row execute function public.expenses_history();

-- Receipts and supplier invoices (private).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('expense-receipts', 'expense-receipts', false, 10485760,
        array['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic'])
on conflict (id) do nothing;

drop policy if exists "Expense receipts: management" on storage.objects;
create policy "Expense receipts: management" on storage.objects for all to authenticated
  using (bucket_id = 'expense-receipts' and public.has_role(auth.uid(), 'super_admin'))
  with check (bucket_id = 'expense-receipts' and public.has_role(auth.uid(), 'super_admin'));

notify pgrst, 'reload schema';
