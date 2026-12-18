-- R1-M4: reveal (blueprint 4.4 "R", 4.5 item 6). Contact details are stored encrypted (lead_contact.*_enc) and
-- masked in the lead list. A person who needs one number or address asks for it here, with a reason:
--   api.reveal(field, subject_id, reason)  ->  (granted, code, ciphertext)
-- The database never holds a key and never decrypts: it checks the right, the scope, the reason and the daily
-- limit, writes the audit row, and hands back the ciphertext. The server decrypts it with the college's KMS key
-- (packages/core/src/crypto), so a stolen dump or a stolen database login yields nothing readable.
--
-- A refusal is returned with a code, never raised, because an exception would roll its audit row back (see the
-- convention in 20261218200200_audit_triggers.sql). The HTTP layer turns a refusal into a 403, or a 429 for
-- rate_limited.

-- A refusal: one access_denied row naming the kind of access, the code and what was asked for. It never keeps
-- anything the caller typed (a reason, a field name), which can hold personal data.
create function app.audit_denied(
  p_kind text,
  p_code text,
  p_table text default null,
  p_row_id text default null,
  p_fields text[] default '{}',
  p_extra jsonb default '{}'::jsonb
)
returns bigint
language sql
security definer
set search_path = ''
as $$
  select app.audit_event(
    'access_denied', p_table, p_row_id, p_fields, null,
    jsonb_build_object('kind', p_kind, 'code', p_code) || coalesce(p_extra, '{}'::jsonb)
  )
$$;

-- The most reveals one person gets in a rolling 24 hours (blueprint 4.5 item 6).
create function app.reveal_daily_limit()
returns integer
language sql
immutable
set search_path = ''
as $$ select 30 $$;

create function app.reveal(p_field text, p_subject uuid, p_reason text)
returns table (granted boolean, code text, ciphertext bytea)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_col text := case p_field when 'phone' then 'phone_enc' when 'email' then 'email_enc' when 'alt_phone' then 'alt_phone_enc' end;
  v_uid uuid := app.uid();
  v_reason text := btrim(p_reason);
  v_limit integer := app.reveal_daily_limit();
  v_value bytea;
  v_used integer;
  v_row text := p_subject::text;
begin
  -- Cheap checks first, none of them touch a lead.
  if v_col is null then
    perform app.audit_denied('reveal', 'unknown_field');
    return query select false, 'unknown_field'::text, null::bytea;
    return;
  end if;
  if v_uid is null or not app.can_wide('pii.reveal_with_reason') then
    perform app.audit_denied('reveal', 'not_permitted', 'lead_contact', v_row, array[v_col]);
    return query select false, 'not_permitted'::text, null::bytea;
    return;
  end if;
  -- mfa_ok() is null for a staff member whose token has no aal claim: that is not a pass.
  if app.mfa_ok() is not true then
    perform app.audit_denied('reveal', 'mfa_required', 'lead_contact', v_row, array[v_col]);
    return query select false, 'mfa_required'::text, null::bytea;
    return;
  end if;
  -- The right to reveal is not the right to read every lead: the lead must be inside the caller's lead.read scope.
  -- A lead that does not exist gets the same answer as one out of scope.
  if not app.can('lead.read', app.lead_scope(p_subject)) then
    perform app.audit_denied('reveal', 'no_access', 'lead_contact', v_row, array[v_col]);
    return query select false, 'no_access'::text, null::bytea;
    return;
  end if;
  if v_reason is null or char_length(v_reason) < 8 or char_length(p_reason) > 500 then
    perform app.audit_denied('reveal', 'reason_required', 'lead_contact', v_row, array[v_col]);
    return query select false, 'reason_required'::text, null::bytea;
    return;
  end if;

  -- Nothing stored is nothing to reveal: not a refusal, not recorded, not counted against the limit.
  execute format('select %I from app.lead_contact where lead_id = $1 and tenant_id = $2', v_col)
    into v_value using p_subject, app.tenant_id();
  if v_value is null then
    return query select false, 'no_value'::text, null::bytea;
    return;
  end if;

  -- One person's reveals are counted one at a time: the lock is held to the end of the transaction, which also
  -- holds the audit row of this reveal, so two parallel requests cannot both take the 30th place.
  perform pg_advisory_xact_lock(hashtextextended('newage.reveal:' || v_uid::text, 0));
  select count(*) into v_used
  from app.audit_log a
  where a.actor_id = v_uid and a.action = 'reveal' and a.at > clock_timestamp() - interval '24 hours';
  if v_used >= v_limit then
    perform app.audit_denied('reveal', 'rate_limited', 'lead_contact', v_row, array[v_col], jsonb_build_object('limit', v_limit));
    -- One alert per person per window, not one per refused try.
    if not exists (
      select 1 from app.audit_log a
      where a.actor_id = v_uid and a.action = 'alert' and a.detail ->> 'kind' = 'reveal_limit'
        and a.at > clock_timestamp() - interval '24 hours'
    ) then
      perform app.audit_event('alert', null, null, '{}', null, jsonb_build_object('kind', 'reveal_limit', 'limit', v_limit));
    end if;
    return query select false, 'rate_limited'::text, null::bytea;
    return;
  end if;

  perform app.audit_event('reveal', 'lead_contact', v_row, array[v_col], v_reason, jsonb_build_object('field', p_field));
  return query select true, 'ok'::text, v_value;
end
$$;

create function api.reveal(p_field text, p_subject_id uuid, p_reason text)
returns table (granted boolean, code text, ciphertext bytea)
language sql
security definer
set search_path = ''
as $$
  select r.granted, r.code, r.ciphertext from app.reveal(p_field, p_subject_id, p_reason) r
$$;

alter function api.reveal(text, uuid, text) owner to app_owner;
revoke all on function app.audit_denied(text, text, text, text, text[], jsonb), app.reveal_daily_limit(), app.reveal(text, uuid, text) from public;
grant execute on function app.audit_denied(text, text, text, text, text[], jsonb), app.reveal_daily_limit(), app.reveal(text, uuid, text) to app_owner;
revoke all on function api.reveal(text, uuid, text) from public;
grant execute on function api.reveal(text, uuid, text) to authenticated;
