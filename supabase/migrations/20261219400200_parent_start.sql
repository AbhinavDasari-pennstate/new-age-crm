-- R1-M7: the functions the web server calls for the parent start (blueprint 7.0 steps 5 to 8), the binding of a staff-created
-- lead, and the completion KPI. All of them are for the service role, except the KPI (a staff aggregate).
--
-- The web server has checked the Turnstile token, sent and verified the one-time code (the parent controls the contact) and,
-- where the method is DigiLocker, exchanged the authorisation for the verified name and date of birth. It then calls these in order:
--   svc_parent_link_open    the parent asked for a code on a page a share link opened           -> parent_starts
--   svc_parent_begin        the OTP-verified user becomes a parent account (kind parent)
--   svc_parent_verify       the parent was verified by the method of the day (DigiLocker or the interim declaration)
--   svc_parent_create_child ONE call that creates the child's profile, its contact, the owner link and the consent rows
-- Nothing about the child is written before the last call, and the last call writes the consent with the profile in one
-- transaction. The deferred guard in 20261219400100 refuses any other way of making a profile of the parent path.
-- A refusal is returned, never raised, and writes nothing. A malformed call is a bug in the caller and raises (22023).

-- ---- the share link ----------------------------------------------------------------------------------------------------

create function app.svc_parent_link_open_impl(p_link_ref text, p_programme_hint text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid := app.tenant_id();
  v_hint text;
begin
  perform set_config('app.job', 'parent_start', true);
  if p_link_ref is null or p_link_ref !~ '^[0-9a-f]{16}$' then
    raise exception 'a parent link has a reference of 16 hexadecimal characters' using errcode = '22023';
  end if;
  if not app.parent_path_open() then
    return jsonb_build_object('status', 'closed');
  end if;
  -- A hint is kept only when it names a programme the college lists.
  select p.slug into v_hint from app.programmes p
  where p.tenant_id = v_tenant and p.slug = p_programme_hint and p.listed and p.deleted_at is null;
  insert into app.parent_starts (tenant_id, link_ref, programme_hint) values (v_tenant, p_link_ref, v_hint)
  on conflict (tenant_id, link_ref) do nothing;
  return jsonb_build_object('status', 'opened');
end
$$;

-- ---- the parent's account ----------------------------------------------------------------------------------------------

create function app.svc_parent_begin_impl(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid := app.tenant_id();
  v_holder app.account_holders;
begin
  perform set_config('app.job', 'parent_start', true);
  if p_user_id is null then
    raise exception 'a parent start needs a user' using errcode = '22023';
  end if;
  if not app.parent_path_open() then
    return jsonb_build_object('status', 'closed');
  end if;
  if not exists (select 1 from auth.users u where u.id = p_user_id) then
    raise exception 'unknown user' using errcode = '22023';
  end if;
  -- A staff member or an applicant's account is not a parent account: one generic answer (H4).
  if exists (select 1 from app.staff_users s where s.id = p_user_id) then
    return jsonb_build_object('status', 'taken');
  end if;
  select * into v_holder from app.account_holders h where h.id = p_user_id;
  if found then
    if v_holder.kind <> 'parent' or v_holder.deleted_at is not null then
      return jsonb_build_object('status', 'taken');
    end if;
  else
    insert into app.account_holders (id, tenant_id, kind, created_by) values (p_user_id, v_tenant, 'parent', p_user_id);
  end if;
  return jsonb_build_object('status', 'ready', 'verified', app.is_verified_parent(p_user_id));
end
$$;

-- p_method is the method of the day (DigiLocker when an approval is recorded, otherwise the interim declaration).
-- p_ref is the DigiLocker token's id (never a document), and is ignored for the declaration, which is recorded under the
-- sign-off reference in Setup. The parent's date of birth is checked here and kept nowhere.
create function app.svc_parent_verify_impl(p_user_id uuid, p_method text, p_ref text, p_name text, p_parent_dob date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_state jsonb := app.parent_path_state_impl();
  v_name text := btrim(coalesce(p_name, ''));
  v_ref text := nullif(btrim(coalesce(p_ref, '')), '');
  v_holder app.account_holders;
begin
  perform set_config('app.job', 'parent_start', true);
  if p_user_id is null or p_method is null or p_method not in ('digilocker', 'interim_declaration') then
    raise exception 'a parent verification needs a user and a method' using errcode = '22023';
  end if;
  if not (v_state ->> 'open')::boolean then
    return jsonb_build_object('status', 'closed');
  end if;
  select * into v_holder from app.account_holders h where h.id = p_user_id and h.kind = 'parent' and h.deleted_at is null;
  if not found then
    return jsonb_build_object('status', 'not_ready');
  end if;
  if p_method is distinct from v_state ->> 'method' then
    return jsonb_build_object('status', 'method_unavailable');
  end if;
  if v_name = '' or length(v_name) > 100 then
    raise exception 'the parent''s name is missing or too long' using errcode = '22023';
  end if;
  if p_parent_dob is null or p_parent_dob < date '1900-01-01' or p_parent_dob > current_date then
    raise exception 'the parent''s date of birth is out of range' using errcode = '22023';
  end if;
  if p_method = 'digilocker' and (v_ref is null or length(v_ref) > 200) then
    raise exception 'a DigiLocker verification needs the token id' using errcode = '22023';
  end if;
  if not app.is_adult(p_parent_dob, null::date) then
    return jsonb_build_object('status', 'not_adult');
  end if;
  if app.is_verified_parent(p_user_id) then
    return jsonb_build_object('status', 'verified', 'method', p_method);
  end if;
  if p_method = 'digilocker' then
    update app.account_holders set name = v_name, digilocker_ref = v_ref, digilocker_verified_at = now(), updated_at = now() where id = p_user_id;
  else
    update app.account_holders set name = v_name, interim_ref = app.parent_path_signoff(), interim_verified_at = now(), updated_at = now() where id = p_user_id;
  end if;
  return jsonb_build_object('status', 'verified', 'method', p_method);
end
$$;

-- ---- the child ---------------------------------------------------------------------------------------------------------

create function app.svc_parent_create_child_impl(
  p_user_id uuid,
  p_lead_id uuid,
  p_link_ref text,
  p_first_name text,
  p_last_name text,
  p_state text,
  p_programme_ids uuid[],
  p_child_dob date,
  p_relation text,
  p_notice_id uuid,
  p_purposes text[],
  p_phone_bidx text,
  p_phone_masked text,
  p_phone_enc bytea,
  p_email_bidx text,
  p_email_masked text,
  p_email_enc bytea,
  p_alt_phone_enc bytea
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid := app.tenant_id();
  v_first text := btrim(coalesce(p_first_name, ''));
  v_last text := nullif(btrim(coalesce(p_last_name, '')), '');
  v_has_phone boolean := p_phone_bidx is not null;
  v_has_email boolean := p_email_bidx is not null;
  v_holder app.account_holders;
  v_notice app.consent_notices;
  v_purposes text[];
  v_purpose text;
  v_ref text;
  v_method text;
  v_vref text;
  v_dup uuid;
begin
  perform set_config('app.job', 'parent_start', true);
  if v_tenant is null or p_user_id is null or p_lead_id is null then
    raise exception 'a parent start needs a college, a parent and a profile id' using errcode = '22023';
  end if;
  if p_relation is null or p_relation not in ('parent', 'legal_guardian') then
    raise exception 'the relation is a parent or a legal guardian' using errcode = '22023';
  end if;
  if p_link_ref is not null and p_link_ref !~ '^[0-9a-f]{16}$' then
    raise exception 'a parent link has a reference of 16 hexadecimal characters' using errcode = '22023';
  end if;
  if v_has_phone = v_has_email then
    raise exception 'a parent start needs exactly one family contact' using errcode = '22023';
  end if;
  if (v_has_phone and (p_phone_masked is null or p_phone_enc is null)) or (v_has_email and (p_email_masked is null or p_email_enc is null)) then
    raise exception 'contact is missing its masked copy or ciphertext' using errcode = '22023';
  end if;
  if v_first = '' or length(v_first) > 100 or length(coalesce(v_last, '')) > 100 or length(coalesce(p_state, '')) > 100 then
    raise exception 'name or state is missing or too long' using errcode = '22023';
  end if;
  if p_child_dob is null or p_child_dob < date '1900-01-01' or p_child_dob > current_date then
    raise exception 'the child''s date of birth is out of range' using errcode = '22023';
  end if;
  select coalesce(array_agg(distinct x order by x), '{}') into v_purposes from unnest(coalesce(p_purposes, '{}')) x;
  -- The child's own number is kept only under the purpose that lets the college use it, and that purpose needs the number.
  if ('contact_child_directly' = any (v_purposes)) <> (p_alt_phone_enc is not null) then
    raise exception 'the child''s own number goes with the consent to contact the child directly, and the other way round' using errcode = '22023';
  end if;

  if not app.parent_path_open() then
    return jsonb_build_object('status', 'closed');
  end if;
  select * into v_holder from app.account_holders h where h.id = p_user_id and h.tenant_id = v_tenant and h.kind = 'parent' and h.deleted_at is null;
  if not found or not app.is_verified_parent(p_user_id) then
    return jsonb_build_object('status', 'not_verified');
  end if;
  if app.is_adult(p_child_dob, null::date) then
    return jsonb_build_object('status', 'child_is_adult');
  end if;

  select * into v_notice from app.consent_notices n where n.id = p_notice_id and n.tenant_id = v_tenant;
  if not found then
    raise exception 'unknown notice' using errcode = '22023';
  end if;
  if exists (select 1 from app.consent_notices n where n.tenant_id = v_tenant and n.language = v_notice.language and n.version > v_notice.version) then
    return jsonb_build_object('status', 'notice_changed');
  end if;
  if not (v_notice.body ? 'parent') then
    return jsonb_build_object('status', 'closed');
  end if;
  foreach v_purpose in array v_purposes loop
    if not exists (select 1 from jsonb_array_elements(v_notice.body -> 'parent' -> 'purposes') p where p ->> 'purpose' = v_purpose) then
      raise exception 'purpose is not listed in the notice to parents' using errcode = '22023';
    end if;
  end loop;
  if not ('counselling_contact' = any (v_purposes)) then
    return jsonb_build_object('status', 'counselling_required');
  end if;
  if exists (
    select 1 from unnest(coalesce(p_programme_ids, '{}')) pid
    where not exists (select 1 from app.programmes p where p.id = pid and p.tenant_id = v_tenant and p.listed and p.deleted_at is null)
  ) or cardinality(coalesce(p_programme_ids, '{}')) > 3 then
    return jsonb_build_object('status', 'programme_unavailable');
  end if;

  -- The same child added twice by the same parent is one profile.
  select l.id into v_dup from app.leads l join app.account_profile_links k on k.lead_id = l.id
  where k.account_holder_id = p_user_id and k.owner and l.deleted_at is null and l.dob_declared = p_child_dob and lower(l.first_name) = lower(v_first)
  limit 1;
  if v_dup is not null then
    return jsonb_build_object('status', 'already_added', 'lead_id', v_dup);
  end if;
  if (select count(*) from app.account_profile_links k where k.account_holder_id = p_user_id and k.owner) >= 10 then
    return jsonb_build_object('status', 'too_many');
  end if;

  if v_holder.digilocker_verified_at is not null then
    v_method := 'digilocker';
    v_vref := v_holder.digilocker_ref;
  else
    v_method := 'interim_declaration';
    v_vref := v_holder.interim_ref;
  end if;

  -- One transaction: profile, contact, owner link and the parent's consent exist together or not at all. The family contact
  -- is the parent's verified contact; the child's own number, when the parent allows it, is separate ciphertext.
  insert into app.leads (id, tenant_id, first_name, last_name, phone_bidx, phone_masked, email_bidx, email_masked, state,
                         interested_programme_ids, source, dob_declared, marketing_blocked, verified_at, created_by)
  values (p_lead_id, v_tenant, v_first, v_last, p_phone_bidx, p_phone_masked, p_email_bidx, p_email_masked, nullif(btrim(p_state), ''),
          coalesce(p_programme_ids, '{}'), 'parent_start', p_child_dob, true, now(), p_user_id)
  returning enquiry_ref into v_ref;
  insert into app.lead_contact (lead_id, tenant_id, phone_enc, email_enc, alt_phone_enc, created_by)
  values (p_lead_id, v_tenant, p_phone_enc, p_email_enc, p_alt_phone_enc, p_user_id);
  insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view, can_pay, consent_giver, created_by)
  values (v_tenant, p_user_id, p_lead_id, p_relation, true, true, true, true, p_user_id);
  foreach v_purpose in array v_purposes loop
    insert into app.consents (tenant_id, lead_id, purpose, given_at, notice_id, channel, given_by, given_by_relation,
                              verification_method, verification_ref, verified_at, created_by)
    values (v_tenant, p_lead_id, v_purpose, now(), v_notice.id, 'parent_start', p_user_id, p_relation, v_method, v_vref, now(), p_user_id);
  end loop;
  if p_link_ref is not null then
    update app.parent_starts set completed_at = now(), updated_at = now()
    where tenant_id = v_tenant and link_ref = p_link_ref and completed_at is null;
  end if;
  return jsonb_build_object('status', 'created', 'enquiry_ref', v_ref, 'lead_id', p_lead_id);
end
$$;

-- ---- binding a staff-created lead to its person -------------------------------------------------------------------------

-- Staff Add lead (and an import, and a walk-in) creates a profile nobody owns. The person claims it with its enquiry
-- reference AND a one-time code on the contact the profile holds: the reference alone, or a code on some other number, finds
-- nothing. A wrong reference and a wrong contact get the same answer. A contact that already belongs to an account is refused
-- ("taken"): that person signs in, or signs up with their own phone or email. No consent is written: consent is the person's
-- to give on their account, or was recorded by staff already.
create function app.svc_bind_lead_impl(p_user_id uuid, p_enquiry_ref text, p_phone_bidx text, p_email_bidx text, p_dob date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid := app.tenant_id();
  v_has_phone boolean := p_phone_bidx is not null;
  v_has_email boolean := p_email_bidx is not null;
  v_lead app.leads;
begin
  perform set_config('app.job', 'bind', true);
  if v_tenant is null or p_user_id is null or v_has_phone = v_has_email then
    raise exception 'a bind needs a user and exactly one verified contact' using errcode = '22023';
  end if;
  if not exists (select 1 from auth.users u where u.id = p_user_id) then
    raise exception 'unknown user' using errcode = '22023';
  end if;
  if p_dob is null or p_dob < date '1900-01-01' or p_dob > current_date then
    raise exception 'date of birth is out of range' using errcode = '22023';
  end if;
  select * into v_lead from app.leads l
  where l.tenant_id = v_tenant and l.enquiry_ref = upper(btrim(coalesce(p_enquiry_ref, ''))) and l.deleted_at is null
    and ((v_has_phone and l.phone_bidx = p_phone_bidx) or (v_has_email and l.email_bidx = p_email_bidx));
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if exists (select 1 from app.account_holders h where h.id = p_user_id)
     or exists (select 1 from app.staff_users s where s.id = p_user_id)
     or exists (select 1 from app.account_profile_links k where k.lead_id = v_lead.id)
     or exists (
       select 1 from app.leads l join app.account_profile_links k on k.lead_id = l.id
       where l.tenant_id = v_tenant and l.deleted_at is null
         and ((v_has_phone and l.phone_bidx = p_phone_bidx) or (v_has_email and l.email_bidx = p_email_bidx))
     ) then
    return jsonb_build_object('status', 'taken');
  end if;
  -- A profile of a child is the parent path's alone.
  if not app.is_adult(p_dob, null::date) or (v_lead.dob_declared is not null and not app.is_adult(v_lead.dob_declared, v_lead.dob_verified)) then
    return jsonb_build_object('status', 'not_adult');
  end if;
  begin
    insert into app.account_holders (id, tenant_id, name, kind, created_by)
    values (p_user_id, v_tenant, btrim(coalesce(v_lead.first_name, '') || ' ' || coalesce(v_lead.last_name, '')), 'self', p_user_id);
    insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view, can_pay, consent_giver, created_by)
    values (v_tenant, p_user_id, v_lead.id, 'self', true, true, true, true, p_user_id);
  exception when unique_violation then
    return jsonb_build_object('status', 'taken');
  end;
  update app.leads set dob_declared = coalesce(dob_declared, p_dob), verified_at = coalesce(verified_at, now()), updated_at = now() where id = v_lead.id;
  return jsonb_build_object('status', 'bound', 'lead_id', v_lead.id, 'enquiry_ref', v_lead.enquiry_ref);
end
$$;

-- ---- the completion KPI -------------------------------------------------------------------------------------------------

-- Parent starts completed over links opened, in a date range (blueprint 7.0): profiles created on the parent path divided by
-- links opened, with the median hours from the link opening to the consent. Aggregates only: a director, the administrator,
-- the leadership viewer or the DPO at aal2.
create function app.parent_start_kpi_impl(p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_tenant uuid := app.tenant_id();
  v_from timestamptz := p_from::timestamp at time zone 'UTC';
  v_to timestamptz := (p_to + 1)::timestamp at time zone 'UTC';
  v_opened bigint;
  v_done bigint;
  v_profiles bigint;
  v_median numeric;
begin
  if app.uid() is null or not app.is_staff() or app.mfa_ok() is not true or not app.can_wide('report.aggregate') then
    perform app.audit_denied('parent_start_kpi', 'not_permitted', 'parent_starts', null);
    return jsonb_build_object('status', 'denied');
  end if;
  if p_from is null or p_to is null or p_to < p_from then
    raise exception 'a date range is needed' using errcode = '22023';
  end if;
  select count(*), count(*) filter (where completed_at is not null),
         percentile_cont(0.5) within group (order by extract(epoch from completed_at - opened_at) / 3600.0) filter (where completed_at is not null)
    into v_opened, v_done, v_median
  from app.parent_starts where tenant_id = v_tenant and opened_at >= v_from and opened_at < v_to;
  select count(*) into v_profiles from app.leads where tenant_id = v_tenant and source = 'parent_start' and created_at >= v_from and created_at < v_to;
  return jsonb_build_object(
    'status', 'ok', 'links_opened', v_opened, 'links_completed', v_done, 'profiles_created', v_profiles,
    'completion_rate', case when v_opened = 0 then null else round(v_profiles::numeric / v_opened, 4) end,
    'median_hours_to_consent', round(v_median, 2)
  );
end
$$;

-- ---- the api ----------------------------------------------------------------------------------------------------------

create function api.svc_parent_link_open(p_link_ref text, p_programme_hint text)
returns jsonb language sql security definer set search_path = ''
as $$ select app.svc_parent_link_open_impl(p_link_ref, p_programme_hint) $$;

create function api.svc_parent_begin(p_user_id uuid)
returns jsonb language sql security definer set search_path = ''
as $$ select app.svc_parent_begin_impl(p_user_id) $$;

create function api.svc_parent_verify(p_user_id uuid, p_method text, p_ref text, p_name text, p_parent_dob date)
returns jsonb language sql security definer set search_path = ''
as $$ select app.svc_parent_verify_impl(p_user_id, p_method, p_ref, p_name, p_parent_dob) $$;

create function api.svc_parent_create_child(
  p_user_id uuid, p_lead_id uuid, p_link_ref text, p_first_name text, p_last_name text, p_state text, p_programme_ids uuid[], p_child_dob date,
  p_relation text, p_notice_id uuid, p_purposes text[], p_phone_bidx text, p_phone_masked text, p_phone_enc bytea,
  p_email_bidx text, p_email_masked text, p_email_enc bytea, p_alt_phone_enc bytea
)
returns jsonb language sql security definer set search_path = ''
as $$ select app.svc_parent_create_child_impl(p_user_id, p_lead_id, p_link_ref, p_first_name, p_last_name, p_state, p_programme_ids, p_child_dob,
                                              p_relation, p_notice_id, p_purposes, p_phone_bidx, p_phone_masked, p_phone_enc, p_email_bidx, p_email_masked, p_email_enc, p_alt_phone_enc) $$;

create function api.svc_bind_lead(p_user_id uuid, p_enquiry_ref text, p_phone_bidx text, p_email_bidx text, p_dob date)
returns jsonb language sql security definer set search_path = ''
as $$ select app.svc_bind_lead_impl(p_user_id, p_enquiry_ref, p_phone_bidx, p_email_bidx, p_dob) $$;

create function api.parent_start_kpi(p_from date, p_to date)
returns jsonb language sql stable security definer set search_path = ''
as $$ select app.parent_start_kpi_impl(p_from, p_to) $$;

alter function api.svc_parent_link_open(text, text) owner to app_owner;
alter function api.svc_parent_begin(uuid) owner to app_owner;
alter function api.svc_parent_verify(uuid, text, text, text, date) owner to app_owner;
alter function api.svc_parent_create_child(uuid, uuid, text, text, text, text, uuid[], date, text, uuid, text[], text, text, bytea, text, text, bytea, bytea) owner to app_owner;
alter function api.svc_bind_lead(uuid, text, text, text, date) owner to app_owner;
alter function api.parent_start_kpi(date, date) owner to app_owner;

revoke all on function
  app.svc_parent_link_open_impl(text, text), app.svc_parent_begin_impl(uuid), app.svc_parent_verify_impl(uuid, text, text, text, date),
  app.svc_parent_create_child_impl(uuid, uuid, text, text, text, text, uuid[], date, text, uuid, text[], text, text, bytea, text, text, bytea, bytea),
  app.svc_bind_lead_impl(uuid, text, text, text, date), app.parent_start_kpi_impl(date, date),
  api.svc_parent_link_open(text, text), api.svc_parent_begin(uuid), api.svc_parent_verify(uuid, text, text, text, date),
  api.svc_parent_create_child(uuid, uuid, text, text, text, text, uuid[], date, text, uuid, text[], text, text, bytea, text, text, bytea, bytea),
  api.svc_bind_lead(uuid, text, text, text, date), api.parent_start_kpi(date, date)
  from public;
grant execute on function
  app.svc_parent_link_open_impl(text, text), app.svc_parent_begin_impl(uuid), app.svc_parent_verify_impl(uuid, text, text, text, date),
  app.svc_parent_create_child_impl(uuid, uuid, text, text, text, text, uuid[], date, text, uuid, text[], text, text, bytea, text, text, bytea, bytea),
  app.svc_bind_lead_impl(uuid, text, text, text, date), app.parent_start_kpi_impl(date, date)
  to app_owner;
grant execute on function
  api.svc_parent_link_open(text, text), api.svc_parent_begin(uuid), api.svc_parent_verify(uuid, text, text, text, date),
  api.svc_parent_create_child(uuid, uuid, text, text, text, text, uuid[], date, text, uuid, text[], text, text, bytea, text, text, bytea, bytea),
  api.svc_bind_lead(uuid, text, text, text, date)
  to service_role;
grant execute on function api.parent_start_kpi(date, date) to authenticated;
