-- R2-M2: consent to application processing (blueprint 2.3, C-1, C-3). The notice gets two optional sections in the shape of a
-- notice, `application` (an adult) and `application_parent` (a parent for a child). Each asks for application_processing as its
-- required purpose and offers no marketing and no sharing. One version series with the rest of the notice.

-- The checks of one section, as app.consent_notice_problem (20261219400100) had them, with the purpose that must be required.
create function app.notice_section_problem(p_body jsonb, p_required text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_key text;
  v_item jsonb;
  v_seen text[] := '{}';
begin
  if p_body is null or jsonb_typeof(p_body) <> 'object' then
    return 'body must be an object';
  end if;
  foreach v_key in array array['title', 'intro', 'withdrawal'] loop
    if jsonb_typeof(p_body -> v_key) is distinct from 'string' or btrim(p_body ->> v_key) = '' then
      return v_key || ' must be text';
    end if;
  end loop;
  if jsonb_typeof(p_body -> 'fields') is distinct from 'array' or jsonb_array_length(p_body -> 'fields') = 0 then
    return 'fields must list the data collected';
  end if;
  for v_item in select * from jsonb_array_elements(p_body -> 'fields') loop
    if jsonb_typeof(v_item -> 'key') is distinct from 'string' or jsonb_typeof(v_item -> 'label') is distinct from 'string' or btrim(v_item ->> 'label') = '' then
      return 'each field needs a key and a label';
    end if;
  end loop;
  if jsonb_typeof(p_body -> 'purposes') is distinct from 'array' or jsonb_array_length(p_body -> 'purposes') = 0 then
    return 'purposes must list at least one purpose';
  end if;
  for v_item in select * from jsonb_array_elements(p_body -> 'purposes') loop
    if not (v_item ->> 'purpose' = any (app.consent_purposes())) then
      return 'unknown purpose';
    end if;
    if v_item ->> 'purpose' = any (v_seen) then
      return 'a purpose is listed twice';
    end if;
    v_seen := v_seen || (v_item ->> 'purpose');
    if jsonb_typeof(v_item -> 'label') is distinct from 'string' or btrim(v_item ->> 'label') = ''
       or jsonb_typeof(v_item -> 'detail') is distinct from 'string' or btrim(v_item ->> 'detail') = ''
       or jsonb_typeof(v_item -> 'required') is distinct from 'boolean' then
      return 'each purpose needs a label, a detail and a required flag';
    end if;
  end loop;
  if not exists (
    select 1 from jsonb_array_elements(p_body -> 'purposes') p
    where p ->> 'purpose' = p_required and (p -> 'required') = 'true'::jsonb
  ) then
    return case p_required when 'counselling_contact' then 'the counselling contact' else 'application processing' end || ' must be listed as a required purpose';
  end if;
  return null;
end
$$;
revoke all on function app.notice_section_problem(jsonb, text) from public;
grant execute on function app.notice_section_problem(jsonb, text) to app_owner;

create or replace function app.consent_notice_problem(p_body jsonb)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_name text;
  v_section jsonb;
  v_problem text;
begin
  v_problem := app.notice_section_problem(p_body, 'counselling_contact');
  if v_problem is not null then
    return v_problem;
  end if;
  foreach v_name in array array['parent', 'application', 'application_parent'] loop
    continue when not p_body ? v_name;
    v_section := p_body -> v_name;
    if jsonb_typeof(v_section) is distinct from 'object' or v_section ?| array['parent', 'application', 'application_parent'] then
      return 'the ' || v_name || ' section is one notice and holds no section of its own';
    end if;
    v_problem := app.notice_section_problem(v_section, case v_name when 'parent' then 'counselling_contact' else 'application_processing' end);
    if v_problem is not null then
      return v_name || ' section: ' || v_problem;
    end if;
    if exists (
      select 1 from jsonb_array_elements(v_section -> 'purposes') p
      where p ->> 'purpose' like 'marketing\_%' or p ->> 'purpose' = 'sharing_with_partner'
    ) then
      return v_name || ' section: ' || case v_name when 'parent' then 'a notice to a parent' else 'an application notice' end
        || ' offers no marketing and no sharing';
    end if;
  end loop;
  if (p_body ? 'application') <> (p_body ? 'application_parent') then
    return 'application and application_parent come together';
  end if;
  return null;
end
$$;

-- A purpose of the parent section for a parent start, as before; else a purpose of the main section or of any section.
create or replace function app.consents_check()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_body jsonb;
begin
  -- Null columns are the NOT NULL constraints' to refuse, after this trigger.
  if new.notice_id is null or new.lead_id is null or new.tenant_id is null then
    return new;
  end if;
  if not exists (select 1 from app.leads l where l.id = new.lead_id and l.tenant_id = new.tenant_id) then
    raise exception 'consent lead is not in this college' using errcode = '23514';
  end if;
  select n.body into v_body from app.consent_notices n where n.id = new.notice_id and n.tenant_id = new.tenant_id;
  if not found then
    raise exception 'consent notice is not in this college' using errcode = '23514';
  end if;
  if new.channel = 'parent_start' then
    if not exists (select 1 from jsonb_array_elements(coalesce(v_body -> 'parent' -> 'purposes', '[]'::jsonb)) p where p ->> 'purpose' = new.purpose) then
      raise exception 'consent purpose is not listed in the parent section of its notice' using errcode = '23514';
    end if;
  elsif not exists (
    select 1 from jsonb_array_elements(v_body -> 'purposes' || coalesce(v_body -> 'parent' -> 'purposes', '[]'::jsonb)
      || coalesce(v_body -> 'application' -> 'purposes', '[]'::jsonb) || coalesce(v_body -> 'application_parent' -> 'purposes', '[]'::jsonb)) p
    where p ->> 'purpose' = new.purpose
  ) then
    raise exception 'consent purpose is not listed in its notice' using errcode = '23514';
  end if;
  return new;
end
$$;

-- Both languages at once: they list the same purposes, in the notice and in each section, and have each section together or
-- not at all.
create or replace function app.publish_consent_notice_impl(p_en jsonb, p_hi jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid := app.tenant_id();
  v_problem text;
  v_version integer;
  v_en uuid;
  v_hi uuid;
  v_name text;
begin
  v_problem := coalesce(app.consent_notice_problem(p_en), app.consent_notice_problem(p_hi));
  if v_problem is not null then
    raise exception 'notice not valid: %', v_problem using errcode = '22023';
  end if;
  if (select array_agg(p ->> 'purpose' order by p ->> 'purpose') from jsonb_array_elements(p_en -> 'purposes') p)
     is distinct from (select array_agg(p ->> 'purpose' order by p ->> 'purpose') from jsonb_array_elements(p_hi -> 'purposes') p) then
    raise exception 'notice not valid: English and Hindi list different purposes' using errcode = '22023';
  end if;
  foreach v_name in array array['parent', 'application', 'application_parent'] loop
    if (p_en ? v_name) <> (p_hi ? v_name) then
      raise exception 'notice not valid: English and Hindi must both have a % section or neither', v_name using errcode = '22023';
    end if;
    if p_en ? v_name and (select array_agg(p ->> 'purpose' order by p ->> 'purpose') from jsonb_array_elements(p_en -> v_name -> 'purposes') p)
       is distinct from (select array_agg(p ->> 'purpose' order by p ->> 'purpose') from jsonb_array_elements(p_hi -> v_name -> 'purposes') p) then
      raise exception 'notice not valid: English and Hindi list different purposes in the % section', v_name using errcode = '22023';
    end if;
  end loop;
  perform set_config('app.job', 'notice', true);
  select coalesce(max(n.version), 0) + 1 into v_version from app.consent_notices n where n.tenant_id = v_tenant;
  insert into app.consent_notices (tenant_id, version, language, body) values (v_tenant, v_version, 'en', p_en) returning id into v_en;
  insert into app.consent_notices (tenant_id, version, language, body) values (v_tenant, v_version, 'hi', p_hi) returning id into v_hi;
  return jsonb_build_object('version', v_version, 'en', v_en, 'hi', v_hi);
end
$$;

-- The label a consent reads: a parent's own section for a consent a parent gave, and for application processing the section it
-- was given from (application_parent for a parent, application for the person).
create or replace function app.consent_labels(p_notice uuid, p_purpose text, p_given_by text default null)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_object_agg(x.language, coalesce(
    case when p_given_by is not null and p_given_by <> 'self'
         then coalesce(
           (select q ->> 'label' from jsonb_array_elements(x.body -> 'parent' -> 'purposes') q where q ->> 'purpose' = p_purpose),
           (select q ->> 'label' from jsonb_array_elements(x.body -> 'application_parent' -> 'purposes') q where q ->> 'purpose' = p_purpose))
         when p_purpose = 'application_processing'
         then (select q ->> 'label' from jsonb_array_elements(x.body -> 'application' -> 'purposes') q where q ->> 'purpose' = p_purpose)
    end,
    (select q ->> 'label' from jsonb_array_elements(x.body -> 'purposes') q where q ->> 'purpose' = p_purpose)))
  from app.consent_notices n join app.consent_notices x on x.tenant_id = n.tenant_id and x.version = n.version
  where n.id = p_notice
$$;

-- Consent to application processing, by the profile's owner, from the section of the current notice that speaks to them. A
-- parent's consent for a child carries the parent's verification, as the parent start writes it. Owned by the migration role:
-- it locks the lead row (an account holder has no update policy on leads) and writes the ledger.
create function app.give_application_consent_impl(p_lead uuid, p_notice uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := app.uid();
  v_tenant uuid := app.tenant_id();
  v_relation text;
  v_holder app.account_holders;
  v_notice app.consent_notices;
  v_method text;
  v_ref text;
  v_status text;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  perform 1 from app.leads l where l.id = p_lead and l.tenant_id = v_tenant for update;
  if not app.owns_profile(p_lead) then
    v_status := 'no_access';
  elsif app.consent_in_force(p_lead, 'application_processing') then
    return jsonb_build_object('status', 'given');
  else
    select k.relation into v_relation from app.account_profile_links k
     where k.account_holder_id = v_uid and k.lead_id = p_lead and k.tenant_id = v_tenant;
    if v_relation = 'self' then
      if not app.is_adult(p_lead) then v_status := 'not_adult'; end if;
    elsif app.is_adult(p_lead) then
      v_status := 'child_is_adult';
    elsif not app.parent_path_open() then
      v_status := 'closed';
    elsif not app.is_verified_parent(v_uid) then
      v_status := 'not_verified';
    else
      select * into v_holder from app.account_holders h where h.id = v_uid and h.tenant_id = v_tenant;
      if v_holder.digilocker_verified_at is not null then
        v_method := 'digilocker';
        v_ref := v_holder.digilocker_ref;
      else
        v_method := 'interim_declaration';
        v_ref := v_holder.interim_ref;
      end if;
    end if;
  end if;
  if v_status is null then
    select * into v_notice from app.consent_notices n where n.id = p_notice and n.tenant_id = v_tenant;
    if not found then
      raise exception 'unknown notice' using errcode = '22023';
    end if;
    if exists (select 1 from app.consent_notices n where n.tenant_id = v_tenant and n.language = v_notice.language and n.version > v_notice.version) then
      v_status := 'notice_changed';
    elsif not (v_notice.body ? case when v_relation = 'self' then 'application' else 'application_parent' end) then
      v_status := 'closed';
    end if;
  end if;
  if v_status is not null then
    perform app.audit_denied('application_consent', v_status, 'consents', p_lead::text);
    return jsonb_build_object('status', v_status);
  end if;
  insert into app.consents (tenant_id, lead_id, purpose, given_at, notice_id, channel, given_by, given_by_relation,
                            verification_method, verification_ref, verified_at, created_by)
  values (v_tenant, p_lead, 'application_processing', now(), v_notice.id, 'portal', v_uid, v_relation,
          v_method, v_ref, case when v_method is not null then now() end, v_uid);
  return jsonb_build_object('status', 'given');
end
$$;
revoke all on function app.give_application_consent_impl(uuid, uuid) from public;
grant execute on function app.give_application_consent_impl(uuid, uuid) to app_owner;

create function api.give_application_consent(p_lead_id uuid, p_notice_id uuid)
returns jsonb
language sql
security definer
set search_path = ''
as $$ select app.give_application_consent_impl(p_lead_id, p_notice_id) $$;
alter function api.give_application_consent(uuid, uuid) owner to app_owner;
revoke all on function api.give_application_consent(uuid, uuid) from public, anon;
grant execute on function api.give_application_consent(uuid, uuid) to authenticated;
