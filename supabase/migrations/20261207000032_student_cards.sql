-- =====================================================================
-- CNS-IMS · Migration 032 · Student cards and gate access
-- Run ONCE in Supabase: SQL Editor -> New query -> paste -> Run
--
--   * Every learner gets a student card with a QR code. The QR holds a
--     secret code (card_token), not the student number, so cards can't
--     be guessed or forged. "Reissue card" makes a new code: the old card
--     stops working.
--   * Scanning the QR with any phone opens the card check page. Anyone
--     sees whether the card is valid; logged-in staff also see the photo,
--     class and fees outstanding.
--   * The Gate page scans cards with a phone or tablet camera, shows
--     ALLOWED / NOT ALLOWED and keeps a record of every entry.
-- =====================================================================

alter table public.students
  add column if not exists card_token       uuid not null default gen_random_uuid(),
  add column if not exists card_issued_at   timestamptz not null default now(),
  add column if not exists card_valid_until date;
create unique index if not exists students_card_token_key on public.students (card_token);

alter table public.institution_settings
  add column if not exists gate_block_overdue boolean not null default false;

-- Who may use the Gate page: administrators and staff (e.g. a security guard
-- with a staff login).
create or replace function public.is_gate_staff(_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_staff_admin(_user_id) or public.has_role(_user_id, 'staff');
$$;
grant execute on function public.is_gate_staff(uuid) to authenticated;

-- Every scan at the gate.
create table if not exists public.gate_entries (
  id          uuid primary key default gen_random_uuid(),
  student_id  uuid references public.students (id) on delete cascade,
  scanned_at  timestamptz not null default now(),
  scanned_by  uuid references auth.users (id) on delete set null,
  scanner_name text,
  allowed     boolean not null,
  reason      text,
  code        text,
  student_label text
);
alter table public.gate_entries add column if not exists student_label text;
create index if not exists gate_entries_time_idx on public.gate_entries (scanned_at desc);
create index if not exists gate_entries_student_idx on public.gate_entries (student_id, scanned_at desc);

alter table public.gate_entries enable row level security;
drop policy if exists "Gate entries: admins and own scans" on public.gate_entries;
create policy "Gate entries: admins and own scans" on public.gate_entries
  for select to authenticated
  using (public.is_staff_admin(auth.uid()) or scanned_by = auth.uid());
revoke insert, update, delete on public.gate_entries from anon, authenticated;
grant select on public.gate_entries to authenticated;

-- Gate staff may see learners' photographs (only the photo, not other files).
drop policy if exists "Student files: gate staff read photos" on storage.objects;
create policy "Student files: gate staff read photos" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'student-files'
    and public.is_gate_staff(auth.uid())
    and exists (select 1 from public.students s where s.photo_path = name)
  );

-- ---------------------------------------------------------------------
-- The fee schedule may also be read by card_details() (for the gate).
-- ---------------------------------------------------------------------
create or replace function public.student_fee_schedule(_student_id uuid)
returns table (
  instalment   integer,
  window_opens date,
  due_date     date,
  amount       numeric,
  penalty      numeric,
  total_due    numeric,
  paid         numeric,
  balance      numeric,
  status       text
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  p           public.student_fee_plans;
  st          public.institution_settings;
  n           integer;
  k           integer;
  m           date;
  cum_before  numeric := 0;
  paid_by_due numeric;
  remaining   numeric;
begin
  if not (coalesce(auth.role(), '') = 'service_role'
          or public.is_staff_admin(auth.uid())
          or current_setting('cns.card_check', true) = 'on'          -- only set inside card_details()
          or exists (select 1 from public.students s where s.id = _student_id and s.user_id = auth.uid())) then
    raise exception 'Not allowed';
  end if;

  select * into p from public.student_fee_plans where student_id = _student_id;
  if p.id is null then return; end if;
  select * into st from public.institution_settings limit 1;

  select coalesce(sum(pay.amount), 0) into remaining
  from public.payments pay where pay.student_id = _student_id and pay.category = 'tuition';

  n := case when p.plan = 'monthly' then p.months else 1 end;

  for k in 1..n loop
    m := (p.first_month + make_interval(months => k - 1))::date;
    instalment   := k;
    window_opens := m + (coalesce(st.payment_window_start_day, 25) - 1);
    due_date     := (m + interval '1 month')::date + (coalesce(st.payment_due_day, 7) - 1);
    amount       := case when p.plan = 'monthly' then p.monthly_amount else p.total_amount end;
    penalty      := 0;

    -- Late penalty (monthly plan only): not enough paid by the due date to
    -- cover this month and everything before it.
    if p.plan = 'monthly' and due_date < current_date then
      select coalesce(sum(pay.amount), 0) into paid_by_due
      from public.payments pay
      where pay.student_id = _student_id and pay.category = 'tuition' and pay.payment_date <= due_date;
      if paid_by_due < cum_before + amount then
        penalty := round(amount * coalesce(st.late_penalty_percent, 33) / 100, 2);
      end if;
    end if;

    total_due  := amount + penalty;
    cum_before := cum_before + total_due;
    paid       := least(total_due, remaining);
    remaining  := remaining - paid;
    balance    := total_due - paid;
    status := case
      when balance <= 0 then 'paid'
      when due_date < current_date then 'overdue'
      when window_opens <= current_date then 'open'
      else 'upcoming' end;
    return next;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------
-- Everything about one card. Fees and the photo only for gate staff.
-- ---------------------------------------------------------------------
create or replace function public.card_details(_token uuid, _student_number text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  s        public.students;
  g        public.learner_groups;
  st       public.institution_settings;
  staff    boolean := auth.uid() is not null and public.is_gate_staff(auth.uid());
  until    date;
  overdue  numeric := 0;
  owing    numeric := 0;
  late     integer := 0;
  ok       boolean;
  why      text;
  out      jsonb;
begin
  if _token is not null then
    select * into s from public.students where card_token = _token;
  elsif staff and coalesce(trim(_student_number), '') <> '' then
    select * into s from public.students where upper(student_number) = upper(trim(_student_number));
  end if;
  select * into st from public.institution_settings limit 1;

  if s.id is null then
    return jsonb_build_object('found', false, 'allowed', false,
      'reason', 'Card not recognised. It may be an old (replaced) card or not one of our cards.',
      'institution', st.institution_name);
  end if;

  select * into g from public.learner_groups where id = s.group_id;
  until := coalesce(s.card_valid_until, g.end_date);

  if staff then
    perform set_config('cns.card_check', 'on', true);
    select coalesce(sum(f.balance) filter (where f.status = 'overdue'), 0),
           coalesce(sum(f.balance), 0),
           count(*) filter (where f.status = 'overdue')
      into overdue, owing, late
    from public.student_fee_schedule(s.id) f;
    perform set_config('cns.card_check', 'off', true);
  end if;

  ok := true;
  if s.status <> 'active' then
    ok := false;
    why := case s.status when 'pending' then 'Registration is not complete yet (status: pending).'
                         when 'completed' then 'This learner has completed the programme.'
                         else 'This learner has withdrawn.' end;
  elsif until is not null and until < current_date then
    ok := false;
    why := 'This card expired on ' || to_char(until, 'DD Mon YYYY') || '.';
  elsif staff and coalesce(st.gate_block_overdue, false) and overdue > 0 then
    ok := false;
    why := 'Fees are overdue. Please send the learner to the office.';
  end if;

  out := jsonb_build_object(
    'found', true,
    'allowed', ok,
    'reason', why,
    'institution', st.institution_name,
    'first_names', s.first_names,
    'surname', s.surname,
    'student_number', s.student_number,
    'status', s.status,
    'programme', (select q.title from public.qualifications q where q.id = s.qualification_id),
    'valid_until', until
  );
  if staff then
    out := out || jsonb_build_object(
      'student_id', s.id,
      'photo_path', s.photo_path,
      'class_name', g.name,
      'overdue', overdue,
      'outstanding', owing,
      'months_overdue', late,
      'is_admin', public.is_staff_admin(auth.uid())
    );
  end if;
  return out;
end;
$$;
revoke all on function public.card_details(uuid, text) from public;
grant execute on function public.card_details(uuid, text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- A scan at the gate: check the card and record the entry.
-- ---------------------------------------------------------------------
create or replace function public.gate_scan(_token uuid default null, _student_number text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  d jsonb;
begin
  if auth.uid() is null or not public.is_gate_staff(auth.uid()) then
    raise exception 'Only staff can use the gate scanner.';
  end if;
  d := public.card_details(_token, _student_number);
  insert into public.gate_entries (student_id, scanned_by, scanner_name, allowed, reason, code, student_label)
  values ((d->>'student_id')::uuid, auth.uid(),
          (select nullif(trim(p.full_name), '') from public.profiles p where p.id = auth.uid()),
          coalesce((d->>'allowed')::boolean, false), d->>'reason',
          left(coalesce(_token::text, _student_number), 60),
          case when (d->>'found')::boolean
               then concat_ws(' ', d->>'first_names', d->>'surname') || ' (' || (d->>'student_number') || ')' end);
  return d;
end;
$$;
revoke all on function public.gate_scan(uuid, text) from public;
grant execute on function public.gate_scan(uuid, text) to authenticated;

notify pgrst, 'reload schema';
