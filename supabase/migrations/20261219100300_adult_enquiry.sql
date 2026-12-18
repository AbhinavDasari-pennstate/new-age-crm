-- R1-M6: the adult enquiry (blueprint 7.0 steps 2 to 4) and the withdrawal of a consent (C-1).
--
-- The web server has already checked the date of birth in the browser and again on the server, sent the one-time code,
-- and verified it: the person controls the contact. It then calls api.svc_adult_enquiry with the service key. This
-- function does the rest in one transaction, so the account holder, the profile, the contact ciphertext, the link and
-- the consent rows exist together or not at all:
--   account_holders (kind self) -> leads (dob_declared, verified_at) -> lead_contact -> account_profile_links (self,
--   owner) -> one consents row per ticked purpose.
-- It receives only what protectContact produced (a blind index, a masked copy, ciphertext): the database never sees a
-- phone number or an address in the clear, and the audit rows it writes name columns, never values.
--
-- A contact that already belongs to an account is answered {"status":"taken"} and nothing else: no name, no hint whose
-- it is, and no write (H4). The same answer for a user who already has an account and for a contact that sits on
-- someone else's profile, so the response does not tell the two apart.

create function app.svc_adult_enquiry_impl(
  p_user_id uuid,
  p_lead_id uuid,
  p_first_name text,
  p_last_name text,
  p_state text,
  p_programme_ids uuid[],
  p_dob_declared date,
  p_source text,
  p_notice_id uuid,
  p_purposes text[],
  p_phone_bidx text,
  p_phone_masked text,
  p_phone_enc bytea,
  p_email_bidx text,
  p_email_masked text,
  p_email_enc bytea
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
  v_notice app.consent_notices;
  v_purposes text[];
  v_purpose text;
  v_ref text;
begin
  perform set_config('app.job', 'enquiry', true);

  -- A malformed call is a bug in the caller, not an outcome for the visitor: it raises.
  if v_tenant is null or p_user_id is null or p_lead_id is null then
    raise exception 'enquiry needs a college, a user and a profile id' using errcode = '22023';
  end if;
  if v_has_phone = v_has_email then
    raise exception 'enquiry needs exactly one contact' using errcode = '22023';
  end if;
  if (v_has_phone and (p_phone_masked is null or p_phone_enc is null)) or (v_has_email and (p_email_masked is null or p_email_enc is null)) then
    raise exception 'contact is missing its masked copy or ciphertext' using errcode = '22023';
  end if;
  if p_source is null or p_source not in ('web_enquiry', 'widget') then
    raise exception 'unknown enquiry source' using errcode = '22023';
  end if;
  if v_first = '' or length(v_first) > 100 or length(coalesce(v_last, '')) > 100 or length(coalesce(p_state, '')) > 100 then
    raise exception 'name or state is missing or too long' using errcode = '22023';
  end if;
  if not exists (select 1 from auth.users u where u.id = p_user_id) then
    raise exception 'unknown user' using errcode = '22023';
  end if;
  if p_dob_declared is not null and p_dob_declared < date '1900-01-01' then
    raise exception 'date of birth is out of range' using errcode = '22023';
  end if;

  -- Outcomes the visitor can reach, returned with no write.
  if not app.is_adult(p_dob_declared, null::date) then
    return jsonb_build_object('status', 'not_adult');
  end if;

  select * into v_notice from app.consent_notices n where n.id = p_notice_id and n.tenant_id = v_tenant;
  if not found then
    raise exception 'unknown notice' using errcode = '22023';
  end if;
  -- Consent is only valid under the wording the person saw, and the wording on offer now is the newest one.
  if exists (select 1 from app.consent_notices n where n.tenant_id = v_tenant and n.language = v_notice.language and n.version > v_notice.version) then
    return jsonb_build_object('status', 'notice_changed');
  end if;
  select coalesce(array_agg(distinct x order by x), '{}') into v_purposes from unnest(coalesce(p_purposes, '{}')) x;
  foreach v_purpose in array v_purposes loop
    if not exists (select 1 from jsonb_array_elements(v_notice.body -> 'purposes') p where p ->> 'purpose' = v_purpose) then
      raise exception 'purpose is not listed in the notice' using errcode = '22023';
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

  -- H4: an account, a staff member, or a profile of someone's account already holds this person or this contact.
  if exists (select 1 from app.account_holders h where h.id = p_user_id)
     or exists (select 1 from app.staff_users s where s.id = p_user_id)
     or exists (
       select 1 from app.leads l join app.account_profile_links k on k.lead_id = l.id
       where l.tenant_id = v_tenant and l.deleted_at is null
         and ((v_has_phone and l.phone_bidx = p_phone_bidx) or (v_has_email and l.email_bidx = p_email_bidx))
     ) then
    return jsonb_build_object('status', 'taken');
  end if;

  begin
    insert into app.account_holders (id, tenant_id, name, kind, created_by)
    values (p_user_id, v_tenant, btrim(v_first || ' ' || coalesce(v_last, '')), 'self', p_user_id);
    insert into app.leads (id, tenant_id, first_name, last_name, phone_bidx, phone_masked, email_bidx, email_masked, state,
                           interested_programme_ids, source, dob_declared, verified_at, created_by)
    values (p_lead_id, v_tenant, v_first, v_last, p_phone_bidx, p_phone_masked, p_email_bidx, p_email_masked, nullif(btrim(p_state), ''),
            coalesce(p_programme_ids, '{}'), p_source, p_dob_declared, now(), p_user_id)
    returning enquiry_ref into v_ref;
    insert into app.lead_contact (lead_id, tenant_id, phone_enc, email_enc, created_by)
    values (p_lead_id, v_tenant, p_phone_enc, p_email_enc, p_user_id);
    insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view, can_pay, consent_giver, created_by)
    values (v_tenant, p_user_id, p_lead_id, 'self', true, true, true, true, p_user_id);
    foreach v_purpose in array v_purposes loop
      insert into app.consents (tenant_id, lead_id, purpose, given_at, notice_id, channel, given_by, given_by_relation, created_by)
      values (v_tenant, p_lead_id, v_purpose, now(), v_notice.id, p_source, p_user_id, 'self', p_user_id);
    end loop;
  exception when unique_violation then
    -- Two requests for the same person at once: the second sees the first's account.
    return jsonb_build_object('status', 'taken');
  end;
  return jsonb_build_object('status', 'created', 'enquiry_ref', v_ref, 'lead_id', p_lead_id);
end
$$;

create function api.svc_adult_enquiry(
  p_user_id uuid, p_lead_id uuid, p_first_name text, p_last_name text, p_state text, p_programme_ids uuid[],
  p_dob_declared date, p_source text, p_notice_id uuid, p_purposes text[],
  p_phone_bidx text, p_phone_masked text, p_phone_enc bytea, p_email_bidx text, p_email_masked text, p_email_enc bytea
)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select app.svc_adult_enquiry_impl(p_user_id, p_lead_id, p_first_name, p_last_name, p_state, p_programme_ids, p_dob_declared, p_source,
                                    p_notice_id, p_purposes, p_phone_bidx, p_phone_masked, p_phone_enc, p_email_bidx, p_email_masked, p_email_enc)
$$;

-- ---- the account holder's own enquiry --------------------------------------------------------------------------------
-- Runs under the caller's policies: an account holder reaches the profile they are linked to, and the consents on it.
-- Null for anyone with no profile.

create function api.my_enquiry()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_lead app.leads;
begin
  select l.* into v_lead
  from app.leads l
  join app.account_profile_links k on k.lead_id = l.id and k.account_holder_id = app.uid() and k.relation = 'self'
  order by l.created_at
  limit 1;
  if not found then
    return null;
  end if;
  return jsonb_build_object(
    'lead_id', v_lead.id, 'enquiry_ref', v_lead.enquiry_ref, 'first_name', v_lead.first_name,
    'contact_masked', coalesce(v_lead.phone_masked, v_lead.email_masked),
    'programmes', coalesce((
      select jsonb_agg(jsonb_build_object('slug', p.slug, 'name', jsonb_build_object('en', p.name, 'hi', coalesce(p.name_hi, p.name))) order by p.name)
      from app.programmes p where p.id = any (v_lead.interested_programme_ids)
    ), '[]'::jsonb),
    'consents', coalesce((
      select jsonb_agg(jsonb_build_object(
        'purpose', c.purpose, 'state', case when c.withdrawn_at is null then 'given' else 'withdrawn' end,
        'since', coalesce(c.given_at, c.withdrawn_at), 'notice_version', n.version,
        'label', (select jsonb_object_agg(x.language, (select q ->> 'label' from jsonb_array_elements(x.body -> 'purposes') q where q ->> 'purpose' = c.purpose))
                  from app.consent_notices x where x.tenant_id = n.tenant_id and x.version = n.version)
      ) order by c.purpose)
      from (select distinct on (c2.purpose) c2.* from app.consents c2 where c2.lead_id = v_lead.id order by c2.purpose, c2.seq desc) c
      join app.consent_notices n on n.id = c.notice_id
    ), '[]'::jsonb)
  );
end
$$;

-- ---- withdrawing a consent ---------------------------------------------------------------------------------------------
-- Withdrawing is as easy as giving (D4): one call by the person who gave it. A withdrawal is a new ledger row that names
-- the same notice version. A caller with no right to this profile is refused and the refusal is audited (returned, never
-- raised, so the audit row survives).

create function app.withdraw_consent_impl(p_lead_id uuid, p_purpose text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := app.uid();
  v_link app.account_profile_links;
  v_last app.consents;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select k.* into v_link from app.account_profile_links k
  where k.account_holder_id = v_uid and k.lead_id = p_lead_id and k.tenant_id = app.tenant_id() and k.consent_giver and k.can_view;
  if not found then
    perform app.audit_denied('consent_withdraw', 'not_permitted', 'consents', p_lead_id::text);
    return jsonb_build_object('status', 'denied');
  end if;
  select c.* into v_last from app.consents c
  where c.lead_id = p_lead_id and c.purpose = p_purpose and c.tenant_id = app.tenant_id()
  order by c.seq desc limit 1;
  if not found or v_last.withdrawn_at is not null then
    return jsonb_build_object('status', 'not_given');
  end if;
  insert into app.consents (tenant_id, lead_id, purpose, withdrawn_at, notice_id, channel, given_by, given_by_relation, created_by)
  values (v_last.tenant_id, p_lead_id, p_purpose, now(), v_last.notice_id, 'portal', v_uid, v_link.relation, v_uid);
  return jsonb_build_object('status', 'withdrawn', 'purpose', p_purpose);
end
$$;

create function api.withdraw_consent(p_lead_id uuid, p_purpose text)
returns jsonb
language sql
security definer
set search_path = ''
as $$ select app.withdraw_consent_impl(p_lead_id, p_purpose) $$;

-- ---- who may call what -------------------------------------------------------------------------------------------------

alter function api.svc_adult_enquiry(uuid, uuid, text, text, text, uuid[], date, text, uuid, text[], text, text, bytea, text, text, bytea) owner to app_owner;
alter function api.my_enquiry() owner to app_owner;
alter function api.withdraw_consent(uuid, text) owner to app_owner;

revoke all on function
  app.svc_adult_enquiry_impl(uuid, uuid, text, text, text, uuid[], date, text, uuid, text[], text, text, bytea, text, text, bytea),
  app.withdraw_consent_impl(uuid, text),
  api.svc_adult_enquiry(uuid, uuid, text, text, text, uuid[], date, text, uuid, text[], text, text, bytea, text, text, bytea),
  api.my_enquiry(), api.withdraw_consent(uuid, text)
  from public;
grant execute on function
  app.svc_adult_enquiry_impl(uuid, uuid, text, text, text, uuid[], date, text, uuid, text[], text, text, bytea, text, text, bytea),
  app.withdraw_consent_impl(uuid, text)
  to app_owner;
grant execute on function api.svc_adult_enquiry(uuid, uuid, text, text, text, uuid[], date, text, uuid, text[], text, text, bytea, text, text, bytea) to service_role;
grant execute on function api.my_enquiry(), api.withdraw_consent(uuid, text) to authenticated;
