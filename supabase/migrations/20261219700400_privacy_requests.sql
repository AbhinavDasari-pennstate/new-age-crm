-- R1-M12: requests under the data-subject rights, and the way a person is identified (blueprint 2.3 privacy_requests, 7.30, 7.34, C-1).
--
--   Portal: an account holder asks about a profile they may view (correction, erasure, grievance, nomination), reads their requests,
--     sees what is held and downloads it (api.my_privacy_profiles, api.create_privacy_request, api.list_privacy_requests, api.privacy_export).
--   DPO: identifies a requester by enquiry reference plus a code sent to a contact on the profile (the web server sends and checks
--     the code; the three svc functions record the outcome), raises the request, applies a correction, answers, exports.
--
-- A wrong enquiry reference and code pair is refused and recorded as access_denied (kind privacy_identify). The record holds the
-- code of the refusal and who asked, never the reference that was typed: a mistyped reference may be someone else's number.

-- Does this staff member hold this permission at wide scope right now? (The caller is a service function; there is no token to ask.)
create function app.staff_holds_wide(p_user uuid, p_perm text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from app.staff_users su
    join app.memberships m on m.staff_user_id = su.id and m.tenant_id = su.tenant_id
    join app.role_permissions rp on rp.role_id = m.role_id
    join app.permissions p on p.id = rp.permission_id
    where su.id = p_user and su.status = 'active' and su.deleted_at is null and su.tenant_id = app.tenant_id()
      and p.code = p_perm and rp.scope in ('A', 'Y') and not rp.limited
      and m.revoked_at is null and m.valid_from <= now() and (m.valid_to is null or m.valid_to > now())
  )
$$;

-- ---- the portal -------------------------------------------------------------------------------------------------------------

-- The profiles an account holder may view, with what is held on each: the consents by purpose (latest row per purpose, with the notice's
-- label in both languages) and the requests made about it. Under the holder's own policies: a restricted profile is not listed, nor one a
-- parent no longer holds after the handover at 18 (the link no longer lets them view it).
-- A consent is shown as it stands: given, withdrawn, or superseded when the handover at 18 retired it (R1-M7; it is not in force, and the adult
-- has not given their own yet). 'given_by' is the relation of whoever gave it (parent, legal_guardian, self) and the label is the wording that
-- person saw: the parent section of the notice for a parent's consent.
create function api.my_privacy_profiles()
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(p.j order by p.created_at, p.id), '[]'::jsonb)
  from (
    select l.id, l.created_at, jsonb_build_object(
      'lead_id', l.id, 'enquiry_ref', l.enquiry_ref, 'first_name', l.first_name, 'relation', k.relation, 'can_withdraw', k.consent_giver,
      'contact_masked', coalesce(l.phone_masked, l.email_masked),
      'consents', coalesce((
        select jsonb_agg(jsonb_build_object(
          'purpose', c.purpose,
          'state', case when c.withdrawn_at is not null then 'withdrawn' when exists (select 1 from app.consent_supersessions s where s.consent_id = c.id) then 'superseded' else 'given' end,
          'since', coalesce(c.given_at, c.withdrawn_at), 'notice_version', n.version, 'given_by', c.given_by_relation,
          'superseded_at', (select s.superseded_at from app.consent_supersessions s where s.consent_id = c.id),
          'label', app.consent_labels(c.notice_id, c.purpose, c.given_by_relation)
        ) order by c.purpose)
        from (select distinct on (c2.purpose) c2.* from app.consents c2 where c2.lead_id = l.id order by c2.purpose, c2.seq desc) c
        join app.consent_notices n on n.id = c.notice_id
      ), '[]'::jsonb),
      'requests', coalesce((
        select jsonb_agg(jsonb_build_object('id', r.id, 'kind', r.kind, 'status', r.status, 'received_at', r.received_at, 'due_at', r.due_at, 'outcome', r.outcome) order by r.received_at desc)
        from app.privacy_requests r where r.lead_id = l.id and r.requester_id = app.uid()
      ), '[]'::jsonb)
    ) as j
    from app.leads l
    join app.account_profile_links k on k.lead_id = l.id and k.account_holder_id = app.uid() and k.can_view and k.tenant_id = app.tenant_id()
  ) p
$$;

-- A request from the portal. Erasure is raised here too, but it does nothing until the DPO takes it forward and a second person approves.
create function app.create_request_impl(
  p_lead uuid, p_kind text, p_requester uuid, p_raised_by text, p_method text, p_actor uuid, p_details bytea
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ref text;
  v_id uuid;
begin
  select l.enquiry_ref into v_ref from app.leads l where l.id = p_lead and l.tenant_id = app.tenant_id();
  if v_ref is null then
    return null;
  end if;
  insert into app.privacy_requests (tenant_id, kind, lead_id, enquiry_ref, requester_id, raised_by, verification_method, due_at, details_enc, created_by)
  values (app.tenant_id(), p_kind, p_lead, v_ref, p_requester, p_raised_by, p_method, now() + interval '90 days', p_details, p_actor)
  returning id into v_id;
  return v_id;
end
$$;

create function api.create_privacy_request(p_lead_id uuid, p_kind text, p_details_enc bytea default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_kind is null or p_kind not in ('correction', 'erasure', 'grievance', 'nomination') then
    return jsonb_build_object('created', false, 'code', 'bad_kind');
  end if;
  if app.uid() is null or app.is_staff() or not app.can('privacy.requests', app.lead_scope(p_lead_id), true) then
    perform app.audit_denied('privacy_request', 'no_access', 'privacy_requests', p_lead_id::text);
    return jsonb_build_object('created', false, 'code', 'no_access');
  end if;
  if p_details_enc is not null and octet_length(p_details_enc) > 16384 then
    return jsonb_build_object('created', false, 'code', 'too_long');
  end if;
  if exists (select 1 from app.privacy_requests r where r.lead_id = p_lead_id and r.requester_id = app.uid() and r.kind = p_kind and r.status in ('open', 'awaiting_second')) then
    return jsonb_build_object('created', false, 'code', 'already_open');
  end if;
  v_id := app.create_request_impl(p_lead_id, p_kind, app.uid(), 'portal', 'portal_session', app.uid(), p_details_enc);
  return jsonb_build_object('created', v_id is not null, 'request_id', v_id);
end
$$;

-- Requests. A holder gets their own; the DPO gets every request, with a second factor. The ones still waiting come first, the most urgent
-- first, then the closed ones newest first, so a short list never loses an old open request behind a pile of closed ones. p_id asks for
-- one request, whatever its age. Only the DPO is told whether a legal hold stands on the person. The text is ciphertext.
create function api.list_privacy_requests(p_status text default null, p_limit integer default 100, p_id uuid default null)
returns table (
  id uuid, kind text, lead_id uuid, enquiry_ref text, status text, raised_by text, verification_method text,
  received_at timestamptz, due_at timestamptz, outcome text, closed_at timestamptz, first_approved_at timestamptz,
  details_enc bytea, response_enc bytea, actions_taken jsonb, legal_hold boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select r.id, r.kind, r.lead_id, r.enquiry_ref, r.status, r.raised_by, r.verification_method,
         r.received_at, r.due_at, r.outcome, r.closed_at, r.first_approved_at, r.details_enc, r.response_enc, r.actions_taken,
         case when app.mfa_ok() and app.can_wide('privacy.requests') then app.privacy_family_held(r.lead_id) end
  from app.privacy_requests r
  where (p_status is null or r.status = p_status) and (p_id is null or r.id = p_id)
  order by (r.status in ('open', 'awaiting_second')) desc,
           case when r.status in ('open', 'awaiting_second') then r.due_at end,
           r.received_at desc, r.id
  limit least(greatest(coalesce(p_limit, 100), 0), 500)
$$;

-- ---- the DPO answers --------------------------------------------------------------------------------------------------------

create function app.respond_request_impl(p_request uuid, p_outcome text, p_response bytea)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v app.privacy_requests;
begin
  select * into v from app.privacy_requests where id = p_request and tenant_id = app.tenant_id() for update;
  if not found then
    return jsonb_build_object('responded', false, 'code', 'unknown_request');
  end if;
  if v.status <> 'open' then
    return jsonb_build_object('responded', false, 'code', 'not_open');
  end if;
  -- An erasure is closed by the two people (api.decide_erasure) or refused here, by the first of them.
  if v.kind = 'erasure' and p_outcome <> 'refused' then
    return jsonb_build_object('responded', false, 'code', 'erasure_needs_two');
  end if;
  update app.privacy_requests
     set status = case when kind = 'erasure' then 'rejected' else 'completed' end, outcome = p_outcome, response_enc = p_response,
         closed_at = now(), closed_by = app.uid(), updated_at = now()
   where id = p_request;
  return jsonb_build_object('responded', true, 'request_id', p_request, 'outcome', p_outcome);
end
$$;

create function api.respond_privacy_request(p_request_id uuid, p_outcome text, p_response_enc bytea default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if app.mfa_ok() is not true or not app.can_wide('privacy.requests') then
    perform app.audit_denied('privacy_respond', case when app.mfa_ok() is not true then 'mfa_required' else 'not_permitted' end, 'privacy_requests', p_request_id::text);
    return jsonb_build_object('responded', false, 'code', 'not_permitted');
  end if;
  -- 'corrected' is not a reply: only api.apply_correction writes it, with the change it describes.
  if p_outcome is null or p_outcome not in ('fulfilled', 'not_corrected', 'recorded', 'resolved', 'refused') then
    return jsonb_build_object('responded', false, 'code', 'bad_outcome');
  end if;
  return app.respond_request_impl(p_request_id, p_outcome, p_response_enc);
end
$$;

-- Correct what the person says is wrong, on the profile of the request, and close it. Name, state and city only: the contact has its
-- own way in (api.update_lead_contact, by staff who may edit the lead) and the date of birth is never changed here.
create function app.apply_correction_impl(p_request uuid, p_fields jsonb, p_response bytea)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v app.privacy_requests;
  f jsonb := coalesce(p_fields, '{}'::jsonb);
  v_names text[];
  v_n integer;
begin
  select * into v from app.privacy_requests where id = p_request and tenant_id = app.tenant_id() and kind = 'correction' for update;
  if not found then
    return jsonb_build_object('corrected', false, 'code', 'unknown_request');
  end if;
  if v.status <> 'open' then
    return jsonb_build_object('corrected', false, 'code', 'not_open');
  end if;
  select coalesce(array_agg(k order by k), '{}') into v_names from jsonb_object_keys(f) k;
  if cardinality(v_names) = 0 or exists (select 1 from unnest(v_names) k where k not in ('first_name', 'last_name', 'state', 'city')) then
    return jsonb_build_object('corrected', false, 'code', 'bad_fields');
  end if;
  update app.leads l set
    first_name = case when f ? 'first_name' then nullif(btrim(f ->> 'first_name'), '') else l.first_name end,
    last_name = case when f ? 'last_name' then nullif(btrim(f ->> 'last_name'), '') else l.last_name end,
    state = case when f ? 'state' then nullif(btrim(f ->> 'state'), '') else l.state end,
    city = case when f ? 'city' then nullif(btrim(f ->> 'city'), '') else l.city end,
    updated_at = now()
  where l.id = v.lead_id and l.tenant_id = app.tenant_id() and l.erasure_state = 'none';
  get diagnostics v_n = row_count;
  if v_n = 0 then
    return jsonb_build_object('corrected', false, 'code', 'unknown_profile');
  end if;
  update app.privacy_requests
     set status = 'completed', outcome = 'corrected', response_enc = p_response, closed_at = now(), closed_by = app.uid(),
         actions_taken = to_jsonb(array_append(v_names, 'corrected')), updated_at = now()
   where id = p_request;
  return jsonb_build_object('corrected', true, 'request_id', p_request, 'fields', to_jsonb(v_names));
end
$$;

create function api.apply_correction(p_request_id uuid, p_fields jsonb, p_response_enc bytea default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if app.mfa_ok() is not true or not app.can_wide('privacy.requests') then
    perform app.audit_denied('privacy_respond', case when app.mfa_ok() is not true then 'mfa_required' else 'not_permitted' end, 'privacy_requests', p_request_id::text);
    return jsonb_build_object('corrected', false, 'code', 'not_permitted');
  end if;
  return app.apply_correction_impl(p_request_id, p_fields, p_response_enc);
end
$$;

-- ---- access: what we hold, as a file ---------------------------------------------------------------------------------------

-- The rows about one person: the profile and every profile merged into it, and nothing of any other profile, whoever else is linked to
-- the same account. P2 only (the sensitive part is P3 and is not in R1's export); the contact is the masked copy, which is what the
-- person is shown anyway. Notes and follow-up notes are ciphertext the web server opens.
create function app.privacy_export_rows(p_lead uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with fam as (select unnest(app.privacy_family(p_lead)) as id)
  select jsonb_build_object(
    'enquiry_ref', (select l.enquiry_ref from app.leads l where l.id = p_lead and l.tenant_id = app.tenant_id()),
    'profiles', coalesce((
      select jsonb_agg(jsonb_build_object(
        'enquiry_ref', l.enquiry_ref, 'first_name', l.first_name, 'last_name', l.last_name, 'dob_declared', l.dob_declared,
        'state', l.state, 'city', l.city, 'source', l.source, 'campaign', l.campaign, 'stage', l.stage, 'created_at', l.created_at,
        'phone_masked', l.phone_masked, 'email_masked', l.email_masked,
        'programmes', coalesce((select jsonb_agg(p.name order by p.name) from app.programmes p where p.id = any (l.interested_programme_ids)), '[]'::jsonb)
      ) order by l.created_at, l.id)
      from app.leads l where l.id in (select id from fam) and l.tenant_id = app.tenant_id()
    ), '[]'::jsonb),
    'consents', coalesce((
      select jsonb_agg(jsonb_build_object(
        'enquiry_ref', (select l.enquiry_ref from app.leads l where l.id = c.lead_id), 'purpose', c.purpose,
        'state', case when c.withdrawn_at is not null then 'withdrawn' when s.consent_id is not null then 'retired' else 'given' end,
        'at', coalesce(c.given_at, c.withdrawn_at), 'channel', c.channel, 'notice_version', n.version,
        -- Who gave it, as a relation, never the account; and when the handover at 18 retired it (it is the parent's word, not the adult's).
        'given_by', c.given_by_relation, 'retired_at', s.superseded_at
      ) order by c.seq)
      from app.consents c join app.consent_notices n on n.id = c.notice_id
      left join app.consent_supersessions s on s.consent_id = c.id
      where c.lead_id in (select id from fam) and c.tenant_id = app.tenant_id()
    ), '[]'::jsonb),
    'timeline', coalesce((
      select jsonb_agg(jsonb_build_object(
        'subject_id', i.lead_id, 'kind', i.kind, 'direction', i.direction, 'outcome', i.outcome, 'duration_seconds', i.duration_seconds,
        'occurred_at', i.occurred_at, 'body_enc', encode(i.body_enc, 'base64')
      ) order by i.occurred_at, i.id)
      from app.interactions i where i.lead_id in (select id from fam) and i.tenant_id = app.tenant_id()
    ), '[]'::jsonb),
    'follow_ups', coalesce((
      select jsonb_agg(jsonb_build_object('subject_id', t.lead_id, 'due_at', t.due_at, 'status', t.status, 'completed_at', t.completed_at, 'note_enc', encode(t.note_enc, 'base64')) order by t.due_at, t.id)
      from app.tasks t where t.lead_id in (select id from fam) and t.tenant_id = app.tenant_id()
    ), '[]'::jsonb),
    'requests', coalesce((
      select jsonb_agg(jsonb_build_object('kind', r.kind, 'status', r.status, 'received_at', r.received_at, 'due_at', r.due_at, 'outcome', r.outcome, 'closed_at', r.closed_at) order by r.received_at, r.id)
      from app.privacy_requests r where r.lead_id in (select id from fam) and r.tenant_id = app.tenant_id()
    ), '[]'::jsonb)
  )
$$;

-- Records that an export was made: for a holder, a request that opens and closes now (the access right is met in the same breath);
-- for the DPO, a note on the request they were answering. Returns nothing the caller does not already hold.
create function app.export_note_impl(p_lead uuid, p_request uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_request is not null then
    update app.privacy_requests set actions_taken = actions_taken || '"export_generated"'::jsonb, updated_at = now() where id = p_request and tenant_id = app.tenant_id();
    return;
  end if;
  v_id := app.create_request_impl(p_lead, 'access', app.uid(), 'portal', 'portal_session', app.uid(), null);
  update app.privacy_requests
     set status = 'completed', outcome = 'fulfilled', closed_at = now(), closed_by = app.uid(), actions_taken = '["export_generated"]'::jsonb, updated_at = now()
   where id = v_id;
end
$$;

create function api.privacy_export(p_lead_id uuid, p_request_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_by text;
  v_out jsonb;
  v_req app.privacy_requests;
begin
  if app.uid() is not null and not app.is_staff() and app.can('privacy.consent_manage', app.lead_scope(p_lead_id), true) then
    v_by := 'portal';
  elsif app.uid() is not null and app.is_staff() and app.mfa_ok() is true and app.can_wide('privacy.requests') and p_request_id is not null then
    -- The DPO exports what an open access request of that profile asks for, and nothing without one.
    select * into v_req from app.privacy_requests r where r.id = p_request_id and r.tenant_id = app.tenant_id();
    if found and v_req.kind = 'access' and v_req.status = 'open' and v_req.lead_id = p_lead_id and app.lead_scope(p_lead_id) is not null then
      v_by := 'dpo';
    end if;
  end if;
  if v_by is null then
    perform app.audit_denied('privacy_export', 'no_access', 'leads', p_lead_id::text);
    return jsonb_build_object('granted', false, 'code', 'no_access');
  end if;
  v_out := app.privacy_export_rows(p_lead_id);
  perform app.export_note_impl(p_lead_id, case when v_by = 'dpo' then p_request_id end);
  perform app.audit_event('privileged_read', 'leads', p_lead_id::text, array['first_name', 'last_name', 'dob_declared', 'state', 'city', 'phone_masked', 'email_masked'], null,
    jsonb_build_object('kind', 'access_export', 'by', v_by, 'consents', jsonb_array_length(v_out -> 'consents'), 'timeline', jsonb_array_length(v_out -> 'timeline')));
  return jsonb_build_object('granted', true, 'code', 'ok', 'data', v_out);
end
$$;

-- ---- identification, by the web server ----------------------------------------------------------------------------------------

-- The profile a reference names, if it is live and not restricted. The migration role reads it: the caller is a service function with
-- no token, so the policies on the table would show it nothing.
create function app.privacy_lead_by_ref(p_ref text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select l.id from app.leads l
  where l.tenant_id = app.tenant_id() and l.enquiry_ref = p_ref and l.erasure_state = 'none' and l.duplicate_of is null and l.deleted_at is null
$$;

-- The ciphertext of the contacts on a profile, so the server can send a code to one of them. Service role only, and only for a staff member
-- who holds the DPO's permission: the web server names who is asking, and the database checks, so a session that is not the DPO's cannot
-- have a code sent to a person's phone. A refusal is an access_denied row and answers with code not_permitted. A profile that does not
-- exist, or is restricted, answers as a profile that does not exist. Every read is a privileged_read row naming who asked.
create function app.svc_privacy_contact_impl(p_actor uuid, p_ref text)
returns table (profile_found boolean, lead_id uuid, phone_enc bytea, email_enc bytea, code text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  perform set_config('app.job', 'privacy_identify', true);
  if p_actor is null or not app.staff_holds_wide(p_actor, 'privacy.requests') then
    perform app.audit_denied('privacy_identify', 'not_permitted', null, null, '{}', jsonb_build_object('by', p_actor));
    return query select false, null::uuid, null::bytea, null::bytea, 'not_permitted'::text;
    return;
  end if;
  v_id := app.privacy_lead_by_ref(p_ref);
  if v_id is null then
    return query select false, null::uuid, null::bytea, null::bytea, 'unknown'::text;
    return;
  end if;
  perform app.audit_event('privileged_read', 'lead_contact', v_id::text, array['phone_enc', 'email_enc'], null, jsonb_build_object('kind', 'privacy_identify', 'by', p_actor));
  return query select true, v_id, c.phone_enc, c.email_enc, 'ok'::text from app.lead_contact c where c.lead_id = v_id and c.tenant_id = app.tenant_id();
  if not found then
    return query select true, v_id, null::bytea, null::bytea, 'ok'::text;
  end if;
end
$$;

create function api.svc_privacy_contact(p_actor uuid, p_enquiry_ref text)
returns table (profile_found boolean, lead_id uuid, phone_enc bytea, email_enc bytea, code text)
language sql
security definer
set search_path = ''
as $$ select * from app.svc_privacy_contact_impl(p_actor, p_enquiry_ref) $$;

-- The outcome of the check the server made: the code the person read out was right for the reference, or it was not. A wrong pair is
-- refused, and recorded without the reference.
create function api.svc_privacy_identify(p_actor uuid, p_enquiry_ref text, p_verified boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  perform set_config('app.job', 'privacy_identify', true);
  if p_actor is null or not app.staff_holds_wide(p_actor, 'privacy.requests') then
    perform app.audit_denied('privacy_identify', 'not_permitted', null, null, '{}', jsonb_build_object('by', p_actor));
    return jsonb_build_object('identified', false, 'code', 'not_permitted');
  end if;
  v_id := app.privacy_lead_by_ref(p_enquiry_ref);
  if p_verified is not true or v_id is null then
    perform app.audit_denied('privacy_identify', 'wrong_pair', null, null, '{}', jsonb_build_object('by', p_actor));
    return jsonb_build_object('identified', false, 'code', 'wrong_pair');
  end if;
  return jsonb_build_object('identified', true, 'lead_id', v_id, 'enquiry_ref', p_enquiry_ref);
end
$$;

-- The DPO raises a request for the person they identified. Service role only: the evidence of identification is the server's, not a claim
-- a token can make.
create function api.svc_create_privacy_request(p_actor uuid, p_lead_id uuid, p_kind text, p_details_enc bytea default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  perform set_config('app.job', 'privacy_identify', true);
  if p_actor is null or not app.staff_holds_wide(p_actor, 'privacy.requests') then
    perform app.audit_denied('privacy_request', 'not_permitted', 'privacy_requests', p_lead_id::text, '{}', jsonb_build_object('by', p_actor));
    return jsonb_build_object('created', false, 'code', 'not_permitted');
  end if;
  if p_kind is null or p_kind not in ('access', 'correction', 'erasure', 'grievance', 'nomination') then
    return jsonb_build_object('created', false, 'code', 'bad_kind');
  end if;
  if p_details_enc is not null and octet_length(p_details_enc) > 16384 then
    return jsonb_build_object('created', false, 'code', 'too_long');
  end if;
  if app.lead_scope(p_lead_id) is null then
    return jsonb_build_object('created', false, 'code', 'unknown_profile');
  end if;
  v_id := app.create_request_impl(p_lead_id, p_kind, null, 'dpo', 'enquiry_ref_otp', p_actor, p_details_enc);
  return jsonb_build_object('created', v_id is not null, 'request_id', v_id);
end
$$;

-- ---- ownership and grants -----------------------------------------------------------------------------------------------------

alter function api.my_privacy_profiles() owner to app_owner;
alter function api.create_privacy_request(uuid, text, bytea) owner to app_owner;
alter function api.list_privacy_requests(text, integer, uuid) owner to app_owner;
alter function api.respond_privacy_request(uuid, text, bytea) owner to app_owner;
alter function api.apply_correction(uuid, jsonb, bytea) owner to app_owner;
alter function api.privacy_export(uuid, uuid) owner to app_owner;
alter function api.svc_privacy_contact(uuid, text) owner to app_owner;
alter function api.svc_privacy_identify(uuid, text, boolean) owner to app_owner;
alter function api.svc_create_privacy_request(uuid, uuid, text, bytea) owner to app_owner;
revoke all on function api.my_privacy_profiles(), api.create_privacy_request(uuid, text, bytea), api.list_privacy_requests(text, integer, uuid),
  api.respond_privacy_request(uuid, text, bytea), api.apply_correction(uuid, jsonb, bytea), api.privacy_export(uuid, uuid),
  api.svc_privacy_contact(uuid, text), api.svc_privacy_identify(uuid, text, boolean), api.svc_create_privacy_request(uuid, uuid, text, bytea) from public, anon, authenticated;
grant execute on function api.my_privacy_profiles(), api.create_privacy_request(uuid, text, bytea), api.list_privacy_requests(text, integer, uuid),
  api.respond_privacy_request(uuid, text, bytea), api.apply_correction(uuid, jsonb, bytea), api.privacy_export(uuid, uuid) to authenticated;
grant execute on function api.svc_privacy_contact(uuid, text), api.svc_privacy_identify(uuid, text, boolean), api.svc_create_privacy_request(uuid, uuid, text, bytea) to service_role;

revoke all on function app.privacy_lead_by_ref(text), app.staff_holds_wide(uuid, text), app.create_request_impl(uuid, text, uuid, text, text, uuid, bytea), app.respond_request_impl(uuid, text, bytea),
  app.apply_correction_impl(uuid, jsonb, bytea), app.privacy_export_rows(uuid), app.export_note_impl(uuid, uuid), app.svc_privacy_contact_impl(uuid, text) from public;
grant execute on function app.privacy_lead_by_ref(text), app.staff_holds_wide(uuid, text), app.create_request_impl(uuid, text, uuid, text, text, uuid, bytea), app.respond_request_impl(uuid, text, bytea),
  app.apply_correction_impl(uuid, jsonb, bytea), app.privacy_export_rows(uuid), app.export_note_impl(uuid, uuid), app.svc_privacy_contact_impl(uuid, text) to app_owner;
