-- =====================================================================
-- CNS-IMS · Migration 060 – tell the office when an applicant sends documents
-- When an applicant uploads documents on their application page (missing
-- documents, or the signed documents after approval), administrators and
-- Management get a notification (bell) that opens the application.
-- Several files sent together give one notice ("3 documents received").
-- The documents sent with the online form itself are not counted here –
-- that is already the "New application" notice.
-- Run after 059. Safe to run more than once.
-- =====================================================================

create or replace function public.notify_applicant_upload()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  app record;
  kind text;
  n integer;
  u uuid;
begin
  begin
    if new.bucket_id <> 'application-files'
       or new.name !~* '^[0-9a-f-]{36}/(signed|extra)-' then
      return null;
    end if;
    select a.id, a.first_names, a.surname, a.reference_number, a.status
      into app
      from public.applications a where a.id = split_part(new.name, '/', 1)::uuid;
    if app.id is null then return null; end if;
    kind := case when split_part(new.name, '/', 2) like 'signed-%' then 'signed documents' else 'documents' end;

    -- How many the applicant sent in the last 30 minutes (one notice for a batch).
    select count(*) into n from storage.objects o
     where o.bucket_id = 'application-files'
       and o.name like app.id::text || '/' || case when kind = 'signed documents' then 'signed-%' else 'extra-%' end
       and o.created_at > now() - interval '30 minutes';

    for u in select distinct r.user_id from public.user_roles r where r.role in ('super_admin', 'admin') loop
      delete from public.notifications
       where user_id = u and category = 'application' and ref_id = app.id and read_at is null
         and title like 'Documents received%';
      insert into public.notifications (user_id, category, title, body, link, ref_id)
      values (u, 'application',
              'Documents received: ' || app.first_names || ' ' || app.surname || ' (' || app.reference_number || ')',
              coalesce(n, 1) || ' ' || case when coalesce(n, 1) = 1 then rtrim(kind, 's') else kind end
                || ' uploaded on the application page. Open the application to check them.',
              '/admissions/' || app.id, app.id);
    end loop;

    perform public.record_event('admissions', 'submit', 'application', app.id::text,
      app.first_names || ' ' || app.surname || ' (' || app.reference_number || ')',
      'Applicant uploaded ' || rtrim(kind, 's') || ': ' || split_part(new.name, '/', 2));
  exception when others then
    null; -- a notice must never stop the upload
  end;
  return null;
end;
$$;

drop trigger if exists application_files_notify on storage.objects;
create trigger application_files_notify after insert on storage.objects
  for each row execute function public.notify_applicant_upload();
