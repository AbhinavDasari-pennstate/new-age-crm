-- R2-M4: Setup for documents. The administrator (setup.manage, second factor) records the DigiLocker document approval and
-- says which files each programme asks for. Every other caller is refused and the refusal is audited.

create function app.may_set_documents()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$ select app.uid() is not null and app.is_staff() and app.mfa_ok() and app.can_wide('setup.manage') $$;

create function app.document_settings_impl()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if app.may_set_documents() is not true then
    raise exception 'setup.manage required' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'digilocker_ref', (select s.digilocker_documents_ref from app.settings s),
    'programmes', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'required', p.required_documents) order by p.name, p.id)
      from app.programmes p where p.tenant_id = app.tenant_id() and p.deleted_at is null), '[]'::jsonb));
end
$$;

-- Blank clears, and the DigiLocker button goes with it.
create function app.set_digilocker_documents_impl(p_ref text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ref text := nullif(btrim(coalesce(p_ref, '')), '');
begin
  if app.may_set_documents() is not true then
    perform app.audit_denied('document_settings', 'not_permitted', 'settings', null);
    return jsonb_build_object('status', 'denied');
  end if;
  if length(coalesce(v_ref, '')) > 200 then
    raise exception 'a reference is longer than 200 characters' using errcode = '22023';
  end if;
  update app.settings set digilocker_documents_ref = v_ref, updated_at = now() where singleton;
  return jsonb_build_object('status', 'saved');
end
$$;

create function app.set_required_documents_impl(p_programme_id uuid, p_required jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if app.may_set_documents() is not true then
    perform app.audit_denied('document_settings', 'not_permitted', 'programmes', null);
    return jsonb_build_object('status', 'denied');
  end if;
  if p_required is null or jsonb_typeof(p_required) <> 'array' then
    raise exception 'the required documents are a list' using errcode = '22023';
  end if;
  if exists (
       select 1 from jsonb_array_elements(p_required) e
       where jsonb_typeof(e) <> 'object' or e - 'type' - 'for' <> '{}'::jsonb
          or not coalesce(e ->> 'type' = any (app.document_types()), false)
          or not coalesce(e ->> 'for' in ('all', 'nri_foreign', 'if_applies'), false))
     or (select count(distinct e ->> 'type') <> count(*) from jsonb_array_elements(p_required) e) then
    raise exception 'each entry is one known document type, once, and who it is asked of' using errcode = '22023';
  end if;
  update app.programmes set required_documents = p_required, updated_at = now()
  where id = p_programme_id and tenant_id = app.tenant_id() and deleted_at is null;
  return jsonb_build_object('status', case when found then 'saved' else 'not_found' end);
end
$$;

create function api.document_settings()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$ select app.document_settings_impl() $$;

create function api.set_digilocker_documents(p_ref text)
returns jsonb
language sql
security definer
set search_path = ''
as $$ select app.set_digilocker_documents_impl(p_ref) $$;

create function api.set_required_documents(p_programme_id uuid, p_required jsonb)
returns jsonb
language sql
security definer
set search_path = ''
as $$ select app.set_required_documents_impl(p_programme_id, p_required) $$;

revoke all on function app.may_set_documents(), app.document_settings_impl(), app.set_digilocker_documents_impl(text),
  app.set_required_documents_impl(uuid, jsonb) from public;
grant execute on function app.may_set_documents(), app.document_settings_impl(), app.set_digilocker_documents_impl(text),
  app.set_required_documents_impl(uuid, jsonb) to app_owner;
alter function api.document_settings() owner to app_owner;
alter function api.set_digilocker_documents(text) owner to app_owner;
alter function api.set_required_documents(uuid, jsonb) owner to app_owner;
revoke all on function api.document_settings(), api.set_digilocker_documents(text), api.set_required_documents(uuid, jsonb) from public, anon;
grant execute on function api.document_settings(), api.set_digilocker_documents(text), api.set_required_documents(uuid, jsonb) to authenticated;
