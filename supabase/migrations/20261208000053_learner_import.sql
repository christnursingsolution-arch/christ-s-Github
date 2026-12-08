-- =====================================================================
-- CNS-IMS · 053 · Import existing learners and their past payments
--
-- For learners who trained with us before the system was used.
-- * import_learners  (administrators): adds learners from a spreadsheet.
--   Nobody is emailed, sent an SMS or notified when they are added.
--   No portal login is made: that stays a separate, later decision.
-- * import_payments  (Management + security code): adds payments they
--   already made, straight onto their accounts. The learner is not told.
-- After the import the learners are treated like everyone else:
-- monthly payment reminders, birthday wishes, reports, etc.
--
-- Safe to run more than once.
-- =====================================================================

alter table public.students add column if not exists imported_at timestamptz;

-- ---------------------------------------------------------------------
-- Learners
-- Each row (all text, blanks allowed):
--   first_names, surname, id_number, student_number, date_of_birth, gender,
--   email, phone, alternative_phone, address_line1, address_line2, city,
--   province, postal_code, emergency_contact_name,
--   emergency_contact_relationship, emergency_contact_phone,
--   course, group, learning_mode, registration_date, status, notes,
--   fee_plan (full|monthly), total_fee, monthly_fee, months, first_payment_month
-- Returns one result per row: { row, result: added|skipped|error, message,
--   student_id, student_number, name }
-- ---------------------------------------------------------------------
create or replace function public.import_learners(_rows jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r jsonb;
  i integer := 0;
  out jsonb := '[]'::jsonb;
  v_first text; v_sur text; v_id text; v_num text; v_name text;
  v_qual uuid; v_group public.learner_groups; v_mode public.learning_mode;
  v_status public.student_status; v_reg date; v_dob date;
  v_plan text; v_total numeric; v_monthly numeric; v_months integer; v_first_month date;
  v_course text; v_group_name text;
  v_sid uuid; v_snum text; v_warn text;
  t text;
begin
  if not public.is_staff_admin(auth.uid()) then
    raise exception 'Only administrators can import learners';
  end if;
  if jsonb_typeof(_rows) <> 'array' then raise exception 'Nothing to import'; end if;
  if jsonb_array_length(_rows) > 2000 then raise exception 'Import at most 2 000 learners at a time'; end if;

  for r in select * from jsonb_array_elements(_rows) loop
    i := i + 1;
    v_first := nullif(trim(r ->> 'first_names'), '');
    v_sur := nullif(trim(r ->> 'surname'), '');
    v_id := nullif(regexp_replace(coalesce(r ->> 'id_number', ''), '\s', '', 'g'), '');
    v_num := nullif(upper(trim(r ->> 'student_number')), '');
    v_name := concat_ws(' ', v_first, v_sur);
    v_warn := null;
    begin
      if v_first is null or v_sur is null then raise exception 'First names and surname are needed'; end if;

      -- Already in the system? Then leave them as they are.
      select id, student_number into v_sid, v_snum from public.students
      where (v_id is not null and id_number = v_id) or (v_num is not null and student_number = v_num)
         -- no ID or student number: the same name counts as the same learner
         or (v_id is null and v_num is null and lower(trim(first_names)) = lower(v_first) and lower(trim(surname)) = lower(v_sur))
      limit 1;
      if v_sid is not null then
        out := out || jsonb_build_object('row', i, 'result', 'skipped', 'name', v_name, 'student_id', v_sid,
          'student_number', v_snum, 'message', 'Already in the system – not changed');
        v_sid := null;
        continue;
      end if;

      -- Course and group, matched by name (or course code)
      v_course := nullif(trim(r ->> 'course'), '');
      v_group_name := nullif(trim(r ->> 'group'), '');
      v_qual := null; v_group := null;
      if v_group_name is not null then
        select * into v_group from public.learner_groups where lower(name) = lower(v_group_name) limit 1;
        if v_group.id is null then v_warn := concat_ws('; ', v_warn, 'group "' || v_group_name || '" not found'); end if;
      end if;
      if v_course is not null then
        select id into v_qual from public.qualifications
        where lower(title) = lower(v_course) or lower(coalesce(qcto_code, '')) = lower(v_course) limit 1;
        if v_qual is null then v_warn := concat_ws('; ', v_warn, 'course "' || v_course || '" not found'); end if;
      end if;
      v_qual := coalesce(v_qual, v_group.qualification_id);

      t := lower(replace(trim(coalesce(r ->> 'learning_mode', '')), ' ', '_'));
      v_mode := case when t in ('online') then 'online' when t in ('blended') then 'blended'
                     when t in ('face_to_face', 'face-to-face', 'contact', 'class') then 'face_to_face'
                     else coalesce(v_group.learning_mode, 'face_to_face') end;
      t := lower(trim(coalesce(r ->> 'status', '')));
      v_status := case when t in ('', 'active', 'current', 'studying') then 'active'
                       when t in ('pending') then 'pending'
                       when t in ('completed', 'complete', 'finished', 'graduated') then 'completed'
                       when t in ('withdrawn', 'left', 'stopped') then 'withdrawn'
                       else null end;
      if v_status is null then raise exception 'Status "%" is not known (use active, pending, completed or withdrawn)', r ->> 'status'; end if;

      v_reg := coalesce(nullif(trim(r ->> 'registration_date'), '')::date, current_date);
      v_dob := nullif(trim(r ->> 'date_of_birth'), '')::date;

      insert into public.students (
        student_number, first_names, surname, id_number, date_of_birth, gender, email, phone, alternative_phone,
        address_line1, address_line2, city, province, postal_code,
        emergency_contact_name, emergency_contact_relationship, emergency_contact_phone,
        qualification_id, group_id, facilitator_id, learning_mode, registration_date, status, notes, imported_at)
      values (
        coalesce(v_num, ''), v_first, v_sur, v_id, v_dob, nullif(trim(r ->> 'gender'), ''),
        nullif(lower(trim(r ->> 'email')), ''), nullif(trim(r ->> 'phone'), ''), nullif(trim(r ->> 'alternative_phone'), ''),
        nullif(trim(r ->> 'address_line1'), ''), nullif(trim(r ->> 'address_line2'), ''), nullif(trim(r ->> 'city'), ''),
        nullif(trim(r ->> 'province'), ''), nullif(trim(r ->> 'postal_code'), ''),
        nullif(trim(r ->> 'emergency_contact_name'), ''), nullif(trim(r ->> 'emergency_contact_relationship'), ''),
        nullif(trim(r ->> 'emergency_contact_phone'), ''),
        v_qual, v_group.id, v_group.facilitator_id, v_mode, v_reg, v_status,
        nullif(trim(r ->> 'notes'), ''), now())
      returning id, student_number into v_sid, v_snum;

      -- An old student number like CNS2025-0012 moves the counter on, so a new learner never gets the same number.
      if v_snum ~ '^CNS[0-9]{4}-[0-9]+$' then
        insert into public.student_number_counters (year, last_value)
        values (substr(v_snum, 4, 4)::integer, split_part(v_snum, '-', 2)::integer)
        on conflict (year) do update set last_value = greatest(public.student_number_counters.last_value, excluded.last_value);
      end if;

      -- Tuition plan (optional)
      v_plan := lower(trim(coalesce(r ->> 'fee_plan', '')));
      if v_plan <> '' then
        if v_plan in ('full', 'once', 'once-off', 'upfront') then v_plan := 'full';
        elsif v_plan in ('monthly', 'month', 'instalments') then v_plan := 'monthly';
        else raise exception 'Fee plan "%" is not known (use full or monthly)', r ->> 'fee_plan'; end if;
        v_total := coalesce(nullif(trim(r ->> 'total_fee'), '')::numeric, 0);
        v_monthly := coalesce(nullif(trim(r ->> 'monthly_fee'), '')::numeric, 0);
        v_months := nullif(trim(r ->> 'months'), '')::integer;
        v_first_month := date_trunc('month', coalesce(nullif(trim(r ->> 'first_payment_month'), '')::date, v_reg))::date;
        if v_plan = 'full' and v_total <= 0 then raise exception 'A full fee plan needs the total fee'; end if;
        if v_plan = 'monthly' and (v_monthly <= 0 or v_months is null) then
          raise exception 'A monthly fee plan needs the monthly fee and the number of months';
        end if;
        insert into public.student_fee_plans (student_id, plan, total_amount, monthly_amount, months, first_month, notes)
        values (v_sid, v_plan::public.fee_plan, case when v_plan = 'full' then v_total else 0 end,
                case when v_plan = 'monthly' then v_monthly else 0 end,
                case when v_plan = 'monthly' then v_months end, v_first_month, 'Imported from old records');
      end if;

      out := out || jsonb_build_object('row', i, 'result', 'added', 'name', v_name, 'student_id', v_sid,
        'student_number', v_snum, 'message', coalesce('Added, but ' || v_warn, 'Added'));
    exception when others then
      out := out || jsonb_build_object('row', i, 'result', 'error', 'name', v_name, 'message',
        case when sqlstate = '22007' or sqlstate = '22008' then 'A date is not valid (use YYYY-MM-DD)'
             when sqlstate = '22P02' then 'A number or date is not valid'
             when sqlstate = '23505' then 'The ID number or student number is already used'
             else sqlerrm end);
    end;
    v_sid := null;
  end loop;
  return out;
end;
$$;
revoke all on function public.import_learners(jsonb) from public, anon;
grant execute on function public.import_learners(jsonb) to authenticated;

-- ---------------------------------------------------------------------
-- Past payments (Management + security code)
-- Each row: student_number or id_number, payment_date, amount,
--           category (tuition|registration_fee|uniform|graduation|other),
--           method (eft|cash|card|other), reference, notes
-- Returns { status: 'done' | 'wrong_key' | 'locked' | 'no_key_set' | 'key_required',
--           results: [{ row, result: added|skipped|error, name, message }] }
-- A payment that is already on the account (same learner, type, date,
-- amount and reference) is skipped, so importing twice does no harm.
-- ---------------------------------------------------------------------
create or replace function public.import_payments(_rows jsonb, _key text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r jsonb;
  i integer := 0;
  out jsonb := '[]'::jsonb;
  _check text;
  s public.students;
  v_num text; v_id text; v_amount numeric; v_date date; v_cat text; v_method text; v_ref text;
  v_req uuid;
  t text;
begin
  if not public.has_role(auth.uid(), 'super_admin') then
    raise exception 'Only Management can import payments';
  end if;
  if coalesce(_key, '') = '' then return jsonb_build_object('status', 'key_required'); end if;
  _check := public.check_management_key(_key);
  if _check = 'not_set' then return jsonb_build_object('status', 'no_key_set'); end if;
  if _check = 'wrong' then return jsonb_build_object('status', 'wrong_key'); end if;
  if _check = 'locked' then return jsonb_build_object('status', 'locked'); end if;
  if jsonb_typeof(_rows) <> 'array' then raise exception 'Nothing to import'; end if;
  if jsonb_array_length(_rows) > 5000 then raise exception 'Import at most 5 000 payments at a time'; end if;

  for r in select * from jsonb_array_elements(_rows) loop
    i := i + 1;
    s := null;
    v_num := nullif(upper(trim(r ->> 'student_number')), '');
    v_id := nullif(regexp_replace(coalesce(r ->> 'id_number', ''), '\s', '', 'g'), '');
    begin
      select * into s from public.students
      where (v_num is not null and student_number = v_num) or (v_id is not null and id_number = v_id) limit 1;
      if s.id is null then raise exception 'Learner not found – import the learner first'; end if;

      v_amount := nullif(regexp_replace(coalesce(r ->> 'amount', ''), '[^0-9.\-]', '', 'g'), '')::numeric;
      if v_amount is null or v_amount <= 0 then raise exception 'The amount is missing'; end if;
      v_date := nullif(trim(r ->> 'payment_date'), '')::date;
      if v_date is null then raise exception 'The payment date is missing'; end if;
      if v_date > current_date then raise exception 'The payment date is in the future'; end if;

      t := lower(replace(trim(coalesce(r ->> 'category', '')), ' ', '_'));
      v_cat := case when t in ('', 'tuition', 'fees', 'school_fees', 'monthly') then 'tuition'
                    when t in ('registration', 'registration_fee', 'reg') then 'registration_fee'
                    when t in ('uniform', 'uniforms') then 'uniform'
                    when t in ('graduation') then 'graduation'
                    when t in ('other') then 'other' else null end;
      if v_cat is null then raise exception 'Payment type "%" is not known', r ->> 'category'; end if;
      t := lower(trim(coalesce(r ->> 'method', '')));
      v_method := case when t in ('', 'eft', 'bank', 'transfer', 'deposit') then 'eft'
                       when t in ('cash') then 'cash' when t in ('card', 'speedpoint') then 'card'
                       when t in ('payfast') then 'payfast' else 'other' end;
      v_ref := nullif(trim(r ->> 'reference'), '');

      insert into public.payment_requests (student_id, payer_label, category, amount, payment_date, method, reference, notes,
                                           status, approved_with, decided_by, decided_at, decision_note)
      values (s.id, s.first_names || ' ' || s.surname || ' (' || s.student_number || ')', v_cat::public.payment_category,
              v_amount, v_date, v_method::public.payment_method, v_ref,
              concat_ws(' · ', 'Imported from old records', nullif(trim(r ->> 'notes'), '')),
              'approved', 'key', auth.uid(), now(), 'Imported from old records')
      returning id into v_req;
      perform public.record_payment_from_request(v_req);

      out := out || jsonb_build_object('row', i, 'result', 'added', 'name', s.first_names || ' ' || s.surname, 'message', 'Added');
    exception when others then
      out := out || jsonb_build_object('row', i, 'result',
        case when sqlerrm like '%already approved by Management%' then 'skipped' else 'error' end,
        'name', coalesce(s.first_names || ' ' || s.surname, coalesce(v_num, v_id, '')),
        'message', case when sqlerrm like '%already approved by Management%' then 'Already on the account – not added again'
                        when sqlstate in ('22007', '22008') then 'The date is not valid (use YYYY-MM-DD)'
                        when sqlstate = '22P02' then 'The amount or date is not valid'
                        else sqlerrm end);
    end;
  end loop;
  return jsonb_build_object('status', 'done', 'results', out);
end;
$$;
revoke all on function public.import_payments(jsonb, text) from public, anon;
grant execute on function public.import_payments(jsonb, text) to authenticated;
