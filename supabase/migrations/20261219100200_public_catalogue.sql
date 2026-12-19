-- R1-M6: the catalogue behind the public pages (blueprint 7.0 step 0, 7.31 Programmes and Intakes).
--
-- Programmes gain what a visitor reads: a slug for the page address, a Hindi name, a summary, fees, scholarships and
-- document requirements, each in English and Hindi, and the name of the prospectus file. A programme shows on the
-- public site only when `listed` is set, and it can be listed only when its English and Hindi text are complete.
--
-- Anonymous visitors reach exactly three read functions (public_programmes, public_intakes, public_notice) and the
-- audit function for refusals. Nothing else in schema api is callable by anon: a pgTAP guard lists them.

-- ---- shapes ----------------------------------------------------------------------------------------------------------

-- {"en": "...", "hi": "..."}, both non-empty.
create function app.bilingual_ok(p jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    jsonb_typeof(p) = 'object'
    and jsonb_typeof(p -> 'en') = 'string' and btrim(p ->> 'en') <> ''
    and jsonb_typeof(p -> 'hi') = 'string' and btrim(p ->> 'hi') <> '',
    false)
$$;

-- fees:          [{"label": bilingual, "amount_inr": number >= 0, "per": "year" | "semester" | "once"}]
-- scholarships:  [{"name": bilingual, "detail": bilingual}]
-- requirements:  [bilingual]
create function app.catalogue_shape_ok(p_fees jsonb, p_scholarships jsonb, p_requirements jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v jsonb;
begin
  if jsonb_typeof(p_fees) is distinct from 'array' or jsonb_typeof(p_scholarships) is distinct from 'array'
     or jsonb_typeof(p_requirements) is distinct from 'array' then
    return false;
  end if;
  for v in select * from jsonb_array_elements(p_fees) loop
    if not app.bilingual_ok(v -> 'label') or jsonb_typeof(v -> 'amount_inr') is distinct from 'number'
       or (v ->> 'amount_inr')::numeric < 0 or not coalesce((v ->> 'per') = any (array['year', 'semester', 'once']), false) then
      return false;
    end if;
  end loop;
  for v in select * from jsonb_array_elements(p_scholarships) loop
    if not app.bilingual_ok(v -> 'name') or not app.bilingual_ok(v -> 'detail') then
      return false;
    end if;
  end loop;
  for v in select * from jsonb_array_elements(p_requirements) loop
    if not app.bilingual_ok(v) then
      return false;
    end if;
  end loop;
  return true;
end
$$;

-- {} (no published rule: the page says to ask the college) or
-- {"qualification": bilingual, "min_percent": 0..100, "subjects": [{"name": bilingual, "min_percent": 0..100}]}
create function app.eligibility_shape_ok(p jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v jsonb;
begin
  if jsonb_typeof(p) is distinct from 'object' then
    return false;
  end if;
  if p = '{}'::jsonb then
    return true;
  end if;
  if not app.bilingual_ok(p -> 'qualification') or jsonb_typeof(p -> 'min_percent') is distinct from 'number'
     or (p ->> 'min_percent')::numeric not between 0 and 100 then
    return false;
  end if;
  if p ? 'subjects' then
    if jsonb_typeof(p -> 'subjects') is distinct from 'array' then
      return false;
    end if;
    for v in select * from jsonb_array_elements(p -> 'subjects') loop
      if not app.bilingual_ok(v -> 'name') or jsonb_typeof(v -> 'min_percent') is distinct from 'number'
         or (v ->> 'min_percent')::numeric not between 0 and 100 then
        return false;
      end if;
    end loop;
  end if;
  return true;
end
$$;

alter table app.programmes
  add column slug text,
  add column name_hi text,
  add column summary jsonb not null default '{}'::jsonb,
  add column fees jsonb not null default '[]'::jsonb,
  add column scholarships jsonb not null default '[]'::jsonb,
  add column requirements jsonb not null default '[]'::jsonb,
  add column entrance_basis_hi text,
  add column prospectus_file text,
  add column listed boolean not null default false;

alter table app.programmes
  add constraint programmes_slug_format check (slug is null or slug ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  -- A file name, never a path: the download route serves only this name from the prospectus folder.
  add constraint programmes_prospectus_file_format check (prospectus_file is null or prospectus_file ~ '^[a-z0-9][a-z0-9-]{0,80}\.pdf$'),
  add constraint programmes_catalogue_shape check (app.catalogue_shape_ok(fees, scholarships, requirements)),
  add constraint programmes_eligibility_shape check (app.eligibility_shape_ok(eligibility_rule)),
  -- How admission is decided is said in both languages or not at all, so a Hindi page never shows English.
  add constraint programmes_entrance_pair check ((entrance_basis is null) = (entrance_basis_hi is null)),
  add constraint programmes_summary_shape check (summary = '{}'::jsonb or (jsonb_typeof(summary) = 'object' and summary ? 'en' and summary ? 'hi')),
  add constraint programmes_listed_complete check (
    not listed or (
      slug is not null and coalesce(btrim(name_hi), '') <> ''
      and app.bilingual_ok(summary)
    )
  );
create unique index programmes_tenant_slug_uniq on app.programmes (tenant_id, slug) where slug is not null;

-- ---- what an anonymous visitor may read -------------------------------------------------------------------------------
-- Definer functions owned by app_owner: they read under the policies of app_owner (the tenant check), and return only
-- the columns below. No identifier of a person, no staff, no internal column.

create function api.public_programmes()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id, 'slug', p.slug,
    'name', jsonb_build_object('en', p.name, 'hi', p.name_hi),
    'level', p.level, 'duration_months', p.duration_months,
    'summary', p.summary, 'fees', p.fees, 'scholarships', p.scholarships, 'requirements', p.requirements,
    'eligibility', p.eligibility_rule, 'entrance_basis', p.entrance_basis, 'entrance_basis_hi', p.entrance_basis_hi, 'prospectus_file', p.prospectus_file
  ) order by p.name), '[]'::jsonb)
  from app.programmes p
  where p.tenant_id = app.tenant_id() and p.listed and p.deleted_at is null
$$;

create function api.public_intakes()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('academic_year', i.academic_year, 'opens_on', i.opens_on, 'closes_on', i.closes_on)
                            order by i.opens_on nulls last, i.academic_year), '[]'::jsonb)
  from app.intakes i
  where i.tenant_id = app.tenant_id() and i.deleted_at is null
$$;

-- The current notice in one language: the newest version.
create function api.public_notice(p_lang text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('id', n.id, 'version', n.version, 'language', n.language, 'body', n.body)
  from app.consent_notices n
  where n.tenant_id = app.tenant_id() and n.language = p_lang
  order by n.version desc
  limit 1
$$;

-- ---- Setup: Programmes and Intakes (staff, aal2, setup.manage: the table policies decide) ----------------------------

create function api.list_programmes()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id, 'slug', p.slug, 'name', p.name, 'name_hi', p.name_hi, 'level', p.level, 'duration_months', p.duration_months,
    'summary', p.summary, 'fees', p.fees, 'scholarships', p.scholarships, 'requirements', p.requirements,
    'eligibility_rule', p.eligibility_rule, 'entrance_basis', p.entrance_basis, 'entrance_basis_hi', p.entrance_basis_hi, 'prospectus_file', p.prospectus_file, 'listed', p.listed
  ) order by p.name), '[]'::jsonb)
  from app.programmes p
  where p.tenant_id = app.tenant_id() and p.deleted_at is null and app.is_staff()
$$;

-- Add (no id) or change (id) one programme. Returns its id. The policies of the table refuse a caller without
-- setup.manage at aal2; a change to a row the caller cannot see is reported as the same refusal.
create function api.save_programme(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid := nullif(p ->> 'id', '')::uuid;
begin
  if v_id is null then
    insert into app.programmes (tenant_id, name, name_hi, slug, level, duration_months, summary, fees, scholarships, requirements,
                                eligibility_rule, entrance_basis, entrance_basis_hi, prospectus_file, listed, created_by)
    values (app.tenant_id(), p ->> 'name', nullif(p ->> 'name_hi', ''), nullif(p ->> 'slug', ''), p ->> 'level',
            nullif(p ->> 'duration_months', '')::integer, coalesce(p -> 'summary', '{}'::jsonb), coalesce(p -> 'fees', '[]'::jsonb),
            coalesce(p -> 'scholarships', '[]'::jsonb), coalesce(p -> 'requirements', '[]'::jsonb),
            coalesce(p -> 'eligibility_rule', '{}'::jsonb), nullif(p ->> 'entrance_basis', ''), nullif(p ->> 'entrance_basis_hi', ''), nullif(p ->> 'prospectus_file', ''),
            coalesce((p ->> 'listed')::boolean, false), app.uid())
    returning id into v_id;
    return v_id;
  end if;
  update app.programmes set
    name = p ->> 'name', name_hi = nullif(p ->> 'name_hi', ''), slug = nullif(p ->> 'slug', ''), level = p ->> 'level',
    duration_months = nullif(p ->> 'duration_months', '')::integer, summary = coalesce(p -> 'summary', '{}'::jsonb),
    fees = coalesce(p -> 'fees', '[]'::jsonb), scholarships = coalesce(p -> 'scholarships', '[]'::jsonb),
    requirements = coalesce(p -> 'requirements', '[]'::jsonb), eligibility_rule = coalesce(p -> 'eligibility_rule', '{}'::jsonb),
    entrance_basis = nullif(p ->> 'entrance_basis', ''), entrance_basis_hi = nullif(p ->> 'entrance_basis_hi', ''),
    prospectus_file = nullif(p ->> 'prospectus_file', ''),
    listed = coalesce((p ->> 'listed')::boolean, false), updated_at = now()
  where id = v_id and tenant_id = app.tenant_id() and deleted_at is null;
  if not found then
    raise exception 'setup.manage required' using errcode = '42501';
  end if;
  return v_id;
end
$$;

create function api.list_intakes()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'academic_year', i.academic_year, 'opens_on', i.opens_on, 'closes_on', i.closes_on)
                            order by i.opens_on nulls last, i.academic_year), '[]'::jsonb)
  from app.intakes i
  where i.tenant_id = app.tenant_id() and i.deleted_at is null and app.is_staff()
$$;

create function api.save_intake(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid := nullif(p ->> 'id', '')::uuid;
begin
  if v_id is null then
    insert into app.intakes (tenant_id, academic_year, opens_on, closes_on, created_by)
    values (app.tenant_id(), p ->> 'academic_year', nullif(p ->> 'opens_on', '')::date, nullif(p ->> 'closes_on', '')::date, app.uid())
    returning id into v_id;
    return v_id;
  end if;
  update app.intakes set academic_year = p ->> 'academic_year', opens_on = nullif(p ->> 'opens_on', '')::date,
                         closes_on = nullif(p ->> 'closes_on', '')::date, updated_at = now()
  where id = v_id and tenant_id = app.tenant_id() and deleted_at is null;
  if not found then
    raise exception 'setup.manage required' using errcode = '42501';
  end if;
  return v_id;
end
$$;

-- ---- who may call what -------------------------------------------------------------------------------------------------

alter function api.public_programmes() owner to app_owner;
alter function api.public_intakes() owner to app_owner;
alter function api.public_notice(text) owner to app_owner;
alter function api.list_programmes() owner to app_owner;
alter function api.save_programme(jsonb) owner to app_owner;
alter function api.list_intakes() owner to app_owner;
alter function api.save_intake(jsonb) owner to app_owner;

revoke all on function
  app.bilingual_ok(jsonb), app.catalogue_shape_ok(jsonb, jsonb, jsonb), app.eligibility_shape_ok(jsonb),
  api.public_programmes(), api.public_intakes(), api.public_notice(text),
  api.list_programmes(), api.save_programme(jsonb), api.list_intakes(), api.save_intake(jsonb)
  from public;
grant execute on function app.bilingual_ok(jsonb), app.catalogue_shape_ok(jsonb, jsonb, jsonb), app.eligibility_shape_ok(jsonb) to app_owner;
grant execute on function api.public_programmes(), api.public_intakes(), api.public_notice(text) to anon, authenticated, service_role;
grant execute on function api.list_programmes(), api.save_programme(jsonb), api.list_intakes(), api.save_intake(jsonb) to authenticated;
