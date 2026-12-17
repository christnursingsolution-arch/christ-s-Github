-- =====================================================================
-- CNS-IMS update 104: delete a course safely + online learners go to
-- the online class automatically.
--
--  1. delete_course(course, move_to, as_online)  (Management only)
--     Deletes a course. Nobody is lost: its learners, classes,
--     applications, curriculum, marks, stock and staff links are first
--     moved to the course you choose. With as_online = true the learners,
--     their applications and the classes are marked "Online", so e.g.
--     deleting "Online: 2026 Clinical Nursing Skills" and moving to
--     "Clinical Nursing Skills" keeps everyone together in their online
--     class. Registration fees already owed by applications stay the same.
--
--  2. When a learner or applicant is (or becomes) "Online", the system
--     puts them in the online class of their course (the newest open
--     one that has not ended). A class you pick by hand is kept.
-- Safe to run more than once.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 2. Online learners -> the online class of their course
-- ---------------------------------------------------------------------
create or replace function public.online_class_for(_qual uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select g.id from public.learner_groups g
  where g.qualification_id = _qual and g.learning_mode = 'online' and g.is_active
    and (g.end_date is null or g.end_date >= current_date)
  order by g.start_date desc nulls last, g.created_at desc
  limit 1;
$$;

create or replace function public.place_online_learner()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  g uuid;
begin
  if new.learning_mode is distinct from 'online' or new.qualification_id is null then
    return new;
  end if;
  -- A class chosen by hand in this same change is kept.
  if tg_op = 'UPDATE' and new.group_id is distinct from old.group_id and new.group_id is not null then
    return new;
  end if;
  -- Already in an online class of this course: nothing to do.
  if new.group_id is not null and exists (
       select 1 from public.learner_groups x
       where x.id = new.group_id and x.learning_mode = 'online' and x.qualification_id = new.qualification_id) then
    return new;
  end if;
  g := public.online_class_for(new.qualification_id);
  if g is not null then
    new.group_id := g;
  end if;
  return new;
end;
$$;

drop trigger if exists students_place_online on public.students;
create trigger students_place_online before insert or update of learning_mode, qualification_id on public.students
  for each row execute function public.place_online_learner();

drop trigger if exists applications_place_online on public.applications;
create trigger applications_place_online before insert or update of learning_mode, qualification_id on public.applications
  for each row execute function public.place_online_learner();

-- Second course of a learner (student_courses) too.
drop trigger if exists student_courses_place_online on public.student_courses;
create trigger student_courses_place_online before insert or update of learning_mode, qualification_id on public.student_courses
  for each row execute function public.place_online_learner();

-- ---------------------------------------------------------------------
-- 1. Delete a course (moving everything to another course first)
-- ---------------------------------------------------------------------
create or replace function public.delete_course(_id uuid, _move_to uuid default null, _as_online boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c record;
  t record;
  fk record;
  m record;
  dup uuid;
  n_learners int; n_classes int; n_apps int;
  target_title text;
begin
  if not public.has_role(auth.uid(), 'super_admin') then
    raise exception 'Only Management can delete a course.';
  end if;
  select * into c from public.qualifications where id = _id;
  if c.id is null then
    raise exception 'This course no longer exists.';
  end if;

  select count(*) into n_learners from public.students where qualification_id = _id;
  n_learners := n_learners + (select count(*) from public.student_courses where qualification_id = _id);
  select count(*) into n_classes from public.learner_groups where qualification_id = _id;
  select count(*) into n_apps from public.applications where qualification_id = _id;

  if _move_to is null then
    if n_learners + n_classes + n_apps > 0 then
      raise exception 'MOVE_NEEDED: % learner(s), % class(es) and % application(s) are on this course. Choose the course to move them to.',
        n_learners, n_classes, n_apps;
    end if;
  else
    if _move_to = _id then
      raise exception 'Choose a different course to move them to.';
    end if;
    select * into t from public.qualifications where id = _move_to;
    if t.id is null then
      raise exception 'The course to move them to was not found.';
    end if;
    target_title := t.title;

    -- Keep them online (before moving, so only this course's people change).
    if _as_online then
      update public.learner_groups set learning_mode = 'online' where qualification_id = _id;
      update public.students set learning_mode = 'online' where qualification_id = _id;
      update public.student_courses set learning_mode = 'online' where qualification_id = _id;
      update public.applications set learning_mode = 'online' where qualification_id = _id;
    end if;

    -- Curriculum: a module with the same name in the new course is reused,
    -- everything that pointed at the old module (marks, tasks, allocations…) follows it.
    for m in select * from public.modules where qualification_id = _id loop
      select id into dup from public.modules
      where qualification_id = _move_to and lower(trim(title)) = lower(trim(m.title))
        and module_type = m.module_type
      limit 1;
      if dup is null then
        update public.modules set qualification_id = _move_to where id = m.id;
      else
        for fk in
          select cl.relname as tbl, a.attname as col
          from pg_constraint k
          join pg_class cl on cl.oid = k.conrelid
          join pg_namespace ns on ns.oid = cl.relnamespace and ns.nspname = 'public'
          join pg_attribute a on a.attrelid = k.conrelid and a.attnum = k.conkey[1]
          where k.contype = 'f' and k.confrelid = 'public.modules'::regclass and array_length(k.conkey, 1) = 1
        loop
          begin
            execute format('update public.%I set %I = $1 where %I = $2', fk.tbl, fk.col, fk.col) using dup, m.id;
          exception when unique_violation then
            null; -- already linked to the new module (e.g. the same class allocation)
          end;
        end loop;
      end if;
    end loop;

    -- Remember what applications owe, so moving the course does not change their fee.
    create temporary table if not exists _course_move_fees (id uuid primary key, fee numeric) on commit drop;
    delete from _course_move_fees where true;
    insert into _course_move_fees select id, registration_fee_due from public.applications where qualification_id = _id;

    -- Classes first, so learners keep their own class when they move.
    update public.learner_groups set qualification_id = _move_to where qualification_id = _id;

    -- Everything else that points at the course (learners, classes, applications,
    -- second courses, stock, staff…) moves to the new course.
    for fk in
      select cl.relname as tbl, a.attname as col
      from pg_constraint k
      join pg_class cl on cl.oid = k.conrelid
      join pg_namespace ns on ns.oid = cl.relnamespace and ns.nspname = 'public'
      join pg_attribute a on a.attrelid = k.conrelid and a.attnum = k.conkey[1]
      where k.contype = 'f' and k.confrelid = 'public.qualifications'::regclass and array_length(k.conkey, 1) = 1
        and cl.relname not in ('modules', 'qualification_accreditations', 'website_courses')
    loop
      begin
        execute format('update public.%I set %I = $1 where %I = $2', fk.tbl, fk.col, fk.col) using _move_to, _id;
      exception when unique_violation then
        null; -- e.g. the staff member already teaches the new course
      end;
    end loop;

    update public.applications a set registration_fee_due = f.fee
    from _course_move_fees f where a.id = f.id and a.registration_fee_due is distinct from f.fee;

    -- Uniforms keep a list of courses that may order them.
    begin
      execute 'update public.uniform_items set qualification_ids = array_replace(qualification_ids, $2, $1) where $2 = any(qualification_ids)'
        using _move_to, _id;
    exception when undefined_table or undefined_column then
      null;
    end;
  end if;

  delete from public.qualifications where id = _id;

  perform public.record_event('registrations', 'delete', 'course', _id::text, c.title,
    case when _move_to is null then 'Course deleted (it had no learners).'
         else format('Course deleted. %s learner(s), %s class(es) and %s application(s) moved to "%s"%s.',
                     n_learners, n_classes, n_apps, target_title, case when _as_online then ' as online learners' else '' end) end);

  return jsonb_build_object('learners', n_learners, 'classes', n_classes, 'applications', n_apps);
end;
$$;

revoke all on function public.delete_course(uuid, uuid, boolean) from public, anon;
grant execute on function public.delete_course(uuid, uuid, boolean) to authenticated;

notify pgrst, 'reload schema';
