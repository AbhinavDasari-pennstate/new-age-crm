-- R2-M4: the service key's side. The web server records a DigiLocker file, the worker reads the scan queue and gives each
-- file its verdict, and deletes from the store what the queue names. Split as in the purge: app.*_impl is owned by the
-- migration role (the service key has no token the row rules could pass), api.svc_* by app_owner.

-- A DigiLocker file is taken only when it names the person: every name of the profile is in the DigiLocker name (the rule of
-- the turning-18 claim), and the date of birth, when DigiLocker gives one, is the profile's. A mismatch stores nothing.
create function app.svc_digilocker_document_impl(
  p_user_id uuid, p_application_id uuid, p_doc_type text, p_issuer text, p_issuer_ref text, p_holder_name text, p_holder_dob date,
  p_size bigint, p_sha256 text, p_content_type text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_refusal text;
  v_name text;
  v_dob date;
  v_code text;
  v_id uuid;
  v_key text := 'quarantine/' || gen_random_uuid();
begin
  perform set_config('app.job', 'documents', true);
  if (select s.digilocker_documents_ref from app.settings s) is null then
    return jsonb_build_object('status', 'method_unavailable');
  end if;
  if p_doc_type is null or p_doc_type not in ('class_10', 'class_12', 'category_certificate', 'income_certificate')
     or coalesce(btrim(p_issuer), '') = '' or coalesce(btrim(p_issuer_ref), '') = '' or coalesce(btrim(p_holder_name), '') = ''
     or length(p_issuer) > 200 or length(p_issuer_ref) > 200 or length(p_holder_name) > 200 then
    return jsonb_build_object('status', 'bad_input');
  end if;
  v_refusal := app.document_refusal(p_user_id, p_application_id, p_doc_type, p_size, p_sha256, p_content_type);
  if v_refusal is null and app.document_day_full(p_application_id) then
    v_refusal := 'too_many';
  end if;
  if v_refusal is not null then
    return jsonb_build_object('status', v_refusal);
  end if;
  select coalesce(nullif(btrim(p.legal_name), ''), concat_ws(' ', l.first_name, l.last_name)), coalesce(l.dob_verified, l.dob_declared)
    into v_name, v_dob
  from app.applications a
  join app.leads l on l.id = a.lead_id
  left join app.applicants p on p.lead_id = l.id
  where a.id = p_application_id;
  if cardinality(app.name_tokens(v_name)) = 0 or not (app.name_tokens(v_name) <@ app.name_tokens(p_holder_name)) then
    v_code := 'name_mismatch';
  elsif p_holder_dob is not null and v_dob is not null and p_holder_dob <> v_dob then
    v_code := 'dob_mismatch';
  end if;
  if v_code is not null then
    perform app.audit_denied('digilocker_document', v_code, 'documents', null, '{}', jsonb_build_object('user', p_user_id));
    return jsonb_build_object('status', v_code);
  end if;
  update app.documents set deleted_at = now(), updated_at = now()
  where application_id = p_application_id and doc_type = p_doc_type and deleted_at is null and scan_status <> 'clean';
  insert into app.documents (tenant_id, application_id, doc_type, s3_key, sha256, size_bytes, content_type, source, issuer, issuer_ref, created_by)
  values (app.tenant_id(), p_application_id, p_doc_type, v_key, p_sha256, p_size, p_content_type, 'digilocker', btrim(p_issuer), btrim(p_issuer_ref), p_user_id)
  returning id into v_id;
  return jsonb_build_object('status', 'started', 'document_id', v_id, 'key', v_key);
end
$$;

-- What waits for the scanner, oldest first. An upload nobody finished in a day goes first, and its file with it.
-- p_after goes on behind that file, so files that stay pending do not hide the newer ones.
create function app.svc_documents_to_scan_impl(p_limit integer, p_after uuid default null)
returns table (id uuid, key text, sha256 text, size_bytes bigint, content_type text, waiting_seconds integer)
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform set_config('app.job', 'documents', true);
  delete from app.documents d
  where d.tenant_id = app.tenant_id() and d.uploaded_at is null and d.scan_status = 'pending' and d.created_at < now() - interval '24 hours';
  return query
    select d.id, d.s3_key, d.sha256, d.size_bytes, d.content_type, greatest(floor(extract(epoch from now() - d.uploaded_at)), 0)::integer
    from app.documents d
    where d.tenant_id = app.tenant_id() and d.uploaded_at is not null and d.scan_status = 'pending' and d.deleted_at is null
      and (p_after is null or (d.uploaded_at, d.id) > (select a.uploaded_at, a.id from app.documents a where a.id = p_after and a.tenant_id = app.tenant_id()))
    order by d.uploaded_at, d.id
    limit least(greatest(coalesce(p_limit, 10), 0), 100);
end
$$;

-- The verdict on one waiting file. False means the worker must delete the copy it made in documents/: the row is gone, or the
-- college verified the file of that type while this one waited, so the verified one stands and this one is dropped. A second
-- verdict on a file another worker found clean changes nothing and is true, because that copy is the one in use.
create function app.svc_document_result_impl(p_id uuid, p_status text, p_note text, p_sha256 text, p_content_type text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_application uuid;
  v_row app.documents;
begin
  perform set_config('app.job', 'documents', true);
  if p_status is null or p_status not in ('clean', 'infected', 'refused', 'error')
     or (p_note is not null and (p_status = 'clean' or p_note not in ('aadhaar', 'locked', 'wrong_type', 'unreadable', 'changed', 'missing', 'unscannable')))
     or (p_status = 'clean' and (p_sha256 is null or p_sha256 !~ '^[0-9a-f]{64}$' or p_content_type is null or p_content_type not in ('application/pdf', 'image/jpeg'))) then
    raise exception 'not a verdict' using errcode = '22023';
  end if;
  select d.application_id into v_application from app.documents d where d.id = p_id and d.tenant_id = app.tenant_id();
  -- The same lock a new upload takes, application first.
  perform 1 from app.applications a where a.id = v_application for update;
  select * into v_row from app.documents d
  where d.id = p_id and d.tenant_id = app.tenant_id() and d.scan_status = 'pending' and d.uploaded_at is not null and d.deleted_at is null
  for update;
  if not found then
    return exists (select 1 from app.documents d where d.id = p_id and d.tenant_id = app.tenant_id() and d.scan_status = 'clean' and d.deleted_at is null);
  end if;
  if p_status <> 'clean' then
    update app.documents set scan_status = p_status, scan_note = p_note, scanned_at = now(), updated_at = now() where id = p_id;
    return true;
  end if;
  if exists (select 1 from app.documents d where d.application_id = v_row.application_id and d.doc_type = v_row.doc_type and d.id <> p_id
               and d.deleted_at is null and d.verification_status = 'verified') then
    update app.documents set deleted_at = now(), updated_at = now() where id = p_id;
    return false;
  end if;
  update app.documents set deleted_at = now(), updated_at = now()
  where application_id = v_row.application_id and doc_type = v_row.doc_type and id <> p_id and deleted_at is null;
  update app.documents
     set scan_status = 'clean', s3_key = 'documents/' || regexp_replace(s3_key, '^quarantine/', ''), sha256 = p_sha256, content_type = p_content_type,
         scanned_at = now(), updated_at = now()
   where id = p_id;
  return true;
end
$$;

create function app.svc_files_to_delete_impl(p_limit integer)
returns table (id uuid, key text)
language sql
stable
security definer
set search_path = ''
as $$
  select f.id, f.s3_key from app.file_deletions f
  where f.tenant_id = app.tenant_id()
  order by f.created_at, f.s3_key
  limit least(greatest(coalesce(p_limit, 100), 0), 1000)
$$;

create function app.svc_file_deleted_impl(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform set_config('app.job', 'documents', true);
  delete from app.file_deletions f where f.id = p_id and f.tenant_id = app.tenant_id();
  return found;
end
$$;

create function api.svc_digilocker_document(
  p_user_id uuid, p_application_id uuid, p_doc_type text, p_issuer text, p_issuer_ref text, p_holder_name text, p_holder_dob date,
  p_size bigint, p_sha256 text, p_content_type text
)
returns jsonb
language sql
security definer
set search_path = ''
as $$ select app.svc_digilocker_document_impl(p_user_id, p_application_id, p_doc_type, p_issuer, p_issuer_ref, p_holder_name, p_holder_dob, p_size, p_sha256, p_content_type) $$;

create function api.svc_documents_to_scan(p_limit integer default 10, p_after uuid default null)
returns table (id uuid, key text, sha256 text, size_bytes bigint, content_type text, waiting_seconds integer)
language sql
security definer
set search_path = ''
as $$ select * from app.svc_documents_to_scan_impl(p_limit, p_after) $$;

create function api.svc_document_result(p_id uuid, p_status text, p_note text default null, p_sha256 text default null, p_content_type text default null)
returns boolean
language sql
security definer
set search_path = ''
as $$ select app.svc_document_result_impl(p_id, p_status, p_note, p_sha256, p_content_type) $$;

create function api.svc_files_to_delete(p_limit integer default 100)
returns table (id uuid, key text)
language sql
stable
security definer
set search_path = ''
as $$ select * from app.svc_files_to_delete_impl(p_limit) $$;

create function api.svc_file_deleted(p_id uuid)
returns boolean
language sql
security definer
set search_path = ''
as $$ select app.svc_file_deleted_impl(p_id) $$;

revoke all on function
  app.svc_digilocker_document_impl(uuid, uuid, text, text, text, text, date, bigint, text, text), app.svc_documents_to_scan_impl(integer, uuid),
  app.svc_document_result_impl(uuid, text, text, text, text), app.svc_files_to_delete_impl(integer), app.svc_file_deleted_impl(uuid)
  from public;
grant execute on function
  app.svc_digilocker_document_impl(uuid, uuid, text, text, text, text, date, bigint, text, text), app.svc_documents_to_scan_impl(integer, uuid),
  app.svc_document_result_impl(uuid, text, text, text, text), app.svc_files_to_delete_impl(integer), app.svc_file_deleted_impl(uuid)
  to app_owner;
alter function api.svc_digilocker_document(uuid, uuid, text, text, text, text, date, bigint, text, text) owner to app_owner;
alter function api.svc_documents_to_scan(integer, uuid) owner to app_owner;
alter function api.svc_document_result(uuid, text, text, text, text) owner to app_owner;
alter function api.svc_files_to_delete(integer) owner to app_owner;
alter function api.svc_file_deleted(uuid) owner to app_owner;
revoke all on function
  api.svc_digilocker_document(uuid, uuid, text, text, text, text, date, bigint, text, text), api.svc_documents_to_scan(integer, uuid),
  api.svc_document_result(uuid, text, text, text, text), api.svc_files_to_delete(integer), api.svc_file_deleted(uuid)
  from public, anon, authenticated;
grant execute on function
  api.svc_digilocker_document(uuid, uuid, text, text, text, text, date, bigint, text, text), api.svc_documents_to_scan(integer, uuid),
  api.svc_document_result(uuid, text, text, text, text), api.svc_files_to_delete(integer), api.svc_file_deleted(uuid)
  to service_role;
