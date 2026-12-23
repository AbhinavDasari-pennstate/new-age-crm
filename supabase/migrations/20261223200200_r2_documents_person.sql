-- R2-M4: what the signed-in person does with their own files, and how anyone who may see a file opens it. The writes go
-- through the row rules of app.documents (these functions run as app_owner), so only the owning account can change a row.

create function app.document_types()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['class_10', 'class_12', 'cuet_scorecard', 'category_certificate', 'income_certificate', 'pwd_certificate',
               'transfer_certificate', 'migration', 'photo', 'signature', 'passport', 'oci_card']
$$;

-- Why an application takes no files, or null when it does. Uploads close once it is withdrawn, turned down, confirmed or handed
-- to the college's ERP, and for a draft once its intake closes, because it can no longer be sent. Before that they need the
-- consent the form needs (app.lock_draft): the notice says that nothing can be changed after it is withdrawn.
create function app.documents_shut(p_application_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when a.id is null or a.status in ('withdrawn', 'rejected', 'admission_confirmed', 'erp_handover_acknowledged')
      or (a.status = 'draft' and app.intake_open(a.intake_id) is not true) then 'closed'
    when not app.consent_in_force(a.lead_id, 'application_processing') then 'consent_needed'
  end
  from (values (p_application_id)) q(id)
  left join app.applications a on a.id = q.id and a.tenant_id = app.tenant_id() and a.deleted_at is null
$$;

create function app.application_frozen(p_application_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from app.applications a join app.leads l on l.id = a.lead_id where a.id = p_application_id and l.frozen_at is not null)
$$;

-- Why no new file may start, or null. It locks the application, so two starts (or a start and a verdict) take turns.
create function app.document_refusal(p_holder uuid, p_application_id uuid, p_type text, p_size bigint, p_sha256 text, p_content_type text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_shut text;
begin
  if p_type is null or not (p_type = any (app.document_types()))
     or p_size is null or p_size not between 1 and 10485760
     or p_sha256 is null or p_sha256 !~ '^[0-9a-f]{64}$'
     or p_content_type is null or p_content_type not in ('application/pdf', 'image/jpeg') then
    return 'bad_input';
  end if;
  if not app.holder_owns_application(p_holder, p_application_id) then
    perform app.audit_denied('document_write', 'not_owner', 'documents', null, '{}', jsonb_build_object('user', p_holder, 'application', p_application_id));
    return 'denied';
  end if;
  perform 1 from app.applications a where a.id = p_application_id for update;
  v_shut := app.documents_shut(p_application_id);
  if v_shut is not null then
    return v_shut;
  end if;
  if exists (select 1 from app.documents d where d.application_id = p_application_id and d.doc_type = p_type and d.deleted_at is null and d.verification_status = 'verified') then
    return 'verified';
  end if;
  return null;
end
$$;

-- Forty new files for one application in a day is the most it takes.
create function app.document_day_full(p_application_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select count(*) >= 40 from app.documents d where d.application_id = p_application_id and d.created_at > now() - interval '24 hours'
$$;

revoke all on function app.document_types(), app.documents_shut(uuid), app.application_frozen(uuid),
  app.document_refusal(uuid, uuid, text, bigint, text, text), app.document_day_full(uuid) from public;
grant execute on function app.document_types(), app.documents_shut(uuid), app.application_frozen(uuid),
  app.document_refusal(uuid, uuid, text, bigint, text, text), app.document_day_full(uuid) to app_owner;

-- ---- what the owner sees --------------------------------------------------------------------------------------------------

-- Scoped by the caller's own id, not by a policy (as app.my_profiles_impl is): only profiles the account owns, never a
-- restricted or frozen one, and never a file's key.
create function app.my_documents_impl()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'digilocker', coalesce((select s.digilocker_documents_ref is not null from app.settings s), false),
    'applications', coalesce((
      select jsonb_agg(jsonb_build_object(
        'application_id', a.id,
        'application_number', a.application_number,
        'child', case when k.relation <> 'self' then l.first_name end,
        'programmes', coalesce((
          select jsonb_agg(jsonb_build_object('en', p.name, 'hi', coalesce(p.name_hi, p.name)) order by u.n)
          from unnest(a.programme_ids) with ordinality u(id, n) join app.programmes p on p.id = u.id), '[]'::jsonb),
        'open', app.documents_shut(a.id) is null,
        'consent_needed', coalesce(app.documents_shut(a.id) = 'consent_needed', false),
        -- One entry per type across the programmes chosen; "all" wins over the conditional ones.
        'required', coalesce((
          select jsonb_agg(jsonb_build_object('type', q.type, 'for', q.whom) order by q.n, q.type)
          from (
            select distinct on (r.item ->> 'type') r.item ->> 'type' as type, r.item ->> 'for' as whom, r.n
            from app.programmes p cross join lateral jsonb_array_elements(p.required_documents) with ordinality r(item, n)
            where p.id = any (a.programme_ids)
            order by r.item ->> 'type', array_position(array['all', 'nri_foreign', 'if_applies'], r.item ->> 'for'), r.n
          ) q), '[]'::jsonb),
        'documents', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', d.id, 'type', d.doc_type, 'source', d.source, 'issuer', d.issuer, 'scan_status', d.scan_status, 'scan_note', d.scan_note,
            'verification_status', d.verification_status, 'rejection_reason', d.rejection_reason, 'uploaded_at', d.uploaded_at, 'scanned_at', d.scanned_at
          ) order by d.doc_type, d.created_at, d.id)
          from app.documents d where d.application_id = a.id and d.deleted_at is null), '[]'::jsonb)
      ) order by a.created_at, a.id)
      from app.account_profile_links k
      join app.leads l on l.id = k.lead_id
      join app.applications a on a.lead_id = l.id
      where k.account_holder_id = app.uid() and k.tenant_id = app.tenant_id() and k.owner
        and app.holder_owns_application(k.account_holder_id, a.id)
    ), '[]'::jsonb)
  )
$$;
revoke all on function app.my_documents_impl() from public;
grant execute on function app.my_documents_impl() to app_owner;

create function api.my_documents()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$ select app.my_documents_impl() $$;

-- ---- upload ----------------------------------------------------------------------------------------------------------------

create function api.start_document(p_application_id uuid, p_doc_type text, p_size bigint, p_sha256 text, p_content_type text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_refusal text := app.document_refusal(app.uid(), p_application_id, p_doc_type, p_size, p_sha256, p_content_type);
  v_id uuid;
  v_key text;
  v_upload text;
begin
  if v_refusal is not null then
    return jsonb_build_object('status', v_refusal);
  end if;
  -- The same file again, not finished: the browser carries on where it stopped.
  select d.id, d.s3_key, d.upload_id into v_id, v_key, v_upload from app.documents d
  where d.application_id = p_application_id and d.doc_type = p_doc_type and d.sha256 = p_sha256 and d.size_bytes = p_size
    and d.source = 'upload' and d.scan_status = 'pending' and d.uploaded_at is null and d.deleted_at is null and d.created_by = app.uid();
  if found then
    return jsonb_build_object('status', 'started', 'document_id', v_id, 'key', v_key, 'upload_id', v_upload, 'resumed', true);
  end if;
  if app.document_day_full(p_application_id) then
    return jsonb_build_object('status', 'too_many');
  end if;
  -- A new file replaces an earlier attempt. The clean one stays until the new file is clean itself.
  update app.documents set deleted_at = now(), updated_at = now()
  where application_id = p_application_id and doc_type = p_doc_type and deleted_at is null and scan_status <> 'clean';
  v_key := 'quarantine/' || gen_random_uuid();
  insert into app.documents (tenant_id, application_id, doc_type, s3_key, sha256, size_bytes, content_type, created_by)
  values (app.tenant_id(), p_application_id, p_doc_type, v_key, p_sha256, p_size, p_content_type, app.uid())
  returning id into v_id;
  return jsonb_build_object('status', 'started', 'document_id', v_id, 'key', v_key, 'upload_id', null, 'resumed', false);
end
$$;

create function api.document_upload_opened(p_document_id uuid, p_upload_id text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_upload_id is null or btrim(p_upload_id) = '' or length(p_upload_id) > 1024 then
    return false;
  end if;
  update app.documents set upload_id = p_upload_id, updated_at = now()
  where id = p_document_id and source = 'upload' and scan_status = 'pending' and uploaded_at is null and deleted_at is null
    and app.documents_shut(application_id) is null;
  return found;
end
$$;

-- Only a file the person uploads: a DigiLocker file's key is never handed out as a place to write.
create function api.my_upload(p_document_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row app.documents;
begin
  select * into v_row from app.documents d where d.id = p_document_id and app.holder_owns_application(app.uid(), d.application_id);
  if not found then
    perform app.audit_denied('document_write', 'not_owner', 'documents', p_document_id::text);
    return null;
  end if;
  if v_row.source <> 'upload' or v_row.deleted_at is not null then
    return null;
  end if;
  return jsonb_build_object('key', v_row.s3_key, 'upload_id', v_row.upload_id, 'size_bytes', v_row.size_bytes, 'finished', v_row.uploaded_at is not null);
end
$$;

-- The bytes are all in the store: the worker takes it from here.
create function api.finish_document(p_document_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_application uuid;
  v_done boolean;
begin
  select d.application_id, d.uploaded_at is not null into v_application, v_done from app.documents d
  where d.id = p_document_id and d.deleted_at is null and app.holder_owns_application(app.uid(), d.application_id);
  if not found then
    perform app.audit_denied('document_write', 'not_owner', 'documents', p_document_id::text);
    return jsonb_build_object('status', 'denied');
  end if;
  if not v_done then
    if app.documents_shut(v_application) is not null then
      return jsonb_build_object('status', 'denied');
    end if;
    update app.documents set uploaded_at = now(), updated_at = now() where id = p_document_id and uploaded_at is null;
    if not found then
      return jsonb_build_object('status', 'denied');
    end if;
  end if;
  return jsonb_build_object('status', 'finished');
end
$$;

-- ---- open ------------------------------------------------------------------------------------------------------------------

-- The row rule decides who sees the file; only a clean one is handed out, and every hand-out is one audit row.
create function api.open_document(p_document_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row app.documents;
begin
  select * into v_row from app.documents d where d.id = p_document_id;
  if not found or app.application_frozen(v_row.application_id) then
    perform app.audit_denied('document_open', 'no_access', 'documents', p_document_id::text);
    return jsonb_build_object('granted', false, 'code', 'no_access');
  end if;
  if v_row.scan_status <> 'clean' or v_row.deleted_at is not null then
    return jsonb_build_object('granted', false, 'code', 'not_ready');
  end if;
  perform app.audit_event('privileged_read', 'documents', v_row.id::text, array['s3_key'], null,
    jsonb_build_object('kind', 'document_file', 'type', v_row.doc_type));
  return jsonb_build_object('granted', true, 'key', v_row.s3_key, 'content_type', v_row.content_type);
end
$$;

alter function api.my_documents() owner to app_owner;
alter function api.start_document(uuid, text, bigint, text, text) owner to app_owner;
alter function api.document_upload_opened(uuid, text) owner to app_owner;
alter function api.my_upload(uuid) owner to app_owner;
alter function api.finish_document(uuid) owner to app_owner;
alter function api.open_document(uuid) owner to app_owner;
revoke all on function api.my_documents(), api.start_document(uuid, text, bigint, text, text), api.document_upload_opened(uuid, text),
  api.my_upload(uuid), api.finish_document(uuid), api.open_document(uuid) from public, anon;
grant execute on function api.my_documents(), api.start_document(uuid, text, bigint, text, text), api.document_upload_opened(uuid, text),
  api.my_upload(uuid), api.finish_document(uuid), api.open_document(uuid) to authenticated;
