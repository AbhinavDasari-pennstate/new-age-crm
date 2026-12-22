-- R2-M2: the application forms an administrator builds (blueprint 7.33). One draft and any number of published versions per
-- programme; a published row never changes. The list of fields a form may hold is fixed (app.form_fields): the college adds
-- only its own questions. app.form_problem says what is wrong with a definition and also stands as a CHECK on the table.

-- The one list of fixed fields: its key, its type, where it is stored (table, column and, for a guardian or an academic
-- record, which row), whether the web tier encrypts it, the options of a choice, and whether a form may require it.
create function app.form_fields()
returns table (key text, type text, target text, col text, relation text, sealed boolean, options text[], may_require boolean)
language sql
immutable
set search_path = ''
as $$
  select * from (values
    ('legal_name', 'text', 'applicants', 'legal_name', null::text, false, null::text[], true),
    ('gender', 'choice', 'applicants', 'gender', null, false, array['female', 'male', 'other', 'prefer_not'], true),
    ('nationality', 'text', 'applicants', 'nationality', null, false, null, true),
    ('domicile_state', 'state', 'applicants', 'domicile_state', null, false, null, true),
    ('quota', 'choice', 'applications', 'quota', null, false, array['general', 'nri', 'foreign', 'management'], true),
    ('category', 'choice', 'applicant_sensitive', 'category', null, false, array['gen', 'ews', 'obc_ncl', 'sc', 'st'], true),
    ('category_certificate_no', 'text', 'applicant_sensitive', 'category_certificate_no_enc', null, true, null, true),
    ('accessibility_support', 'yesno', 'applicant_sensitive', 'needs_support', null, false, array['yes', 'no'], true),
    ('pwd_type', 'text', 'applicant_sensitive', 'pwd_type_enc', null, true, null, true),
    ('pwd_percentage', 'percent', 'applicant_sensitive', 'pwd_percentage_enc', null, true, null, true),
    ('minority_status', 'text', 'applicant_sensitive', 'minority_status', null, false, null, true),
    ('religion', 'text', 'applicant_sensitive', 'religion', null, false, null, true),
    ('family_income', 'amount', 'applicant_sensitive', 'family_income_enc', null, true, null, true),
    ('passport_no', 'text', 'applicant_sensitive', 'passport_no_enc', null, true, null, true),
    ('apaar_id', 'apaar', 'applicant_sensitive', 'apaar_id_enc', null, true, null, false)
  ) as f(key, type, target, col, relation, sealed, options, may_require)
  union all
  select p.rel || '_' || f.suffix, f.type, 'guardians', f.col, p.rel, f.sealed, null, true
  from (values ('father'), ('mother'), ('guardian')) p(rel)
  cross join (values ('name', 'text', 'name', false), ('occupation', 'text', 'occupation', false), ('phone', 'phone', 'phone_enc', true),
                     ('email', 'email', 'email_enc', true), ('income', 'amount', 'annual_income_enc', true)) f(suffix, type, col, sealed)
  union all
  select p.prefix || '_' || f.suffix, f.type, 'academic_records', f.col, p.kind, false, null, true
  from (values ('class10', 'class_10'), ('class12', 'class_12')) p(prefix, kind)
  cross join (values ('board', 'text', 'board'), ('school', 'text', 'school'), ('year', 'year', 'exam_year'),
                     ('percentage', 'percent', 'percentage'), ('subjects', 'subjects', 'subjects')) f(suffix, type, col)
  union all
  select * from (values
    ('degree_name', 'text', 'academic_records', 'qualification', 'degree', false, null::text[], true),
    ('degree_university', 'text', 'academic_records', 'board', 'degree', false, null, true),
    ('degree_college', 'text', 'academic_records', 'school', 'degree', false, null, true),
    ('degree_year', 'year', 'academic_records', 'exam_year', 'degree', false, null, true),
    ('degree_percentage', 'percent', 'academic_records', 'percentage', 'degree', false, null, true),
    ('test_name', 'text', 'academic_records', 'test_name', 'test', false, null, true),
    ('test_year', 'year', 'academic_records', 'exam_year', 'test', false, null, true),
    ('test_roll_number', 'text', 'academic_records', 'roll_number_enc', 'test', true, null, true),
    ('test_score', 'number', 'academic_records', 'test_score', 'test', false, null, true)
  ) as f(key, type, target, col, relation, sealed, options, may_require)
$$;

-- What is wrong with a {en, hi} text of a definition, or null.
create function app.form_text_problem(p_text jsonb, p_max integer)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_text is null then 'missing_label'
    when jsonb_typeof(p_text) <> 'object' or p_text - array['en', 'hi'] <> '{}'::jsonb then 'bad_shape'
    when jsonb_typeof(p_text -> 'en') is distinct from 'string' or jsonb_typeof(p_text -> 'hi') is distinct from 'string'
      or btrim(p_text ->> 'en') = '' or btrim(p_text ->> 'hi') = '' then 'missing_label'
    when length(p_text ->> 'en') > p_max or length(p_text ->> 'hi') > p_max then 'too_long'
  end
$$;

-- Does a text name Aadhaar? आधार alone is an everyday word, so in Hindi it counts only before a number or card word.
create function app.names_aadhaar(p_text text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(lower(p_text) ~ '(aadhaar|aadhar|adhaar|adhar|uidai)' or p_text ~ 'आधार[[:space:][:punct:]]*(नंबर|नम्बर|संख्या|कार्ड|नं)', false)
$$;

-- What is wrong with a form definition, as a short code, or null. p_for_publish adds the rules of a published form. A draft
-- is held to the shape, the names, the limits and the words; it may still be empty.
create function app.form_problem(p_definition jsonb, p_for_publish boolean)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_section jsonb;
  v_field jsonb;
  v_option jsonb;
  v_show jsonb;
  v_key text;
  v_type text;
  v_problem text;
  v_fixed record;
  v_own boolean;
  v_ids text[] := '{}';
  v_keys text[] := '{}';
  v_values text[];
  v_choices jsonb := '{}';
  v_total integer := 0;
  -- The words of the college's own question that ask for what has a protected field of its own. वर्ग only at the start of a
  -- word: it also sits inside the word for a late parent.
  v_protected constant text := '(\y(castes?|categor(y|ies)|disabilit(y|ies)|incomes?|religions?)\y|जाति|श्रेणी|(^|[^\u0900-\u097F])वर्ग|दिव्यांग|विकलांग|आमदनी|धर्म)';
begin
  if p_definition is null or jsonb_typeof(p_definition) <> 'object' or p_definition - 'sections' <> '{}'::jsonb
     or jsonb_typeof(p_definition -> 'sections') is distinct from 'array' then
    return 'bad_shape';
  end if;
  if jsonb_array_length(p_definition -> 'sections') > 20 then
    return 'too_many';
  end if;
  if p_for_publish and jsonb_array_length(p_definition -> 'sections') = 0 then
    return 'empty_section';
  end if;
  for v_section in select * from jsonb_array_elements(p_definition -> 'sections') loop
    if jsonb_typeof(v_section) <> 'object' or v_section - array['id', 'title', 'fields'] <> '{}'::jsonb
       or jsonb_typeof(v_section -> 'id') is distinct from 'string' or not (v_section ->> 'id') ~ '^[A-Za-z0-9_]{1,40}$'
       or v_section ->> 'id' = any (v_ids) or jsonb_typeof(v_section -> 'fields') is distinct from 'array' then
      return 'bad_shape';
    end if;
    v_ids := v_ids || (v_section ->> 'id');
    v_problem := app.form_text_problem(v_section -> 'title', 200);
    if v_problem is not null then
      return v_problem;
    end if;
    if app.names_aadhaar((v_section -> 'title') ->> 'en') or app.names_aadhaar((v_section -> 'title') ->> 'hi') then
      return 'asks_aadhaar';
    end if;
    if jsonb_array_length(v_section -> 'fields') > 40 then
      return 'too_many';
    end if;
    if p_for_publish and jsonb_array_length(v_section -> 'fields') = 0 then
      return 'empty_section';
    end if;
    for v_field in select * from jsonb_array_elements(v_section -> 'fields') loop
      if jsonb_typeof(v_field) <> 'object' or jsonb_typeof(v_field -> 'key') is distinct from 'string'
         or jsonb_typeof(v_field -> 'required') is distinct from 'boolean' then
        return 'bad_shape';
      end if;
      v_key := v_field ->> 'key';
      v_values := null;
      select * into v_fixed from app.form_fields() f where f.key = v_key;
      v_own := not found;
      if not v_own then
        if v_field - array['key', 'required', 'label', 'help', 'show_if'] <> '{}'::jsonb then
          return 'bad_shape';
        end if;
        v_type := v_fixed.type;
        v_values := v_fixed.options;
      elsif v_key ~ '^q_[A-Za-z0-9]{8}$' then
        v_type := v_field ->> 'type';
        if v_field - array['key', 'required', 'label', 'help', 'show_if', 'type', 'options'] <> '{}'::jsonb
           or v_type is null or v_type not in ('text', 'long_text', 'number', 'date', 'choice', 'yesno') then
          return 'bad_shape';
        end if;
        if v_type = 'choice' then
          if jsonb_typeof(v_field -> 'options') is distinct from 'array' or jsonb_array_length(v_field -> 'options') = 0 then
            return 'bad_options';
          end if;
          if jsonb_array_length(v_field -> 'options') > 30 then
            return 'too_many';
          end if;
          v_values := '{}';
          for v_option in select * from jsonb_array_elements(v_field -> 'options') loop
            if jsonb_typeof(v_option) <> 'object' or jsonb_typeof(v_option -> 'value') is distinct from 'string'
               or btrim(v_option ->> 'value') = '' or length(v_option ->> 'value') > 200 or v_option ->> 'value' = any (v_values) then
              return 'bad_options';
            end if;
            v_problem := app.form_text_problem(v_option - 'value', 200);
            if v_problem is not null then
              return case v_problem when 'bad_shape' then 'bad_options' else v_problem end;
            end if;
            if app.names_aadhaar(v_option ->> 'value') or app.names_aadhaar(v_option ->> 'en') or app.names_aadhaar(v_option ->> 'hi') then
              return 'asks_aadhaar';
            end if;
            v_values := v_values || (v_option ->> 'value');
          end loop;
        elsif v_field ? 'options' then
          return 'bad_options';
        elsif v_type = 'yesno' then
          v_values := array['yes', 'no'];
        end if;
      else
        return 'unknown_field';
      end if;
      if v_key = any (v_keys) then
        return 'duplicate_field';
      end if;
      if v_key = 'apaar_id' and (v_field -> 'required') = 'true'::jsonb then
        return 'apaar_required';
      end if;
      v_problem := app.form_text_problem(v_field -> 'label', 200);
      if v_problem is null and v_field ? 'help' then
        v_problem := app.form_text_problem(v_field -> 'help', 500);
      end if;
      if v_problem is not null then
        return v_problem;
      end if;
      if app.names_aadhaar((v_field -> 'label') ->> 'en') or app.names_aadhaar((v_field -> 'label') ->> 'hi')
         or app.names_aadhaar((v_field -> 'help') ->> 'en') or app.names_aadhaar((v_field -> 'help') ->> 'hi') then
        return 'asks_aadhaar';
      end if;
      if v_own and (lower((v_field -> 'label') ->> 'en') ~ v_protected or lower((v_field -> 'label') ->> 'hi') ~ v_protected) then
        return 'use_own_field';
      end if;
      if v_field ? 'show_if' then
        v_show := v_field -> 'show_if';
        if jsonb_typeof(v_show) is distinct from 'object' or v_show - array['field', 'value'] <> '{}'::jsonb
           or jsonb_typeof(v_show -> 'field') is distinct from 'string' or jsonb_typeof(v_show -> 'value') is distinct from 'string'
           or not coalesce(v_choices -> (v_show ->> 'field') ? (v_show ->> 'value'), false) then
          return 'bad_condition';
        end if;
      end if;
      -- Only a choice or a yes or no has options, so only those can be pointed at, and only once they have passed.
      v_keys := v_keys || v_key;
      if v_values is not null then
        v_choices := v_choices || jsonb_build_object(v_key, to_jsonb(v_values));
      end if;
      v_total := v_total + 1;
      if v_total > 150 then
        return 'too_many';
      end if;
    end loop;
  end loop;
  return null;
end
$$;

revoke all on function app.form_fields(), app.form_text_problem(jsonb, integer), app.names_aadhaar(text), app.form_problem(jsonb, boolean) from public;
grant execute on function app.form_fields(), app.form_text_problem(jsonb, integer), app.names_aadhaar(text), app.form_problem(jsonb, boolean) to app_owner;

create table app.application_forms (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references app.tenants (id),
  programme_id uuid not null references app.programmes (id),
  -- Null while a draft.
  version integer check (version > 0),
  status text not null default 'draft' check (status in ('draft', 'published')),
  revision integer not null default 1 check (revision > 0),
  definition jsonb not null,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  unique (programme_id, version),
  check ((status = 'draft') = (version is null) and (status = 'draft') = (published_at is null)),
  check (app.form_problem(definition, status = 'published') is null)
);
create unique index application_forms_one_draft on app.application_forms (programme_id) where status = 'draft';

alter table app.application_forms owner to app_owner;
alter table app.application_forms enable row level security;
alter table app.application_forms force row level security;
revoke all on table app.application_forms from public, anon, authenticated, service_role;
create trigger audit_write after insert or update or delete on app.application_forms for each row execute function app.audit_write('id');
create trigger audit_truncate after truncate on app.application_forms for each statement execute function app.audit_truncate();
alter table app.application_forms enable always trigger audit_write;
alter table app.application_forms enable always trigger audit_truncate;

create policy application_forms_select on app.application_forms for select using (tenant_id = (select app.tenant_id()));
create policy application_forms_insert on app.application_forms for insert
  with check (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('setup.manage'));
create policy application_forms_update on app.application_forms for update
  using (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('setup.manage'))
  with check (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('setup.manage'));

-- A published version is what applications were sent with: nobody changes or removes it.
create function app.application_forms_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  raise exception 'a published application form never changes' using errcode = '23001';
end
$$;
revoke all on function app.application_forms_guard() from public;
create trigger application_forms_guard before update or delete on app.application_forms
  for each row when (old.status = 'published') execute function app.application_forms_guard();
alter table app.application_forms enable always trigger application_forms_guard;

-- ---- the staff functions ----------------------------------------------------------------------------------------------------

-- The refusal code for a caller who may not set up forms, or null: setup.manage with a second factor. Each function below
-- writes the refusal to the audit log itself, as every other api function does.
create function app.form_setup_refusal()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case when app.mfa_ok() is not true then 'mfa_required' when app.can_wide('setup.manage') is not true then 'not_permitted' end
$$;
revoke all on function app.form_setup_refusal() from public;
grant execute on function app.form_setup_refusal() to app_owner;

create function api.list_application_forms()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.form_setup_refusal();
begin
  if v_code is not null then
    perform app.audit_denied('application_form', v_code, 'application_forms');
    return jsonb_build_object('granted', false, 'code', v_code);
  end if;
  return jsonb_build_object('granted', true, 'code', 'ok', 'programmes', coalesce((
    select jsonb_agg(jsonb_build_object(
      'programme_id', p.id, 'name', jsonb_build_object('en', p.name, 'hi', coalesce(p.name_hi, p.name)), 'level', p.level, 'listed', p.listed,
      'draft', (select jsonb_build_object('revision', f.revision, 'updated_at', f.updated_at) from app.application_forms f where f.programme_id = p.id and f.status = 'draft'),
      'published', (select jsonb_build_object('version', f.version, 'published_at', f.published_at) from app.application_forms f
                     where f.programme_id = p.id and f.status = 'published' order by f.version desc limit 1)
    ) order by p.name, p.id)
    from app.programmes p where p.deleted_at is null
  ), '[]'::jsonb));
end
$$;

-- The draft, else the newest published version, else an empty form; with the revision a save must name.
create function api.get_application_form(p_programme_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.form_setup_refusal();
  v_draft app.application_forms;
  v_published app.application_forms;
begin
  if v_code is not null then
    perform app.audit_denied('application_form', v_code, 'application_forms', p_programme_id::text);
    return jsonb_build_object('granted', false, 'code', v_code);
  end if;
  if not exists (select 1 from app.programmes p where p.id = p_programme_id and p.deleted_at is null) then
    perform app.audit_denied('application_form', 'not_found', 'application_forms', p_programme_id::text);
    return jsonb_build_object('granted', false, 'code', 'not_found');
  end if;
  select * into v_draft from app.application_forms f where f.programme_id = p_programme_id and f.status = 'draft';
  select * into v_published from app.application_forms f where f.programme_id = p_programme_id and f.status = 'published' order by f.version desc limit 1;
  return jsonb_build_object(
    'granted', true, 'code', 'ok', 'programme_id', p_programme_id,
    'definition', coalesce(v_draft.definition, v_published.definition, '{"sections":[]}'::jsonb),
    'revision', coalesce(v_draft.revision, v_published.revision, 0),
    'source', case when v_draft.id is not null then 'draft' when v_published.id is not null then 'published' else 'empty' end,
    'published_version', v_published.version, 'published_at', v_published.published_at
  );
end
$$;

-- Saves the draft. p_revision is the one the caller read; a save over a newer one answers `changed`. The programme row is
-- locked so two first saves cannot both make a draft.
create function api.save_application_form(p_programme_id uuid, p_definition jsonb, p_revision integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.form_setup_refusal();
  v_draft app.application_forms;
  v_current integer;
begin
  if v_code is not null then
    perform app.audit_denied('application_form', v_code, 'application_forms', p_programme_id::text);
    return jsonb_build_object('saved', false, 'code', v_code);
  end if;
  perform 1 from app.programmes p where p.id = p_programme_id and p.deleted_at is null for update;
  if not found then
    return jsonb_build_object('saved', false, 'code', 'not_found');
  end if;
  v_code := app.form_problem(p_definition, false);
  if v_code is not null then
    return jsonb_build_object('saved', false, 'code', v_code);
  end if;
  select * into v_draft from app.application_forms f where f.programme_id = p_programme_id and f.status = 'draft';
  v_current := coalesce(v_draft.revision, (
    select f.revision from app.application_forms f where f.programme_id = p_programme_id and f.status = 'published' order by f.version desc limit 1), 0);
  if p_revision is distinct from v_current then
    return jsonb_build_object('saved', false, 'code', 'changed', 'revision', v_current);
  end if;
  if v_draft.id is not null then
    update app.application_forms set definition = p_definition, revision = v_current + 1, updated_at = now() where id = v_draft.id;
  else
    insert into app.application_forms (tenant_id, programme_id, definition, revision, created_by)
    values (app.tenant_id(), p_programme_id, p_definition, v_current + 1, app.uid());
  end if;
  return jsonb_build_object('saved', true, 'code', 'ok', 'revision', v_current + 1);
end
$$;

create function api.publish_application_form(p_programme_id uuid, p_revision integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.form_setup_refusal();
  v_draft app.application_forms;
  v_version integer;
begin
  if v_code is not null then
    perform app.audit_denied('application_form', v_code, 'application_forms', p_programme_id::text);
    return jsonb_build_object('published', false, 'code', v_code);
  end if;
  perform 1 from app.programmes p where p.id = p_programme_id and p.deleted_at is null for update;
  if not found then
    return jsonb_build_object('published', false, 'code', 'not_found');
  end if;
  select * into v_draft from app.application_forms f where f.programme_id = p_programme_id and f.status = 'draft';
  if v_draft.id is null or p_revision is distinct from v_draft.revision then
    return jsonb_build_object('published', false, 'code', 'changed');
  end if;
  v_code := app.form_problem(v_draft.definition, true);
  if v_code is not null then
    return jsonb_build_object('published', false, 'code', v_code);
  end if;
  select coalesce(max(f.version), 0) + 1 into v_version from app.application_forms f where f.programme_id = p_programme_id;
  update app.application_forms set status = 'published', version = v_version, published_at = now(), updated_at = now() where id = v_draft.id;
  return jsonb_build_object('published', true, 'code', 'ok', 'version', v_version);
end
$$;

alter function api.list_application_forms() owner to app_owner;
alter function api.get_application_form(uuid) owner to app_owner;
alter function api.save_application_form(uuid, jsonb, integer) owner to app_owner;
alter function api.publish_application_form(uuid, integer) owner to app_owner;
revoke all on function api.list_application_forms(), api.get_application_form(uuid), api.save_application_form(uuid, jsonb, integer),
  api.publish_application_form(uuid, integer) from public, anon;
grant execute on function api.list_application_forms(), api.get_application_form(uuid), api.save_application_form(uuid, jsonb, integer),
  api.publish_application_form(uuid, integer) to authenticated;
