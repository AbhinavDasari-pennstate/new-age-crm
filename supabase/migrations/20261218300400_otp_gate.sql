-- R1-M5: OTP abuse limits, in Postgres (blueprint 1.1 bot protection, risk 10.8).
--
-- The web app asks api.svc_otp_gate before it lets Supabase Auth send any code. The gate counts requests
-- per identifier (a keyed hash of the phone or email) and per address (a keyed hash of the caller's IP),
-- applies a cooldown, hourly and daily limits and a daily SMS budget, and records only the requests it lets
-- through. A let-through request is a ticket: the Send SMS hook asks api.svc_otp_consume before it hands a
-- message to the gateway, so a request that goes straight to Supabase Auth, skipping the app, finds no
-- ticket and sends nothing. Wrong codes are counted separately and lock the identifier.
--
-- These functions are callable by service_role only (the web server and the hook), never by a browser
-- token. They hold hashes, never a phone, an email or an address.
--
-- Residual risk, stated in the runbook: Supabase Auth's own verify endpoint is reachable directly, so
-- brute force against a code there is limited only by Supabase Auth's own rate limits, which the runbook
-- sets as low as the plan allows.

-- The numbers. Pilot defaults of this milestone; tune here, nowhere else. The unit tests of the TypeScript
-- fake read the same table from packages/core/src/auth/otp-policy.ts and a test pins the two together.
create function app.otp_limits()
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'cooldown_seconds', 30,
    'identifier_hour', 5,
    'identifier_day', 10,
    'ip_hour', 30,
    'ip_day', 100,
    'sms_global_day', 2000,
    'ticket_ttl_seconds', 120,
    'verify_max_failures', 5,
    'verify_window_minutes', 15,
    'lockout_minutes', 30
  )
$$;

-- How many seconds until one more request fits, or null when it fits now. p_kind: identifier, ip or channel.
create function app.otp_wait(p_kind text, p_key text, p_window interval, p_limit integer)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select case when count(*) >= p_limit
              then greatest(1, ceil(extract(epoch from (min(r.requested_at) + p_window - now())))::integer) end
  from (
    select q.requested_at
    from app.otp_requests q
    where q.requested_at > now() - p_window
      and case p_kind when 'identifier' then q.identifier_hash when 'ip' then q.ip_hash else q.channel end = p_key
    order by q.requested_at desc
    limit p_limit
  ) r
$$;

create function app.otp_refusal(p_reason text, p_seconds integer)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object('allowed', false, 'reason', p_reason, 'retry_after_seconds', greatest(1, p_seconds))
$$;

create function app.otp_gate(p_channel text, p_identifier_hash text, p_ip_hash text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lim jsonb := app.otp_limits();
  v_locked timestamptz;
  v_last timestamptz;
  v_wait integer;
  v_id uuid;
begin
  if p_channel is null or p_channel not in ('sms', 'email', 'whatsapp') then
    raise exception 'unknown channel' using errcode = '22023';
  end if;
  if coalesce(p_identifier_hash, '') = '' or coalesce(p_ip_hash, '') = '' then
    raise exception 'identifier and address hashes are required' using errcode = '22023';
  end if;

  -- One decision at a time per identifier and per address, so two requests at once cannot both slip under a limit.
  -- Identifier first, address second, always in that order.
  perform pg_advisory_xact_lock(hashtextextended('otp-id:' || p_identifier_hash, 0));
  perform pg_advisory_xact_lock(hashtextextended('otp-ip:' || p_ip_hash, 0));

  select l.locked_until into v_locked from app.otp_lockouts l where l.identifier_hash = p_identifier_hash;
  if v_locked is not null and v_locked > now() then
    return app.otp_refusal('locked', ceil(extract(epoch from (v_locked - now())))::integer);
  end if;

  select max(q.requested_at) into v_last from app.otp_requests q where q.identifier_hash = p_identifier_hash;
  if v_last is not null and v_last > now() - make_interval(secs => (v_lim ->> 'cooldown_seconds')::integer) then
    return app.otp_refusal('cooldown', ceil(extract(epoch from (v_last + make_interval(secs => (v_lim ->> 'cooldown_seconds')::integer) - now())))::integer);
  end if;

  v_wait := app.otp_wait('identifier', p_identifier_hash, interval '1 hour', (v_lim ->> 'identifier_hour')::integer);
  if v_wait is not null then return app.otp_refusal('identifier_limit', v_wait); end if;
  v_wait := app.otp_wait('identifier', p_identifier_hash, interval '1 day', (v_lim ->> 'identifier_day')::integer);
  if v_wait is not null then return app.otp_refusal('identifier_limit', v_wait); end if;
  v_wait := app.otp_wait('ip', p_ip_hash, interval '1 hour', (v_lim ->> 'ip_hour')::integer);
  if v_wait is not null then return app.otp_refusal('ip_limit', v_wait); end if;
  v_wait := app.otp_wait('ip', p_ip_hash, interval '1 day', (v_lim ->> 'ip_day')::integer);
  if v_wait is not null then return app.otp_refusal('ip_limit', v_wait); end if;
  if p_channel = 'sms' then
    v_wait := app.otp_wait('channel', 'sms', interval '1 day', (v_lim ->> 'sms_global_day')::integer);
    if v_wait is not null then return app.otp_refusal('global_limit', v_wait); end if;
  end if;

  insert into app.otp_requests (channel, identifier_hash, ip_hash) values (p_channel, p_identifier_hash, p_ip_hash) returning id into v_id;
  return jsonb_build_object('allowed', true, 'ticket_id', v_id);
end
$$;

-- The send step: true once per let-through request, within the ticket's lifetime.
create function app.otp_consume(p_channel text, p_identifier_hash text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n integer;
begin
  if coalesce(p_identifier_hash, '') = '' then
    raise exception 'identifier hash is required' using errcode = '22023';
  end if;
  update app.otp_requests set consumed_at = now()
  where id = (
    select q.id from app.otp_requests q
    where q.channel = p_channel and q.identifier_hash = p_identifier_hash and q.consumed_at is null
      and q.requested_at > now() - make_interval(secs => (app.otp_limits() ->> 'ticket_ttl_seconds')::integer)
    order by q.requested_at desc
    limit 1
    for update skip locked
  );
  get diagnostics v_n = row_count;
  return v_n > 0;
end
$$;

create function app.otp_verify_status(p_identifier_hash text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case when l.locked_until is not null and l.locked_until > now()
              then jsonb_build_object('locked', true, 'retry_after_seconds', greatest(1, ceil(extract(epoch from (l.locked_until - now())))::integer))
              else jsonb_build_object('locked', false) end
  from (select 1) one
  left join app.otp_lockouts l on l.identifier_hash = p_identifier_hash
$$;

-- Count one code attempt. A right code clears the count, but never lifts a lock: while locked, nothing changes.
create function app.otp_record_verify(p_identifier_hash text, p_success boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lim jsonb := app.otp_limits();
  v_row app.otp_lockouts;
begin
  if coalesce(p_identifier_hash, '') = '' then
    raise exception 'identifier hash is required' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('otp-id:' || p_identifier_hash, 0));

  select * into v_row from app.otp_lockouts l where l.identifier_hash = p_identifier_hash for update;
  if found and v_row.locked_until is not null and v_row.locked_until > now() then
    return app.otp_verify_status(p_identifier_hash);
  end if;

  if coalesce(p_success, false) then
    delete from app.otp_lockouts where identifier_hash = p_identifier_hash;
    return jsonb_build_object('locked', false);
  end if;

  if not found then
    insert into app.otp_lockouts (identifier_hash, failed_count, window_started_at) values (p_identifier_hash, 1, now()) returning * into v_row;
  elsif v_row.window_started_at < now() - make_interval(mins => (v_lim ->> 'verify_window_minutes')::integer) then
    update app.otp_lockouts set failed_count = 1, window_started_at = now(), locked_until = null, updated_at = now()
      where id = v_row.id returning * into v_row;
  else
    update app.otp_lockouts set failed_count = failed_count + 1, locked_until = null, updated_at = now()
      where id = v_row.id returning * into v_row;
  end if;

  if v_row.failed_count >= (v_lim ->> 'verify_max_failures')::integer then
    update app.otp_lockouts
      set locked_until = now() + make_interval(mins => (v_lim ->> 'lockout_minutes')::integer), failed_count = 0, window_started_at = now(), updated_at = now()
      where id = v_row.id;
  end if;
  return app.otp_verify_status(p_identifier_hash);
end
$$;

-- Old counters. The longest window is a day; two days are kept so a late look at an incident still has the evidence.
create function app.otp_purge()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_requests integer;
  v_lockouts integer;
begin
  delete from app.otp_requests where requested_at < now() - interval '2 days';
  get diagnostics v_requests = row_count;
  delete from app.otp_lockouts where coalesce(locked_until, updated_at) < now() - interval '1 day';
  get diagnostics v_lockouts = row_count;
  return jsonb_build_object('requests', v_requests, 'lockouts', v_lockouts);
end
$$;

-- The exposed side: service_role only.
create function api.svc_otp_gate(p_channel text, p_identifier_hash text, p_ip_hash text)
returns jsonb
language sql
security definer
set search_path = ''
as $$ select app.otp_gate(p_channel, p_identifier_hash, p_ip_hash) $$;

create function api.svc_otp_consume(p_channel text, p_identifier_hash text)
returns boolean
language sql
security definer
set search_path = ''
as $$ select app.otp_consume(p_channel, p_identifier_hash) $$;

create function api.svc_otp_verify_status(p_identifier_hash text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$ select app.otp_verify_status(p_identifier_hash) $$;

create function api.svc_otp_record_verify(p_identifier_hash text, p_success boolean)
returns jsonb
language sql
security definer
set search_path = ''
as $$ select app.otp_record_verify(p_identifier_hash, p_success) $$;

create function api.svc_otp_purge()
returns jsonb
language sql
security definer
set search_path = ''
as $$ select app.otp_purge() $$;

revoke all on function
  app.otp_limits(), app.otp_wait(text, text, interval, integer), app.otp_refusal(text, integer),
  app.otp_gate(text, text, text), app.otp_consume(text, text), app.otp_verify_status(text),
  app.otp_record_verify(text, boolean), app.otp_purge()
  from public;
grant execute on function
  app.otp_limits(), app.otp_wait(text, text, interval, integer), app.otp_refusal(text, integer),
  app.otp_gate(text, text, text), app.otp_consume(text, text), app.otp_verify_status(text),
  app.otp_record_verify(text, boolean), app.otp_purge()
  to app_owner;

alter function api.svc_otp_gate(text, text, text) owner to app_owner;
alter function api.svc_otp_consume(text, text) owner to app_owner;
alter function api.svc_otp_verify_status(text) owner to app_owner;
alter function api.svc_otp_record_verify(text, boolean) owner to app_owner;
alter function api.svc_otp_purge() owner to app_owner;

revoke all on function
  api.svc_otp_gate(text, text, text), api.svc_otp_consume(text, text), api.svc_otp_verify_status(text),
  api.svc_otp_record_verify(text, boolean), api.svc_otp_purge()
  from public, anon, authenticated;
grant execute on function
  api.svc_otp_gate(text, text, text), api.svc_otp_consume(text, text), api.svc_otp_verify_status(text),
  api.svc_otp_record_verify(text, boolean), api.svc_otp_purge()
  to service_role;
