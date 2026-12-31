-- R2-M5: there is one list of required documents. Each function below is its latest definition with that change; owners and
-- grants stay.

-- ---- one list of required documents ----------------------------------------------------------------------------------

-- The list of Setup, Documents (app.programmes.required_documents) is what the public page and Setup read. The free text
-- of R1 is no longer written or read; the column goes in a later migration (the two step rule).
comment on column app.programmes.requirements is 'Deprecated: not written or read since R2-M5. app.programmes.required_documents is the one list.';

create or replace function api.public_programmes()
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
    'summary', p.summary, 'fees', p.fees, 'scholarships', p.scholarships, 'documents', p.required_documents,
    'eligibility', p.eligibility_rule, 'entrance_basis', p.entrance_basis, 'entrance_basis_hi', p.entrance_basis_hi, 'prospectus_file', p.prospectus_file
  ) order by p.name), '[]'::jsonb)
  from app.programmes p
  where p.tenant_id = app.tenant_id() and p.listed and p.deleted_at is null
$$;
create or replace function api.list_programmes()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id, 'slug', p.slug, 'name', p.name, 'name_hi', p.name_hi, 'level', p.level, 'duration_months', p.duration_months,
    'summary', p.summary, 'fees', p.fees, 'scholarships', p.scholarships, 'documents', p.required_documents,
    'eligibility_rule', p.eligibility_rule, 'entrance_basis', p.entrance_basis, 'entrance_basis_hi', p.entrance_basis_hi, 'prospectus_file', p.prospectus_file, 'listed', p.listed
  ) order by p.name), '[]'::jsonb)
  from app.programmes p
  where p.tenant_id = app.tenant_id() and p.deleted_at is null and app.is_staff()
$$;
create or replace function api.save_programme(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid := nullif(p ->> 'id', '')::uuid;
begin
  if v_id is null then
    insert into app.programmes (tenant_id, name, name_hi, slug, level, duration_months, summary, fees, scholarships,
                                eligibility_rule, entrance_basis, entrance_basis_hi, prospectus_file, listed, created_by)
    values (app.tenant_id(), p ->> 'name', nullif(p ->> 'name_hi', ''), nullif(p ->> 'slug', ''), p ->> 'level',
            nullif(p ->> 'duration_months', '')::integer, coalesce(p -> 'summary', '{}'::jsonb), coalesce(p -> 'fees', '[]'::jsonb),
            coalesce(p -> 'scholarships', '[]'::jsonb),
            coalesce(p -> 'eligibility_rule', '{}'::jsonb), nullif(p ->> 'entrance_basis', ''), nullif(p ->> 'entrance_basis_hi', ''), nullif(p ->> 'prospectus_file', ''),
            coalesce((p ->> 'listed')::boolean, false), app.uid())
    returning id into v_id;
    return v_id;
  end if;
  update app.programmes set
    name = p ->> 'name', name_hi = nullif(p ->> 'name_hi', ''), slug = nullif(p ->> 'slug', ''), level = p ->> 'level',
    duration_months = nullif(p ->> 'duration_months', '')::integer, summary = coalesce(p -> 'summary', '{}'::jsonb),
    fees = coalesce(p -> 'fees', '[]'::jsonb), scholarships = coalesce(p -> 'scholarships', '[]'::jsonb),
    eligibility_rule = coalesce(p -> 'eligibility_rule', '{}'::jsonb),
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
