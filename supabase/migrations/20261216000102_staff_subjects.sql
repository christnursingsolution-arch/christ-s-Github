-- =====================================================================
-- Update 102: subjects belong to the staff member, not to their login.
--
-- When a staff member is registered (before they have a CNS-IMS login),
-- Management ticks the subjects (class + module) they teach. These are kept
-- in group_modules.staff_id. As soon as the staff member gets a login (or the
-- login changes), group_modules.facilitator_id follows automatically, so the
-- facilitator sees exactly those classes' learners and the learners see them.
-- Allocations made on the Academics page (by login) keep working too.
-- Safe to run more than once.
-- =====================================================================

alter table public.group_modules
  add column if not exists staff_id uuid references public.staff_members (id) on delete set null;
create index if not exists group_modules_staff_idx on public.group_modules (staff_id);

-- Existing allocations: link them to the staff member with that login.
update public.group_modules gm set staff_id = sm.id
from public.staff_members sm
where gm.staff_id is null and gm.facilitator_id is not null and sm.user_id = gm.facilitator_id;

-- Keep staff_id and facilitator_id (the login) in step.
create or replace function public.group_modules_sync_staff()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    if new.staff_id is not null then
      new.facilitator_id := (select user_id from public.staff_members where id = new.staff_id);
    elsif new.facilitator_id is not null then
      new.staff_id := (select id from public.staff_members where user_id = new.facilitator_id limit 1);
    end if;
  else
    if new.staff_id is distinct from old.staff_id then
      new.facilitator_id := case when new.staff_id is null then null
                                 else (select user_id from public.staff_members where id = new.staff_id) end;
    elsif new.facilitator_id is distinct from old.facilitator_id then
      if new.facilitator_id is null then
        -- Keep the staff member only when it was their login that was removed.
        if not exists (select 1 from public.staff_members where id = new.staff_id and user_id is null) then
          new.staff_id := null;
        end if;
      else
        new.staff_id := (select id from public.staff_members where user_id = new.facilitator_id limit 1);
      end if;
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists group_modules_sync_staff on public.group_modules;
create trigger group_modules_sync_staff before insert or update on public.group_modules
  for each row execute function public.group_modules_sync_staff();

-- A staff member gets (or changes) their login: their subjects follow.
create or replace function public.staff_login_moves_subjects()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.group_modules set facilitator_id = new.user_id
  where staff_id = new.id and facilitator_id is distinct from new.user_id;
  return new;
end;
$$;
drop trigger if exists staff_login_moves_subjects on public.staff_members;
create trigger staff_login_moves_subjects after update of user_id on public.staff_members
  for each row execute function public.staff_login_moves_subjects();
