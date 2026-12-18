-- OTP abuse limits (blueprint 1.1 bot protection, risk 10.8; R1-M5). All of this is local: the limits live in
-- Postgres and are exercised here with hashed identifiers and back-dated rows, no SMS gateway involved.
--   A. Per-identifier: cooldown, 5 an hour, 10 a day. Refused attempts leave no row.
--   B. Per-address: 30 an hour, 100 a day. A global cap on SMS a day.
--   C. The ticket: a send is allowed only against a request the gate let through, once.
--   D. Wrong codes: five failures lock the identifier, a right code does not unlock it, the window slides.
--   E. Purge, privileges and bad input.
begin;
select plan(56);

-- Call an api function as service_role. Returns the text of the first column or 'error:<sqlstate>'.
create function pg_temp.s(p_role text, p_stmt text) returns text
language plpgsql as $fn$
declare v text; st text;
begin
  begin
    execute format('set local role %I', p_role);
    execute p_stmt into v;
    reset role;
    return v;
  exception when others then
    get stacked diagnostics st = returned_sqlstate;
    reset role;
    return 'error:' || st;
  end;
end
$fn$;

create function pg_temp.gate(p_channel text, p_ident text, p_ip text) returns jsonb
language plpgsql as $fn$
declare v jsonb;
begin
  set local role service_role;
  begin
    select api.svc_otp_gate(p_channel, p_ident, p_ip) into v;
  exception when others then
    reset role;
    raise;
  end;
  reset role;
  return v;
end
$fn$;

-- Take every request row back in time, so a window slides without waiting.
create function pg_temp.age(p_interval interval) returns void
language sql as $fn$
  reset role; update app.otp_requests set requested_at = requested_at - p_interval
$fn$;

-- Ask the gate n times for one identifier, ageing the rows by p_step each time; returns how many were allowed.
create function pg_temp.burst(p_n integer, p_ident text, p_ip text, p_step interval) returns integer
language plpgsql as $fn$
declare v_ok integer := 0; i integer;
begin
  for i in 1..p_n loop
    if (pg_temp.gate('sms', p_ident, p_ip) ->> 'allowed')::boolean then v_ok := v_ok + 1; end if;
    reset role;
    update app.otp_requests set requested_at = requested_at - p_step;
  end loop;
  return v_ok;
end
$fn$;

-- The numbers, so a change to a limit is a visible change here too.
select is(app.otp_limits(),
  '{"ip_day": 100, "ip_hour": 30, "ticket_ttl_seconds": 120, "cooldown_seconds": 30, "lockout_minutes": 30, "sms_global_day": 2000, "identifier_day": 10, "identifier_hour": 5, "verify_window_minutes": 15, "verify_max_failures": 5}'::jsonb,
  'the limits are the documented ones');

-- A. One identifier.
select is(pg_temp.gate('sms', 'id-a', 'ip-a') ->> 'allowed', 'true', 'the first request is allowed');
select is(((pg_temp.gate('sms', 'id-a', 'ip-a') ->> 'ticket_id') is null), true, 'a refused request carries no ticket');
select is(pg_temp.gate('sms', 'id-a', 'ip-a') ->> 'reason', 'cooldown', 'an immediate second request is refused as cooldown');
select ok((pg_temp.gate('sms', 'id-a', 'ip-a') ->> 'retry_after_seconds')::int between 1 and 30, 'and says how long to wait');
select is((select count(*)::int from app.otp_requests where identifier_hash = 'id-a'), 1, 'refused attempts leave no row');
select is(pg_temp.age(interval '31 seconds') is null, true, 'time passes: 31 seconds');
select is(pg_temp.gate('sms', 'id-a', 'ip-a') ->> 'allowed', 'true', 'after the cooldown a request is allowed again');
-- Up to five an hour: two are in, three more fit.
select is(pg_temp.age(interval '31 seconds') is null, true, 'time passes: 31 seconds');
select is(pg_temp.burst(3, 'id-a', 'ip-a', interval '40 seconds'), 3, 'three more in the hour are allowed (five in all)');
select is(pg_temp.gate('sms', 'id-a', 'ip-a') ->> 'reason', 'identifier_limit', 'the sixth in an hour is refused');
select ok((pg_temp.gate('sms', 'id-a', 'ip-a') ->> 'retry_after_seconds')::int between 3000 and 3600, 'and told to wait until the oldest one is an hour old');
select is(pg_temp.age(interval '1 hour') is null, true, 'time passes: an hour');
select is(pg_temp.gate('sms', 'id-a', 'ip-a') ->> 'allowed', 'true', 'the hourly window slides: allowed again');
-- Ten a day: spread over more than an hour each so only the daily limit can bite.
delete from app.otp_requests;
select is(pg_temp.burst(10, 'id-d', 'ip-d', interval '61 minutes'), 10, 'ten requests an hour apart are allowed');
select is(pg_temp.gate('sms', 'id-d', 'ip-d') ->> 'reason', 'identifier_limit', 'the eleventh in a day is refused');
select ok((pg_temp.gate('sms', 'id-d', 'ip-d') ->> 'retry_after_seconds')::int > 3600, 'with more than an hour to wait');
select is(pg_temp.gate('sms', 'id-other', 'ip-other') ->> 'allowed', 'true', 'another identifier is not affected');

-- B. One address, and the SMS budget.
delete from app.otp_requests;
select is((select count(*)::int from (
  select pg_temp.gate('sms', 'person-' || g, 'ip-shared') ->> 'allowed' as a from generate_series(1, 30) g) t where a = 'true'), 30, 'thirty identifiers from one address are allowed in an hour');
select is(pg_temp.gate('sms', 'person-31', 'ip-shared') ->> 'reason', 'ip_limit', 'the thirty-first is refused by address');
select ok((pg_temp.gate('sms', 'person-31', 'ip-shared') ->> 'retry_after_seconds')::int between 1 and 3600, 'with a wait of at most an hour');
select is(pg_temp.gate('sms', 'person-31', 'ip-elsewhere') ->> 'allowed', 'true', 'another address is not affected');
-- 100 a day for an address: one per identifier, 14 minutes apart, so the hourly limit never bites.
delete from app.otp_requests;
select is((select sum(pg_temp.burst(1, 'day-' || g, 'ip-day', interval '14 minutes'))::int from generate_series(1, 100) g), 100, 'a hundred requests from one address spread over a day are allowed');
select is(pg_temp.gate('sms', 'day-101', 'ip-day') ->> 'reason', 'ip_limit', 'the hundred and first is refused');
-- The SMS budget for the whole college.
delete from app.otp_requests;
reset role;
insert into app.otp_requests (channel, identifier_hash, ip_hash) select 'sms', 'bulk-' || g, 'ip-bulk-' || (g % 400) from generate_series(1, 2000) g;
select is(pg_temp.gate('sms', 'one-more', 'ip-fresh') ->> 'reason', 'global_limit', 'once the day''s SMS budget is spent, no more SMS');
select is(pg_temp.gate('email', 'one-more@college', 'ip-fresh') ->> 'allowed', 'true', 'email is not part of the SMS budget');
delete from app.otp_requests;

-- C. The ticket.
select is(pg_temp.gate('sms', 'id-t', 'ip-t') ->> 'allowed', 'true', 'a request is let through');
select is(pg_temp.s('service_role', $$select api.svc_otp_consume('sms', 'id-t')::text$$), 'true', 'the send consumes it');
select is(pg_temp.s('service_role', $$select api.svc_otp_consume('sms', 'id-t')::text$$), 'false', 'a second send on the same request is refused');
select is(pg_temp.gate('sms', 'id-c', 'ip-c') ->> 'allowed', 'true', 'another request is let through');
select is(pg_temp.s('service_role', $$select api.svc_otp_consume('sms', 'never-asked')::text$$), 'false', 'a send for an identifier that never passed the gate is refused, whoever else has a ticket');
select is(pg_temp.s('service_role', $$select api.svc_otp_consume('email', 'id-c')::text$$), 'false', 'the channel must match');
select is(pg_temp.s('service_role', $$select api.svc_otp_consume('sms', 'id-c')::text$$), 'true', 'and the right one still works');
select is(pg_temp.age(interval '30 seconds') is null, true, 'time passes: 30 seconds');
select is(pg_temp.gate('sms', 'id-t', 'ip-t') ->> 'allowed', 'true', 'a new request after the cooldown');
select is(pg_temp.age(interval '121 seconds') is null, true, 'time passes: two minutes');
select is(pg_temp.s('service_role', $$select api.svc_otp_consume('sms', 'id-t')::text$$), 'false', 'a ticket older than its lifetime is refused');

-- D. Wrong codes.
select is(pg_temp.s('service_role', $$select api.svc_otp_verify_status('v-1')->>'locked'$$), 'false', 'a fresh identifier is not locked');
select is(pg_temp.s('service_role', $$select (api.svc_otp_record_verify('v-1', false)->>'locked') || (api.svc_otp_record_verify('v-1', false)->>'locked') || (api.svc_otp_record_verify('v-1', false)->>'locked') || (api.svc_otp_record_verify('v-1', false)->>'locked')$$), 'falsefalsefalsefalse', 'four wrong codes do not lock');
select is(pg_temp.s('service_role', $$select api.svc_otp_record_verify('v-1', false)->>'locked'$$), 'true', 'the fifth wrong code locks the identifier');
select ok((pg_temp.s('service_role', $$select api.svc_otp_verify_status('v-1')->>'retry_after_seconds'$$))::int between 1700 and 1800, 'for half an hour');
select is(pg_temp.s('service_role', $$select api.svc_otp_record_verify('v-1', true)->>'locked'$$), 'true', 'a right code does not unlock it');
select is(pg_temp.gate('sms', 'v-1', 'ip-v') ->> 'reason', 'locked', 'and a locked identifier cannot ask for a new code');
reset role;
update app.otp_lockouts set locked_until = now() - interval '1 second' where identifier_hash = 'v-1';
select is(pg_temp.s('service_role', $$select api.svc_otp_verify_status('v-1')->>'locked'$$), 'false', 'after half an hour it is free');
select is(pg_temp.gate('sms', 'v-1', 'ip-v') ->> 'allowed', 'true', 'and can ask for a code');
-- A right code clears the count; a quiet quarter hour forgets it.
select is(pg_temp.s('service_role', $$select (api.svc_otp_record_verify('v-2', false)->>'locked') || (api.svc_otp_record_verify('v-2', false)->>'locked') || (api.svc_otp_record_verify('v-2', false)->>'locked') || (api.svc_otp_record_verify('v-2', true)->>'locked') || (api.svc_otp_record_verify('v-2', false)->>'locked') || (api.svc_otp_record_verify('v-2', false)->>'locked') || (api.svc_otp_record_verify('v-2', false)->>'locked') || (api.svc_otp_record_verify('v-2', false)->>'locked')$$), 'falsefalsefalsefalsefalsefalsefalsefalse', 'a right code in between clears the count');
select is(pg_temp.s('service_role', $$select (api.svc_otp_record_verify('v-3', false)->>'locked') || (api.svc_otp_record_verify('v-3', false)->>'locked') || (api.svc_otp_record_verify('v-3', false)->>'locked') || (api.svc_otp_record_verify('v-3', false)->>'locked')$$), 'falsefalsefalsefalse', 'four wrong codes');
reset role;
update app.otp_lockouts set window_started_at = now() - interval '16 minutes' where identifier_hash = 'v-3';
select is(pg_temp.s('service_role', $$select api.svc_otp_record_verify('v-3', false)->>'locked'$$), 'false', 'a fifth after the quarter hour has passed starts a new count');

-- E. Purge, privileges, input.
delete from app.otp_requests;
insert into app.otp_requests (channel, identifier_hash, ip_hash, requested_at) values ('sms', 'old', 'ip', now() - interval '3 days'), ('sms', 'new', 'ip', now() - interval '1 hour');
insert into app.otp_lockouts (identifier_hash, failed_count, locked_until, updated_at) values
  ('stale-1', 0, now() - interval '2 days', now() - interval '2 days'), ('stale-2', 2, null, now() - interval '2 days'), ('fresh', 2, null, now());
select is(pg_temp.s('service_role', $$select api.svc_otp_purge()::text$$)::jsonb, '{"requests": 1, "lockouts": 2}'::jsonb, 'the purge removes old requests and spent lockouts');
select is((select string_agg(identifier_hash, ',') from app.otp_lockouts where identifier_hash in ('stale-1', 'stale-2', 'fresh')), 'fresh', 'and keeps the current count');
select is((select string_agg(identifier_hash, ',') from app.otp_requests), 'new', 'and keeps the recent request');
select is(pg_temp.s('authenticated', $$select api.svc_otp_gate('sms', 'x', 'y')::text$$), 'error:42501', 'a signed-in user cannot call the gate');
select is(pg_temp.s('anon', $$select api.svc_otp_gate('sms', 'x', 'y')::text$$), 'error:42501', 'nor can the public');
select is(pg_temp.s('service_role', $$select count(*)::text from app.otp_requests$$), 'error:42501', 'service_role cannot read the counters directly');
select is(pg_temp.s('service_role', $$select api.svc_otp_gate('sms', '', 'y')::text$$), 'error:22023', 'an empty identifier hash is refused');
select is(pg_temp.s('service_role', $$select api.svc_otp_gate('carrier-pigeon', 'x', 'y')::text$$), 'error:22023', 'an unknown channel is refused');

select * from finish();
rollback;
