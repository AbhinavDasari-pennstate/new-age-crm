-- R1-M10: the send guard, and the staff function that queues a templated message (blueprint 1.1, C-7, 7.22).
--
-- app.send_block_reason is the one decision every path reads. The staff queue asks it before a send is written; the job
-- cycle asks it again before a queued send leaves (so a withdrawal, a new minor-date or a template pulled in between stops
-- it); the cancel step asks it for every queued send. It returns null when the send may go, else a short code:
--   template_unavailable   no such template, or it is switched off
--   lead_unavailable       no such profile, or deleted, merged into another, or held for erasure
--   template_unregistered  an SMS template without its DLT id, header and class; a WhatsApp template Meta has not approved
--   no_contact             the profile has no number (SMS, WhatsApp) or no address (email)
--   marketing_blocked      the profile's marketing flag is on (an import that came without consent)
--   minor_marketing        a marketing template to a profile whose holder is under 18, whatever the ledger says
--   no_opt_in              nothing on the ledger for the consent this template needs
--   withdrawn              the latest ledger row for that consent is a withdrawal
--   no_opt_in_for_number   the consent was given for another number or address than the one the profile holds now
-- The consent ledger (R1-M6) is the source: the latest row per profile and purpose, by seq, decides.

create function app.send_block_reason(p_lead_id uuid, p_template_id uuid, p_now timestamptz default now())
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  t app.templates;
  l app.leads;
  c app.consents;
  v_bidx text;
  v_given_for text;
begin
  select * into t from app.templates x where x.id = p_template_id and x.tenant_id = app.tenant_id();
  if not found or not t.active then
    return 'template_unavailable';
  end if;
  select * into l from app.leads x where x.id = p_lead_id and x.tenant_id = app.tenant_id();
  if not found or l.deleted_at is not null or l.duplicate_of is not null or l.erasure_state <> 'none' then
    return 'lead_unavailable';
  end if;
  if not app.template_registered(t) then
    return 'template_unregistered';
  end if;
  v_bidx := case when t.channel = 'email' then l.email_bidx else l.phone_bidx end;
  if v_bidx is null then
    return 'no_contact';
  end if;
  if t.category = 'marketing' then
    if l.marketing_blocked then
      return 'marketing_blocked';
    end if;
    -- The age is read on the day of the send, in India.
    if not app.is_adult(l.dob_declared, l.dob_verified, (p_now at time zone 'Asia/Kolkata')::date) then
      return 'minor_marketing';
    end if;
  end if;
  select * into c from app.consents x
    where x.tenant_id = l.tenant_id and x.lead_id = l.id and x.purpose = t.consent_purpose
    order by x.seq desc limit 1;
  if not found then
    return 'no_opt_in';
  end if;
  if c.withdrawn_at is not null then
    return 'withdrawn';
  end if;
  -- A consent is for the number or the address it was given for. The ledger remembers both (consents_bind_contact).
  v_given_for := case when t.channel = 'email' then c.email_bidx else c.phone_bidx end;
  if v_given_for is distinct from v_bidx then
    return 'no_opt_in_for_number';
  end if;
  return null;
end
$$;

-- The write behind the queue. The row policy on message_sends says no to every role, so the one place that inserts is this
-- function, owned by the migration role, called after the api function has checked the caller.
create function app.queue_send_impl(p_lead_id uuid, p_template_id uuid, p_vars_enc bytea, p_var_count integer, p_scheduled_at timestamptz)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  t app.templates;
  l app.leads;
  v_id uuid;
begin
  select * into t from app.templates x where x.id = p_template_id and x.tenant_id = app.tenant_id();
  select * into l from app.leads x where x.id = p_lead_id and x.tenant_id = app.tenant_id();
  insert into app.message_sends (tenant_id, lead_id, channel, template_id, vars_enc, var_count, purpose, dest_bidx, scheduled_at, queued_by, created_by)
  values (t.tenant_id, l.id, t.channel, t.id, p_vars_enc, p_var_count, t.consent_purpose,
          case when t.channel = 'email' then l.email_bidx else l.phone_bidx end,
          coalesce(p_scheduled_at, now()), app.uid(), app.uid())
  returning id into v_id;
  return v_id;
end
$$;

-- Queue one templated message to one profile. Who may: whoever holds comm.send on that lead (a counsellor on their own, a team
-- leader on the team's, a tele-caller on their queue, the director on all), with the second factor. The values for the
-- template's variables arrive as ciphertext. A refusal is returned after its audit row is written, never raised.
create function api.queue_message(p_lead_id uuid, p_template_id uuid, p_vars_enc bytea, p_var_count integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_vars integer;
  v_code text;
  v_id uuid;
begin
  if app.mfa_ok() is not true then
    perform app.audit_denied('send', 'mfa_required', 'message_sends', p_lead_id::text);
    return jsonb_build_object('queued', false, 'code', 'mfa_required');
  end if;
  if not exists (select 1 from app.leads l where l.id = p_lead_id and l.deleted_at is null and l.duplicate_of is null
                 and app.can('comm.send', app.lead_row_scope(l.id, l.owner_id, l.team_id, l.stage, l.interested_programme_ids))) then
    perform app.audit_denied('send', 'no_access', 'message_sends', p_lead_id::text);
    return jsonb_build_object('queued', false, 'code', 'no_access');
  end if;
  select t.variable_count into v_vars from app.templates t where t.id = p_template_id;
  if found and (p_var_count is distinct from v_vars or (v_vars > 0 and (p_vars_enc is null or octet_length(p_vars_enc) = 0))) then
    return jsonb_build_object('queued', false, 'code', 'bad_variables');
  end if;
  v_code := app.send_block_reason(p_lead_id, p_template_id);
  if v_code is not null then
    perform app.audit_denied('send_refused', v_code, 'message_sends', p_lead_id::text);
    return jsonb_build_object('queued', false, 'code', v_code);
  end if;
  v_id := app.queue_send_impl(p_lead_id, p_template_id, p_vars_enc, p_var_count, null);
  return jsonb_build_object('queued', true, 'id', v_id);
end
$$;

revoke all on function app.send_block_reason(uuid, uuid, timestamptz), app.queue_send_impl(uuid, uuid, bytea, integer, timestamptz) from public;
grant execute on function app.send_block_reason(uuid, uuid, timestamptz), app.queue_send_impl(uuid, uuid, bytea, integer, timestamptz) to app_owner;
alter function api.queue_message(uuid, uuid, bytea, integer) owner to app_owner;
revoke all on function api.queue_message(uuid, uuid, bytea, integer) from public;
grant execute on function api.queue_message(uuid, uuid, bytea, integer) to authenticated;
