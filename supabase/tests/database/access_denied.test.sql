-- access_denied and privileged_read events (blueprint 4.5 item 10): a refused reveal, a refused read or export, a 403 at
-- the HTTP layer and a refused transition each write one access_denied row; a single-record P3 read, an export, a
-- break-glass read and a service-role job each write one privileged_read row. Nothing a caller typed, and no value,
-- goes into either.
begin;
select plan(72);

-- Run one statement that yields a single value, as `p_role` with a JWT. Nothing is undone: the audit rows are the point.
-- A statement that fails returns 'error:<sqlstate>'.
create function pg_temp.call(p_role text, p_sub uuid, p_aal text, p_sql text) returns text
language plpgsql as $fn$
declare v text; v_state text;
begin
  perform set_config('request.jwt.claims', jsonb_strip_nulls(jsonb_build_object('role', p_role, 'sub', p_sub, 'aal', p_aal))::text, true);
  begin
    execute format('set local role %I', p_role);
    execute p_sql into v;
    reset role;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate;
    reset role;
    perform set_config('request.jwt.claims', '', true);
    return 'error:' || v_state;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v;
end
$fn$;
create function pg_temp.n_rows(p_action text) returns bigint language sql as $$ select count(*) from app.audit_log where action = p_action $$;

insert into auth.users (id, email) values
  ('44444444-4444-4444-8444-000000000001', 'dir@denied.invalid'),
  ('44444444-4444-4444-8444-000000000002', 'adm@denied.invalid'),
  ('44444444-4444-4444-8444-000000000003', 'tl@denied.invalid'),
  ('44444444-4444-4444-8444-000000000004', 'cns@denied.invalid'),
  ('55555555-5555-4555-8555-000000000001', 'apl@denied.invalid');
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
insert into app.teams (id, tenant_id, name) values
  ('22222222-2222-4222-8222-000000000001', '11111111-1111-4111-8111-000000000001', 'Team A'),
  ('22222222-2222-4222-8222-000000000002', '11111111-1111-4111-8111-000000000001', 'Team B');
insert into app.staff_users (id, tenant_id, name) values
  ('44444444-4444-4444-8444-000000000001', '11111111-1111-4111-8111-000000000001', 'Dir'),
  ('44444444-4444-4444-8444-000000000002', '11111111-1111-4111-8111-000000000001', 'Adm'),
  ('44444444-4444-4444-8444-000000000003', '11111111-1111-4111-8111-000000000001', 'Tl'),
  ('44444444-4444-4444-8444-000000000004', '11111111-1111-4111-8111-000000000001', 'Cns');
insert into app.memberships (tenant_id, staff_user_id, role_id, team_id)
select '11111111-1111-4111-8111-000000000001', v.sid::uuid, (select id from app.roles where code = v.role), v.team::uuid
from (values
  ('44444444-4444-4444-8444-000000000001', 'DIR', null),
  ('44444444-4444-4444-8444-000000000002', 'ADM', null),
  ('44444444-4444-4444-8444-000000000003', 'TL', '22222222-2222-4222-8222-000000000001'),
  ('44444444-4444-4444-8444-000000000004', 'CNS', '22222222-2222-4222-8222-000000000001')
) as v(sid, role, team);
insert into app.account_holders (id, tenant_id, kind) values ('55555555-5555-4555-8555-000000000001', '11111111-1111-4111-8111-000000000001', 'self');
-- Lead 1 and 3 are in team A (the counsellor owns lead 1), lead 2 is in team B.
insert into app.leads (id, tenant_id, enquiry_ref, owner_id, team_id, phone_masked) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'NA-27-DEN001', '44444444-4444-4444-8444-000000000004', '22222222-2222-4222-8222-000000000001', '98xxxxxx01'),
  ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000001', 'NA-27-DEN002', null, '22222222-2222-4222-8222-000000000002', '98xxxxxx02'),
  ('77777777-7777-4777-8777-000000000003', '11111111-1111-4111-8111-000000000001', 'NA-27-DEN003', null, '22222222-2222-4222-8222-000000000001', '98xxxxxx03');
insert into app.lead_contact (lead_id, tenant_id, phone_enc) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', decode('a1b2c3d4e5f60718', 'hex'));
insert into app.lead_sensitive (lead_id, tenant_id, category_declared, pwd_flag, family_income_band) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'zzcategoryzz', true, 'zzbandzz'),
  ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000001', 'general', false, null);
insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view)
  values ('11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000001', '77777777-7777-4777-8777-000000000001', 'self', true, true);

-- ---- a refused reveal -----------------------------------------------------------------------------------------------
create temp table mark as select pg_temp.n_rows('access_denied') as denied, pg_temp.n_rows('privileged_read') as priv;
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000004', 'aal2', $$select granted::text || ':' || code from api.reveal('phone', '77777777-7777-4777-8777-000000000001', 'counsellor asks for the number')$$), 'false:not_permitted', 'a counsellor asking for a reveal is refused');
select is(pg_temp.n_rows('access_denied') - (select denied from mark), 1::bigint, 'the refused reveal wrote one access_denied row');
select is((select detail ->> 'kind' || '/' || (detail ->> 'code') || '/' || actor_id::text from app.audit_log where action = 'access_denied' order by id desc limit 1), 'reveal/not_permitted/44444444-4444-4444-8444-000000000004', 'naming the kind, the code and who asked');
select is(pg_temp.n_rows('privileged_read') - (select priv from mark), 0::bigint, 'and no privileged_read row');

-- ---- a refused read of the P3 record ---------------------------------------------------------------------------------
update mark set denied = pg_temp.n_rows('access_denied'), priv = pg_temp.n_rows('privileged_read');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000004', 'aal2', $$select (api.get_lead_sensitive('77777777-7777-4777-8777-000000000001') ->> 'code')$$), 'no_access', 'a counsellor reading a lead''s sensitive record is refused');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', 'aal1', $$select (api.get_lead_sensitive('77777777-7777-4777-8777-000000000001') ->> 'code')$$), 'no_access', 'the director without a second factor is refused');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.get_lead_sensitive('77777777-7777-4777-8777-0000000000ff') ->> 'code')$$), 'no_access', 'a lead that does not exist gets the same answer');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.get_lead_sensitive('77777777-7777-4777-8777-000000000001') ->> 'code')$$), 'no_access', 'the administrator, who holds no sensitive-view right, is refused');
select is(pg_temp.n_rows('access_denied') - (select denied from mark), 4::bigint, 'four refused reads, four access_denied rows');
select is(pg_temp.n_rows('privileged_read') - (select priv from mark), 0::bigint, 'and none of them is a privileged read');
select is((select detail::text from app.audit_log where action = 'access_denied' order by id desc limit 1), '{"code": "no_access", "kind": "sensitive_read"}', 'the row holds the kind and code only');

-- ---- a P3 single-record read ------------------------------------------------------------------------------------------
update mark set denied = pg_temp.n_rows('access_denied'), priv = pg_temp.n_rows('privileged_read');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.get_lead_sensitive('77777777-7777-4777-8777-000000000001') -> 'data' ->> 'category_declared')$$), 'zzcategoryzz', 'the director at aal2 reads the sensitive record');
select is(pg_temp.n_rows('privileged_read') - (select priv from mark), 1::bigint, 'the read wrote one privileged_read row');
select is(
  (select actor_id::text || '|' || table_name || '|' || row_id || '|' || (detail ->> 'kind') || '|' || array_to_string(fields, ',') from app.audit_log where action = 'privileged_read' order by id desc limit 1),
  '44444444-4444-4444-8444-000000000001|lead_sensitive|77777777-7777-4777-8777-000000000001|single_record|category_declared,family_income_band,pwd_flag',
  'it names who, which record and which columns'
);
select is((select count(*) from app.audit_log a where a::text ilike '%zzcategoryzz%' or a::text ilike '%zzbandzz%'), 0::bigint, 'and holds none of the values');
select is(pg_temp.n_rows('access_denied') - (select denied from mark), 0::bigint, 'a permitted read is not an access_denied');
select is(pg_temp.call('authenticated', '55555555-5555-4555-8555-000000000001', null, $$select (api.get_lead_sensitive('77777777-7777-4777-8777-000000000001') ->> 'code')$$), 'ok', 'the applicant reads their own sensitive record');
select is(pg_temp.n_rows('privileged_read') - (select priv from mark), 2::bigint, 'and that read is recorded too');
select is(pg_temp.call('anon', null, null, $$select api.get_lead_sensitive('77777777-7777-4777-8777-000000000001')::text$$), 'error:42501', 'the anon role cannot call it at all');

-- ---- an export --------------------------------------------------------------------------------------------------------
update mark set denied = pg_temp.n_rows('access_denied'), priv = pg_temp.n_rows('privileged_read');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', 'aal2', $$select jsonb_array_length(api.export_leads_masked() -> 'rows')::text$$), '3', 'the director exports all three leads');
select is(pg_temp.n_rows('privileged_read') - (select priv from mark), 1::bigint, 'the export wrote one privileged_read row');
select is(
  (select actor_id::text || '|' || table_name || '|' || (detail ->> 'kind') || '|' || (detail ->> 'rows') from app.audit_log where action = 'privileged_read' order by id desc limit 1),
  '44444444-4444-4444-8444-000000000001|leads|export|3', 'it says how many rows left'
);
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000003', 'aal2', $$select jsonb_array_length(api.export_leads_masked() -> 'rows')::text$$), '2', 'a team leader exports their own team only');
select is((select detail ->> 'rows' from app.audit_log where action = 'privileged_read' order by id desc limit 1), '2', 'and the row count says two');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000003', 'aal2', $$select (api.export_leads_masked() -> 'rows' -> 0 ->> 'phone_masked')$$), '98xxxxxx01', 'the file carries the masked phone');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000003', 'aal2', $$select (api.export_leads_masked() -> 'rows' -> 0)::text ~* '(_enc|_bidx|dob|income|category)' $$), 'false', 'and no encrypted, hashed or sensitive column');
select is(pg_temp.n_rows('privileged_read') - (select priv from mark), 4::bigint, 'four exports so far, four privileged_read rows (the director once, the team leader three times)');
-- The right to export is checked row by row on its own scope, not borrowed from the right to read: narrow the team
-- leader's export right to own leads and the team's rows stay home even though the team leader can still read them.
update app.role_permissions set scope = 'O'
  where role_id = (select id from app.roles where code = 'TL') and permission_id = (select id from app.permissions where code = 'lead.export_masked');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000003', 'aal2', $$select jsonb_array_length(api.export_leads_masked() -> 'rows')::text$$), '0', 'a team leader whose export right covers only own leads exports none of the team');
update app.role_permissions set scope = 'T'
  where role_id = (select id from app.roles where code = 'TL') and permission_id = (select id from app.permissions where code = 'lead.export_masked');
update mark set denied = pg_temp.n_rows('access_denied'), priv = pg_temp.n_rows('privileged_read');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000004', 'aal2', $$select (api.export_leads_masked() ->> 'code')$$), 'not_permitted', 'a counsellor cannot export');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', 'aal1', $$select (api.export_leads_masked() ->> 'code')$$), 'mfa_required', 'the director without a second factor cannot export');
select is(pg_temp.call('authenticated', '55555555-5555-4555-8555-000000000001', null, $$select (api.export_leads_masked() ->> 'code')$$), 'not_permitted', 'an applicant cannot export');
select is(pg_temp.n_rows('access_denied') - (select denied from mark), 3::bigint, 'three refused exports, three access_denied rows');
select is(pg_temp.n_rows('privileged_read') - (select priv from mark), 0::bigint, 'and no privileged_read row for them');
select is((select detail::text from app.audit_log where action = 'access_denied' order by id desc limit 1), '{"code": "not_permitted", "kind": "export"}', 'the refusal names the kind and code only');

-- ---- a service-role job and break-glass --------------------------------------------------------------------------------
update mark set priv = pg_temp.n_rows('privileged_read');
select is(pg_temp.call('service_role', null, null, $$select api.record_privileged_read('service_job', 'nightly-report', 'leads', 120)::text is not null$$), 'true', 'a service-role job records its read');
select is(
  (select actor_kind || '|' || actor_label || '|' || (detail ->> 'kind') || '|' || (detail ->> 'rows') from app.audit_log where action = 'privileged_read' order by id desc limit 1),
  'system|system:nightly-report|service_job|120', 'as system:<job> with the row count');
select is(pg_temp.call('service_role', null, null, $$select api.record_privileged_read('break_glass', 'dba-ana', 'lead_contact', 1)::text$$), 'error:22023', 'break-glass without a reason is refused');
select is(pg_temp.call('service_role', null, null, $$select api.record_privileged_read('break_glass', 'dba-ana', 'lead_contact', 1, 'incident 42: restoring a lead by hand')::text is not null$$), 'true', 'break-glass with a reason is recorded');
select is((select reason from app.audit_log where action = 'privileged_read' order by id desc limit 1), 'incident 42: restoring a lead by hand', 'with the reason on the row');
select is(pg_temp.call('service_role', null, null, $$select api.record_privileged_read('export', 'x', 'leads', 1)::text$$), 'error:22023', 'an unknown kind is refused');
select is(pg_temp.call('service_role', null, null, $$select api.record_privileged_read('service_job', 'Bad Name; drop', 'leads', 1)::text$$), 'error:22023', 'a job name that is not a plain slug is refused');
select is(pg_temp.n_rows('privileged_read') - (select priv from mark), 2::bigint, 'two rows written, the refusals wrote none');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', 'aal2', $$select api.record_privileged_read('service_job', 'nightly-report', 'leads', 1)::text$$), 'error:42501', 'a signed-in user cannot record a service read');
select is(pg_temp.call('anon', null, null, $$select api.record_privileged_read('service_job', 'nightly-report', 'leads', 1)::text$$), 'error:42501', 'the anon role cannot either');

-- ---- a 401 or 403 at the HTTP layer -------------------------------------------------------------------------------------
update mark set denied = pg_temp.n_rows('access_denied');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000004', 'aal2', $$select api.log_access_denied('/rpc/audit_ship_batch', 403, 'POST')::text$$), 'true', 'the layer reports a 403 for a signed-in user');
select is(pg_temp.n_rows('access_denied') - (select denied from mark), 1::bigint, 'it wrote one access_denied row');
select is(
  (select actor_id::text || '|' || (detail ->> 'kind') || '|' || (detail ->> 'code') || '|' || (detail ->> 'route') || '|' || (detail ->> 'method') from app.audit_log where action = 'access_denied' order by id desc limit 1),
  '44444444-4444-4444-8444-000000000004|http|403|/rpc/audit_ship_batch|POST', 'naming the user, the status, the route pattern and the method');
select is(pg_temp.call('anon', null, null, $$select api.log_access_denied('/rpc/list_leads', 401, 'GET')::text$$), 'true', 'a 401 with no valid token is reported by the anon role');
select is((select actor_kind || '|' || actor_label from app.audit_log where action = 'access_denied' order by id desc limit 1), 'user|anonymous', 'and recorded as an anonymous request');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000004', 'aal2', $$select api.log_access_denied('/rpc/x', 404, 'GET')::text$$), 'false', 'a status that is not 401 or 403 is not recorded');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000004', 'aal2', $$select api.log_access_denied('/rpc/list_leads?phone=9876543210', 403, 'GET')::text$$), 'false', 'a route with a query string, which could carry a phone number, is not recorded');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000004', 'aal2', $$select api.log_access_denied('/leads/77777777-7777-4777-8777-000000000001 9876543210', 403, 'GET')::text$$), 'false', 'nor a route with spaces or an id and a number');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000004', 'aal2', $$select api.log_access_denied('/rpc/x', 403, 'TRACE')::text$$), 'false', 'nor an unknown method');
select is((select count(*) from app.audit_log a where a::text like '%9876543210%'), 0::bigint, 'nothing typed into a rejected route reached the log');
select is(pg_temp.n_rows('access_denied') - (select denied from mark), 2::bigint, 'two reports recorded in all');

-- A caller cannot fill the log: 20 a minute for the anonymous role, 60 for a person, one alert an hour past that.
create function pg_temp.flood(p_role text, p_sub uuid, p_n integer) returns integer language plpgsql as $fn$
declare i integer; ok integer := 0;
begin
  for i in 1..p_n loop
    if pg_temp.call(p_role, p_sub, 'aal2', $$select api.log_access_denied('/rpc/list_leads', 403, 'GET')::text$$) = 'true' then ok := ok + 1; end if;
  end loop;
  return ok;
end
$fn$;
select is(pg_temp.flood('anon', null, 30), 19, 'of 30 anonymous reports, 19 more are recorded after the one above: 20 in the minute');
select is((select count(*) from app.audit_log where action = 'alert' and detail ->> 'kind' = 'access_denied_flood' and actor_label = 'anonymous'), 1::bigint, 'and one alert says the anonymous role is flooding');
select is(pg_temp.flood('authenticated', '44444444-4444-4444-8444-000000000003', 70), 60, 'of 70 reports by one user, 60 are recorded: 60 in the minute');
select is((select count(*) from app.audit_log where action = 'alert' and detail ->> 'kind' = 'access_denied_flood' and actor_id = '44444444-4444-4444-8444-000000000003'), 1::bigint, 'and one alert names the user');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', 'aal2', $$select api.log_access_denied('/rpc/x', 403, 'GET')::text$$), 'true', 'another user is not affected');

-- ---- reading the log -----------------------------------------------------------------------------------------------------
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', 'aal2', $$select (count(*) > 100)::text from api.list_audit(500)$$), 'true', 'the director at aal2 lists the log');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', 'aal2', $$select count(*)::text from api.list_audit(500, null, 'reveal')$$), '0', 'it can be filtered by action');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', 'aal1', $$select count(*)::text from api.list_audit(500)$$), '0', 'at aal1 the log is empty to the director');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000004', 'aal2', $$select count(*)::text from api.list_audit(500)$$), '0', 'a counsellor sees nothing');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000003', 'aal2', $$select count(*)::text from api.list_audit(500)$$), '0', 'a team leader sees nothing');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', 'aal2', $$select (count(*) = 5)::text from api.list_audit(5)$$), 'true', 'the limit is honoured');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', 'aal2', $$select pg_get_function_result('api.list_audit(integer,bigint,text)'::regprocedure) !~ '(user_agent|hash)'$$), 'true', 'the listing leaves out the user agent and the hashes');

-- ---- the convention, enforced -------------------------------------------------------------------------------------------
-- No transition (a stage change, an approval) exists in R1, so there is nothing to refuse yet. When one arrives it
-- must return its refusal after writing the row, and this test says so for every api function that has a refusal path.
select is_empty(
  $$ select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'api' and p.prosrc ~ '''granted'', false' and p.prosrc !~ 'audit_denied' $$,
  'every api function that can return a refusal writes an access_denied row first'
);
select is_empty(
  $$ select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'api' and p.prosrc ~ 'privileged_read' and p.proname not in ('get_lead_sensitive', 'export_leads_masked', 'record_privileged_read', 'privacy_export', 'get_applicant_sensitive', 'get_my_application', 'list_applications', 'application_counts', 'accessibility_support', 'merit_inputs', 'merit_list', 'open_document', 'scrutiny_application', 'score_candidates') $$,
  'only the fourteen known api functions write privileged_read rows (R1-M12 added the person''s own export, R2-M1 the applicant''s sensitive record, R2-M2 the person''s own application, the category filter of the staff list and its counts, the accessibility flag, R2-M4 a document''s file, R2-M5 an application under scrutiny, R2-M8 the score file''s candidates, what the merit engine is given and a merit list)'
);
select is_empty(
  $$ select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'api' and p.prosrc ~* 'lead_sensitive' and p.proname <> 'get_lead_sensitive' $$,
  'get_lead_sensitive is the only api function that reads lead_sensitive'
);
select is_empty(
  $$ select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'api' and p.proname = 'get_lead_sensitive' and p.prosrc !~ 'privileged_read' $$,
  'and it writes a privileged_read row'
);
select is_empty(
  $$ select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'api' and p.prosrc ~* 'lead_contact' $$,
  'no api function reads lead_contact: the only way to a contact value is api.reveal'
);

select * from finish();
rollback;
