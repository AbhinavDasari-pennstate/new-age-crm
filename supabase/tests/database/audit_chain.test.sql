-- The audit log (blueprint 2.3 audit_log, 4.5 item 10): every write on an R1 table adds a row, nobody can
-- change or delete a row, and editing history makes app.verify_audit_chain() fail.
begin;
select plan(76);

-- Run one statement as `p_role` with a JWT for p_sub at p_aal. A select returns its row count, a write the rows it
-- touched, a refused statement its SQLSTATE. Nothing it does is kept.
create function pg_temp.run(p_role text, p_sub uuid, p_aal text, p_stmt text) returns text
language plpgsql as $fn$
declare v_n bigint; v_state text; v_msg text;
begin
  perform set_config('request.jwt.claims', jsonb_strip_nulls(jsonb_build_object('role', 'authenticated', 'sub', p_sub, 'aal', p_aal))::text, true);
  begin
    execute format('set local role %I', p_role);
    if p_stmt ilike 'select%' then
      execute 'select count(*) from (' || p_stmt || ') s' into v_n;
    else
      execute p_stmt;
      get diagnostics v_n = row_count;
    end if;
    raise exception '__undo__';
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
    if v_msg is distinct from '__undo__' then
      perform set_config('request.jwt.claims', '', true);
      return 'error:' || v_state;
    end if;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v_n::text;
end
$fn$;

-- One college, a director, an administrator, a counsellor and an applicant.
insert into auth.users (id, email) values
  ('44444444-4444-4444-8444-000000000001', 'director@audit.invalid'),
  ('44444444-4444-4444-8444-000000000002', 'admin@audit.invalid'),
  ('44444444-4444-4444-8444-000000000003', 'counsellor@audit.invalid'),
  ('44444444-4444-4444-8444-000000000004', 'new-staff@audit.invalid'),
  ('55555555-5555-4555-8555-000000000001', 'applicant@audit.invalid');
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
insert into app.staff_users (id, tenant_id, name) values
  ('44444444-4444-4444-8444-000000000001', '11111111-1111-4111-8111-000000000001', 'Director'),
  ('44444444-4444-4444-8444-000000000002', '11111111-1111-4111-8111-000000000001', 'Administrator'),
  ('44444444-4444-4444-8444-000000000003', '11111111-1111-4111-8111-000000000001', 'Counsellor');
insert into app.memberships (tenant_id, staff_user_id, role_id) values
  ('11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000001', (select id from app.roles where code = 'DIR')),
  ('11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000002', (select id from app.roles where code = 'ADM')),
  ('11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000003', (select id from app.roles where code = 'CNS'));
insert into app.leads (id, tenant_id, enquiry_ref, first_name, phone_masked, owner_id) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'NA-27-AUD001', 'Zebra', '98xxxxxx01', '44444444-4444-4444-8444-000000000003');

-- ---- 1. Every write on an R1 table adds one row -------------------------------------------------------------------
-- One insert, one update and one delete for each of the 17 tables of the access model, run as the migration role.
-- The function returns the ones that did not add exactly one audit row.
create function pg_temp.unaudited_writes() returns setof text language plpgsql as $fn$
declare
  v_table text; v_action text; v_stmt text; v_before bigint; v_after bigint;
begin
  for v_table, v_action, v_stmt in
    select t, a, s from (values
      (1, 'tenants', 'insert', $$insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000002', 'College Two')$$),
      (2, 'tenants', 'update', $$update app.tenants set name = 'College Two B' where id = '11111111-1111-4111-8111-000000000002'$$),
      (3, 'settings', 'update', $$update app.settings set updated_at = now()$$),
      (4, 'settings', 'delete', $$delete from app.settings$$),
      (5, 'settings', 'insert', $$insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001')$$),
      (6, 'campuses', 'insert', $$insert into app.campuses (id, tenant_id, name) values ('c1111111-1111-4111-8111-000000000001', '11111111-1111-4111-8111-000000000001', 'Main')$$),
      (7, 'campuses', 'update', $$update app.campuses set name = 'Main B' where id = 'c1111111-1111-4111-8111-000000000001'$$),
      (8, 'departments', 'insert', $$insert into app.departments (id, tenant_id, name) values ('d1111111-1111-4111-8111-000000000001', '11111111-1111-4111-8111-000000000001', 'Computing')$$),
      (9, 'departments', 'update', $$update app.departments set name = 'Computing B' where id = 'd1111111-1111-4111-8111-000000000001'$$),
      (10, 'programmes', 'insert', $$insert into app.programmes (id, tenant_id, name, level) values ('31111111-1111-4111-8111-000000000001', '11111111-1111-4111-8111-000000000001', 'BSc', 'UG')$$),
      (11, 'programmes', 'update', $$update app.programmes set name = 'BSc B' where id = '31111111-1111-4111-8111-000000000001'$$),
      (12, 'intakes', 'insert', $$insert into app.intakes (id, tenant_id, academic_year) values ('e1111111-1111-4111-8111-000000000001', '11111111-1111-4111-8111-000000000001', '2027-28')$$),
      (13, 'intakes', 'update', $$update app.intakes set academic_year = '2028-29' where id = 'e1111111-1111-4111-8111-000000000001'$$),
      (14, 'teams', 'insert', $$insert into app.teams (id, tenant_id, name) values ('21111111-1111-4111-8111-000000000001', '11111111-1111-4111-8111-000000000001', 'Team A')$$),
      (15, 'teams', 'update', $$update app.teams set name = 'Team A B' where id = '21111111-1111-4111-8111-000000000001'$$),
      (16, 'roles', 'insert', $$insert into app.roles (code, name, kind) values ('ZZ1', 'Test role', 'staff')$$),
      (17, 'permissions', 'insert', $$insert into app.permissions (code) values ('zz.test')$$),
      (18, 'role_permissions', 'insert', $$insert into app.role_permissions (role_id, permission_id, scope) values ((select id from app.roles where code = 'ZZ1'), (select id from app.permissions where code = 'zz.test'), 'A')$$),
      (19, 'role_permissions', 'update', $$update app.role_permissions set scope = 'T' where role_id = (select id from app.roles where code = 'ZZ1')$$),
      (20, 'role_permissions', 'delete', $$delete from app.role_permissions where role_id = (select id from app.roles where code = 'ZZ1')$$),
      (21, 'roles', 'update', $$update app.roles set name = 'Test role B' where code = 'ZZ1'$$),
      (22, 'roles', 'delete', $$delete from app.roles where code = 'ZZ1'$$),
      (23, 'permissions', 'update', $$update app.permissions set note = 'x' where code = 'zz.test'$$),
      (24, 'permissions', 'delete', $$delete from app.permissions where code = 'zz.test'$$),
      (25, 'staff_users', 'insert', $$insert into app.staff_users (id, tenant_id, name) values ('44444444-4444-4444-8444-000000000004', '11111111-1111-4111-8111-000000000001', 'New staff')$$),
      (26, 'staff_users', 'update', $$update app.staff_users set name = 'New staff B' where id = '44444444-4444-4444-8444-000000000004'$$),
      (27, 'memberships', 'insert', $$insert into app.memberships (id, tenant_id, staff_user_id, role_id) values ('81111111-1111-4111-8111-000000000001', '11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000004', (select id from app.roles where code = 'TC'))$$),
      (28, 'memberships', 'update', $$update app.memberships set updated_at = now() where id = '81111111-1111-4111-8111-000000000001'$$),
      (29, 'memberships', 'delete', $$delete from app.memberships where id = '81111111-1111-4111-8111-000000000001'$$),
      (30, 'staff_users', 'delete', $$delete from app.staff_users where id = '44444444-4444-4444-8444-000000000004'$$),
      (31, 'account_holders', 'insert', $$insert into app.account_holders (id, tenant_id, kind) values ('55555555-5555-4555-8555-000000000001', '11111111-1111-4111-8111-000000000001', 'self')$$),
      (32, 'account_holders', 'update', $$update app.account_holders set name = 'Applicant' where id = '55555555-5555-4555-8555-000000000001'$$),
      (33, 'leads', 'insert', $$insert into app.leads (id, tenant_id, enquiry_ref) values ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000001', 'NA-27-AUD002')$$),
      (34, 'leads', 'update', $$update app.leads set stage = 'contacted' where id = '77777777-7777-4777-8777-000000000002'$$),
      (35, 'lead_contact', 'insert', $$insert into app.lead_contact (lead_id, tenant_id, phone_enc) values ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000001', decode('0102', 'hex'))$$),
      (36, 'lead_contact', 'update', $$update app.lead_contact set email_enc = decode('0304', 'hex') where lead_id = '77777777-7777-4777-8777-000000000002'$$),
      (37, 'lead_sensitive', 'insert', $$insert into app.lead_sensitive (lead_id, tenant_id, category_declared) values ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000001', 'general')$$),
      (38, 'lead_sensitive', 'update', $$update app.lead_sensitive set pwd_flag = true where lead_id = '77777777-7777-4777-8777-000000000002'$$),
      (39, 'account_profile_links', 'insert', $$insert into app.account_profile_links (id, tenant_id, account_holder_id, lead_id, relation) values ('91111111-1111-4111-8111-000000000001', '11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000001', '77777777-7777-4777-8777-000000000002', 'self')$$),
      (40, 'account_profile_links', 'update', $$update app.account_profile_links set can_view = true where id = '91111111-1111-4111-8111-000000000001'$$),
      (41, 'account_profile_links', 'delete', $$delete from app.account_profile_links where id = '91111111-1111-4111-8111-000000000001'$$),
      (42, 'lead_sensitive', 'delete', $$delete from app.lead_sensitive where lead_id = '77777777-7777-4777-8777-000000000002'$$),
      (43, 'lead_contact', 'delete', $$delete from app.lead_contact where lead_id = '77777777-7777-4777-8777-000000000002'$$),
      (44, 'leads', 'delete', $$delete from app.leads where id = '77777777-7777-4777-8777-000000000002'$$),
      (45, 'account_holders', 'delete', $$delete from app.account_holders where id = '55555555-5555-4555-8555-000000000001'$$),
      (46, 'teams', 'delete', $$delete from app.teams where id = '21111111-1111-4111-8111-000000000001'$$),
      (47, 'intakes', 'delete', $$delete from app.intakes where id = 'e1111111-1111-4111-8111-000000000001'$$),
      (48, 'programmes', 'delete', $$delete from app.programmes where id = '31111111-1111-4111-8111-000000000001'$$),
      (49, 'departments', 'delete', $$delete from app.departments where id = 'd1111111-1111-4111-8111-000000000001'$$),
      (50, 'campuses', 'delete', $$delete from app.campuses where id = 'c1111111-1111-4111-8111-000000000001'$$),
      (51, 'tenants', 'delete', $$delete from app.tenants where id = '11111111-1111-4111-8111-000000000002'$$)
    ) v(n, t, a, s) order by n
  loop
    select count(*) into v_before from app.audit_log where table_name = v_table and action = v_action;
    execute v_stmt;
    select count(*) into v_after from app.audit_log where table_name = v_table and action = v_action;
    if v_after <> v_before + 1 then
      return next v_table || ' ' || v_action || ' added ' || (v_after - v_before) || ' audit rows';
    end if;
  end loop;
end
$fn$;

select is_empty($$ select * from pg_temp.unaudited_writes() $$, 'an insert, an update and a delete on each of the 17 R1 tables each add exactly one audit row');

-- A truncate is audited too (statement level), as a single row for the table.
select is((select count(*) from app.audit_log where action = 'truncate'), 0::bigint, 'no truncate audited yet');
truncate app.intakes cascade;
select is((select count(*) from app.audit_log where action = 'truncate' and table_name = 'intakes'), 1::bigint, 'a truncate adds one audit row');

-- ---- 2. What a row says ------------------------------------------------------------------------------------------
-- Names, not values: the lead was inserted with the first name 'Zebra'; no audit column may carry it.
select is((select count(*) from app.audit_log a where a::text ilike '%zebra%'), 0::bigint, 'no audit row carries a field value (the first name Zebra)');
select is(
  (select fields from app.audit_log where table_name = 'leads' and action = 'insert' and row_id = '77777777-7777-4777-8777-000000000001'),
  (select array_agg(c order by c) from unnest(array['created_at', 'enquiry_ref', 'erasure_state', 'first_name', 'id', 'interested_programme_ids', 'legal_hold', 'marketing_blocked', 'not_duplicates', 'owner_id', 'phone_masked', 'stage', 'tenant_id', 'updated_at', 'utm']) c),
  'an insert records the names of the columns that hold a value'
);
select is(
  (select fields from app.audit_log where table_name = 'leads' and action = 'update' and row_id = '77777777-7777-4777-8777-000000000002' order by id desc limit 1),
  array['stage'],
  'an update records only the names of the columns it changed'
);
select is((select tenant_id from app.audit_log where table_name = 'leads' and action = 'insert' and row_id = '77777777-7777-4777-8777-000000000001'), '11111111-1111-4111-8111-000000000001'::uuid, 'the row carries the tenant of the record');
select is(
  -- Every row: the sync migration of R1-M5 also inserts role_permissions rows, and they are audited too.
  (select count(*) > 0 and bool_and(row_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') from app.audit_log where table_name = 'role_permissions' and action = 'insert'),
  true, 'a composite key becomes role_id:permission_id'
);
select is((select row_id from app.audit_log where table_name = 'settings' and action = 'insert' order by id limit 1), 'true', 'a singleton table is identified by its key');

-- Who did it: the signed-in user, else the migration role as a system actor.
select is(
  (select actor_kind || ':' || coalesce(actor_label, '') from app.audit_log where table_name = 'leads' and action = 'insert' and row_id = '77777777-7777-4777-8777-000000000001'),
  'system:system:postgres',
  'a write with no signed-in user is recorded as system:<session user>'
);
-- pg_temp.run undoes its writes, so make this one in the open transaction, as the director, with request headers.
do $$ begin
  perform set_config('request.jwt.claims', '{"role":"authenticated","sub":"44444444-4444-4444-8444-000000000001","aal":"aal2"}', true);
  perform set_config('request.headers', '{"x-forwarded-for":"203.0.113.9, 10.0.0.1","user-agent":"Mozilla/5.0 test","x-request-id":"req-123"}', true);
end $$;
set local role app_owner;
update app.leads set stage = 'qualified' where id = '77777777-7777-4777-8777-000000000001';
reset role;
do $$ begin
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.headers', '', true);
end $$;
select is(
  (select actor_kind || ':' || actor_id::text from app.audit_log where table_name = 'leads' and action = 'update' and row_id = '77777777-7777-4777-8777-000000000001' order by id desc limit 1),
  'user:44444444-4444-4444-8444-000000000001',
  'a write by a signed-in user records the user id'
);
select is(
  (select ip || ' | ' || user_agent || ' | ' || request_id from app.audit_log where table_name = 'leads' and action = 'update' and row_id = '77777777-7777-4777-8777-000000000001' order by id desc limit 1),
  '203.0.113.9, 10.0.0.1 | Mozilla/5.0 test | req-123',
  'the row carries the forwarded chain as received, the user agent and the request id from the request headers'
);

-- ---- the forwarded chain is recorded, not believed -------------------------------------------------------------------------
-- Proxies append to the right of X-Forwarded-For, so anything to the left is whatever the caller wrote. The row keeps the
-- whole chain (capped) and never presents the leftmost entry alone as the caller's address.
create function pg_temp.update_with_headers(p_headers text, p_stage text) returns void language plpgsql as $fn$
begin
  perform set_config('request.jwt.claims', '{"role":"authenticated","sub":"44444444-4444-4444-8444-000000000001","aal":"aal2"}', true);
  perform set_config('request.headers', p_headers, true);
  set local role app_owner;
  update app.leads set stage = p_stage where id = '77777777-7777-4777-8777-000000000001';
  reset role;
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.headers', '', true);
end
$fn$;
select pg_temp.update_with_headers('{"x-forwarded-for":"10.9.9.9, 198.51.100.4"}', 'contacted');
select is(
  (select ip from app.audit_log where table_name = 'leads' and action = 'update' and row_id = '77777777-7777-4777-8777-000000000001' order by id desc limit 1),
  '10.9.9.9, 198.51.100.4',
  'a forged leftmost address is kept inside the chain, so the platform entry beside it is still there and the forgery is never alone'
);
select pg_temp.update_with_headers(jsonb_build_object('x-forwarded-for', repeat('1.1.1.1, ', 100) || '198.51.100.4')::text, 'applied');
select is(
  (select char_length(ip) from app.audit_log where table_name = 'leads' and action = 'update' and row_id = '77777777-7777-4777-8777-000000000001' order by id desc limit 1),
  200,
  'a long header is cut at 200 characters'
);
select ok(
  (select ip from app.audit_log where table_name = 'leads' and action = 'update' and row_id = '77777777-7777-4777-8777-000000000001' order by id desc limit 1)
    like '%, 198.51.100.4',
  'the cap keeps the right end, so a long forged prefix cannot push out the platform-added address'
);
select pg_temp.update_with_headers('{"x-forwarded-for":"   "}', 'admitted');
select is(
  (select ip from app.audit_log where table_name = 'leads' and action = 'update' and row_id = '77777777-7777-4777-8777-000000000001' order by id desc limit 1),
  null,
  'a header with nothing in it records no address'
);

-- ---- 3. Insert-only for every role --------------------------------------------------------------------------------
select is((select count(*) from app.audit_log) > 50, true, 'the log has rows to attack');
-- Each role reaches the table through app_owner (what an api function runs as) with its JWT.
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000002', 'aal2', 'update app.audit_log set reason = ''x'''), '0', 'ADM cannot update audit_log: no row is updatable');
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000002', 'aal2', 'delete from app.audit_log'), '0', 'ADM cannot delete audit_log rows');
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000002', 'aal2', 'update app.audit_log set reason = ''x'' where id = 1'), '0', 'ADM cannot update a named audit_log row');
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000002', 'aal2', $$insert into app.audit_log (actor_kind, actor_id, action) values ('user', '44444444-4444-4444-8444-000000000002', 'insert')$$), 'error:42501', 'ADM cannot insert an audit row directly');
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000001', 'aal2', 'delete from app.audit_log'), '0', 'DIR cannot delete audit_log rows');
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000001', 'aal2', 'update app.audit_log set reason = ''x'''), '0', 'DIR cannot update audit_log rows');
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000003', 'aal2', 'delete from app.audit_log'), '0', 'CNS cannot delete audit_log rows');
select is(pg_temp.run('app_owner', null, null, 'delete from app.audit_log'), '0', 'an anonymous caller cannot delete audit_log rows');
-- The client roles hold no privilege on the table at all.
select is(pg_temp.run('authenticated', '44444444-4444-4444-8444-000000000002', 'aal2', 'delete from app.audit_log'), 'error:42501', 'the authenticated role cannot delete from audit_log');
select is(pg_temp.run('authenticated', '44444444-4444-4444-8444-000000000002', 'aal2', 'update app.audit_log set reason = ''x'''), 'error:42501', 'the authenticated role cannot update audit_log');
select is(pg_temp.run('anon', null, null, 'select id from app.audit_log'), 'error:42501', 'the anon role cannot read audit_log');
select is(pg_temp.run('service_role', null, null, 'delete from app.audit_log'), 'error:42501', 'the service role cannot delete from audit_log');
-- Even the role that bypasses RLS is stopped by the table's own triggers.
select throws_ok($$ update app.audit_log set reason = 'x' where id = 1 $$, '42501', 'audit_log is append-only: UPDATE is not allowed', 'the migration role cannot update an audit row');
select throws_ok($$ delete from app.audit_log where id = 1 $$, '42501', 'audit_log is append-only: DELETE is not allowed', 'the migration role cannot delete an audit row');
select throws_ok($$ truncate app.audit_log $$, '42501', 'audit_log is append-only: TRUNCATE is not allowed', 'the migration role cannot truncate the audit log');
-- Who may read it: audit.view at aal2 (DIR, ADM, DPO); everyone else sees nothing.
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000002', 'aal2', 'select id from app.audit_log') <> '0', true, 'ADM at aal2 reads the audit log');
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000002', 'aal1', 'select id from app.audit_log'), '0', 'ADM at aal1 reads nothing');
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000003', 'aal2', 'select id from app.audit_log'), '0', 'a counsellor reads nothing');

-- ---- 4. The chain ------------------------------------------------------------------------------------------------
select is((select ok from app.verify_audit_chain()), true, 'an untouched log verifies');
select is((select rows_checked from app.verify_audit_chain()), (select count(*) from app.audit_log), 'verification covers every row');
select is((select min(id) from app.audit_log), 1::bigint, 'ids start at 1');
select is((select count(*) from app.audit_log), (select max(id) from app.audit_log), 'ids are contiguous: no gaps');
select is((select prev_hash from app.audit_log where id = 1), decode(repeat('00', 32), 'hex'), 'the first row chains to 32 zero bytes');
select is(
  (select count(*) from app.audit_log a join app.audit_log b on b.id = a.id + 1 where b.prev_hash is distinct from a.hash),
  0::bigint, 'every row names the hash of the row before it'
);

-- Tamper with a copy of history: switch the append-only trigger off (what an attacker with DDL rights would do),
-- change the log, then ask for verification. Returns "ok:first_bad_id" and undoes everything.
create function pg_temp.verify_after(p_edit text, p_anchor_id bigint default null, p_anchor_hash bytea default null) returns text
language plpgsql as $fn$
declare v_ok boolean; v_bad bigint; v_out text;
begin
  begin
    alter table app.audit_log disable trigger audit_log_no_change;
    execute p_edit;
    select v.ok, v.first_bad_id into v_ok, v_bad from app.verify_audit_chain(p_anchor_id, p_anchor_hash) v;
    v_out := v_ok::text || ':' || coalesce(v_bad::text, '');
    raise exception '__undo__';
  exception when others then
    if sqlerrm is distinct from '__undo__' then raise; end if;
  end;
  return v_out;
end
$fn$;

select is(pg_temp.verify_after('update app.audit_log set reason = ''edited'' where id = 5'), 'false:5', 'editing the reason of row 5 fails verification at row 5');
select is(pg_temp.verify_after('update app.audit_log set actor_label = ''system:someone-else'' where id = 7'), 'false:7', 'editing the actor of row 7 fails verification at row 7');
select is(pg_temp.verify_after('update app.audit_log set fields = array[''x''] where id = 9'), 'false:9', 'editing the fields of row 9 fails verification at row 9');
select is(pg_temp.verify_after('update app.audit_log set detail = ''{"a":1}'' where id = 11'), 'false:11', 'editing the detail of row 11 fails verification at row 11');
select is(pg_temp.verify_after('update app.audit_log set at = at + interval ''1 second'' where id = 13'), 'false:13', 'editing the time of row 13 fails verification at row 13');
select is(pg_temp.verify_after('update app.audit_log set action = ''delete'' where id = 15'), 'false:15', 'editing the action of row 15 fails verification at row 15');
select is(pg_temp.verify_after('update app.audit_log set table_name = ''leads'' where id = 17'), 'false:17', 'editing the table of row 17 fails verification at row 17');
select is(pg_temp.verify_after('update app.audit_log set row_id = ''x'' where id = 19'), 'false:19', 'editing the row id of row 19 fails verification at row 19');
create temp table user_row as select min(id) as id from app.audit_log where actor_kind = 'user';
select is(
  pg_temp.verify_after(format('update app.audit_log set actor_id = ''44444444-4444-4444-8444-000000000009'' where id = %s', (select id from user_row))),
  'false:' || (select id from user_row),
  'editing the actor id of the signed-in user row fails verification at that row'
);
select is(pg_temp.verify_after('update app.audit_log set ip = ''198.51.100.1'' where id = 23'), 'false:23', 'editing the IP of row 23 fails verification at row 23');
-- A row that has a tenant (the sync migration of R1-M5 writes role_permissions rows, which have none).
create temp table tenant_row as select min(id) as id from app.audit_log where tenant_id is not null;
select is(
  pg_temp.verify_after(format('update app.audit_log set tenant_id = null where id = %s', (select id from tenant_row))),
  'false:' || (select id from tenant_row),
  'editing the tenant of a row that has one fails verification at that row'
);
select is(pg_temp.verify_after('update app.audit_log set hash = decode(repeat(''ab'', 32), ''hex'') where id = 27'), 'false:27', 'overwriting the hash of row 27 fails verification at row 27');
select is(pg_temp.verify_after('update app.audit_log set prev_hash = decode(repeat(''ab'', 32), ''hex'') where id = 29'), 'false:29', 'overwriting the prev_hash of row 29 fails verification at row 29');
select is(pg_temp.verify_after('delete from app.audit_log where id = 31'), 'false:32', 'deleting row 31 fails verification at row 32 (the next row no longer chains)');
select is(pg_temp.verify_after('delete from app.audit_log where id = 1'), 'false:2', 'deleting the first row fails verification');
select is(pg_temp.verify_after('update app.audit_log set id = id + 1000000 where id = 33'), 'false:34', 'moving row 33 away leaves a gap');

-- Deleting the tail leaves a consistent chain, so the chain alone cannot see it. The anchor can: the head the log had
-- when it was last shipped (id and hash), kept in the Object Lock bucket.
create temp table anchor as select id, hash from app.audit_log order by id desc limit 1;
select is(pg_temp.verify_after(format('delete from app.audit_log where id = %s', (select id from anchor))), 'true:', 'deleting the last row leaves a chain that verifies on its own');
select is(
  pg_temp.verify_after(format('delete from app.audit_log where id = %s', (select id from anchor)), (select id from anchor), (select hash from anchor)),
  'false:' || (select id from anchor), 'but verification against the shipped anchor fails when the tail is gone'
);
-- An attacker who edits row 5 and then recomputes every later hash leaves a chain that verifies on its own...
create function pg_temp.rewrite_from(p_id bigint) returns void language plpgsql as $fn$
declare v_prev bytea; r record;
begin
  select a.hash into v_prev from app.audit_log a where a.id = p_id - 1;
  for r in select a.id from app.audit_log a where a.id >= p_id order by a.id loop
    update app.audit_log a set prev_hash = v_prev, hash = app.audit_hash(v_prev, a) where a.id = r.id returning a.hash into v_prev;
  end loop;
end
$fn$;
select is(
  pg_temp.verify_after(format($e$update app.audit_log set reason = 'edited' where id = 5; select pg_temp.rewrite_from(5)$e$)),
  'true:', 'a rewritten chain verifies on its own'
);
-- ...and is caught by the anchor.
select is(
  pg_temp.verify_after(format($e$update app.audit_log set reason = 'edited' where id = 5; select pg_temp.rewrite_from(5)$e$), (select id from anchor), (select hash from anchor)),
  'false:' || (select id from anchor), 'but not when compared with the shipped anchor'
);
select is((select ok from app.verify_audit_chain((select id from anchor), (select hash from anchor))), true, 'the real log matches its own anchor');

-- ---- 5. The pieces stay in place ---------------------------------------------------------------------------------
select is_empty(
  $$ select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'app' and c.relkind = 'r' and c.relname not in ('audit_log', 'inbound_events', 'otp_requests', 'otp_lockouts')
       and not exists (select 1 from pg_trigger t where t.tgrelid = c.oid and t.tgname = 'audit_write' and not t.tgisinternal) $$,
  'every table in schema app except audit_log, the raw inbound events and the two OTP counters has the audit_write trigger'
);
select is_empty(
  $$ select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'app' and c.relkind = 'r' and c.relname not in ('audit_log', 'inbound_events', 'otp_requests', 'otp_lockouts')
       and not exists (select 1 from pg_trigger t where t.tgrelid = c.oid and t.tgname = 'audit_truncate' and not t.tgisinternal) $$,
  'every table in schema app except audit_log, the raw inbound events and the two OTP counters has the audit_truncate trigger'
);
-- The named exemptions: the OTP abuse counters (20261218300600) take an anonymous write per sign-in attempt, and the raw inbound
-- events (20261219600100) one per webhook delivery, and every audit row takes the chain lock. A provider that retries must not
-- queue behind a staff write, and a script that only asks for codes must not either. They hold keyed hashes, counts, times and
-- one encrypted payload. Nothing else may be left out.
select is(
  (select string_agg(c.relname::text, ',' order by c.relname) from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'app' and c.relkind = 'r' and c.relname <> 'audit_log'
      and not exists (select 1 from pg_trigger t where t.tgrelid = c.oid and t.tgname = 'audit_write' and not t.tgisinternal)),
  'inbound_events,otp_lockouts,otp_requests',
  'the only tables without the audit_write trigger are the audit log, the raw inbound events and the two OTP counters'
);
select is_empty(
  $$ select table_name || '.' || column_name from information_schema.columns
     where table_schema = 'app' and table_name in ('otp_requests', 'otp_lockouts')
       and column_name not in ('id', 'channel', 'identifier_hash', 'ip_hash', 'requested_at', 'consumed_at', 'failed_count', 'window_started_at', 'locked_until', 'updated_at', 'via') $$,
  'the exempt OTP tables hold only keyed hashes, counts, times and the channel a code went by (the word whatsapp, checked by its own constraint): no tenant, name, number or address column'
);
select is_empty(
  $$ select column_name from information_schema.columns
     where table_schema = 'app' and table_name = 'inbound_events'
       and column_name not in ('id', 'tenant_id', 'provider', 'event_id', 'kind', 'phone_bidx', 'payload_enc', 'received_at', 'processed_at', 'attempts', 'last_error', 'subject_ref', 'next_attempt_at') $$,
  'the exempt inbound events table holds the provider, its event id, a blind index or the gateway''s payment id, one encrypted payload and its state: no name, number, address or text column'
);
select is_empty(
  $$ select t.tgname from pg_trigger t where t.tgrelid = 'app.audit_log'::regclass and not t.tgisinternal and t.tgenabled <> 'A' $$,
  'all triggers on audit_log are enabled always, not only for ordinary sessions'
);
select is_empty(
  $$ select t.tgrelid::regclass::text from pg_trigger t where t.tgname in ('audit_write', 'audit_truncate') and not t.tgisinternal and t.tgenabled <> 'A' $$,
  'every audit_write and audit_truncate trigger is enabled always'
);
select is((select count(*) from pg_trigger t where t.tgrelid = 'app.audit_log'::regclass and not t.tgisinternal), 3::bigint, 'audit_log has exactly its chain trigger and its two append-only triggers');
select is(
  (select p.prosecdef from pg_proc p where p.oid = 'app.audit_log_chain()'::regprocedure),
  true, 'the chain trigger is security definer, so it always sees the whole log whoever writes'
);
select is_empty(
  $$ select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'app' and p.proname like 'audit%' and p.prosecdef and pg_get_userbyid(p.proowner) = 'app_owner' $$,
  'no audit function that bypasses RLS is owned by app_owner (whose RLS is forced)'
);

-- ---- 6. One hash, two implementations ------------------------------------------------------------------------------
-- The same golden vector sits in packages/core/src/audit/hash.test.ts, which computes it in TypeScript.
select is(
  encode(app.audit_hash(
    decode(repeat('00', 32), 'hex'),
    jsonb_populate_record(null::app.audit_log, $j${
      "id": 1, "tenant_id": "11111111-1111-4111-8111-000000000001", "at": "2026-12-18T10:00:00.123456+00:00",
      "actor_kind": "user", "actor_id": "44444444-4444-4444-8444-000000000001", "actor_label": null,
      "action": "reveal", "table_name": "lead_contact", "row_id": "77777777-7777-4777-8777-000000000001",
      "fields": ["phone_enc"], "reason": "parent called back, wanted to confirm", "detail": {"field": "phone"},
      "ip": "203.0.113.9", "user_agent": "Mozilla/5.0 \u00e9", "request_id": "req-123"
    }$j$::jsonb)
  ), 'hex'),
  '5c71c1e7372de694832ddd71ffa133382a4d05d24eb1144d3447cfa7599c8ff0',
  'the hash of the golden row (with a non-ASCII user agent)'
);
select is(
  encode(app.audit_hash(
    decode('ab' || repeat('cd', 31), 'hex'),
    jsonb_populate_record(null::app.audit_log, $j${
      "id": 2, "tenant_id": null, "at": "2026-12-18T10:00:01+00:00",
      "actor_kind": "system", "actor_id": null, "actor_label": "system:audit-ship",
      "action": "audit_shipped", "table_name": null, "row_id": null,
      "fields": [], "reason": null, "detail": {"to_id": 1, "from_id": 1}
    }$j$::jsonb)
  ), 'hex'),
  'a4345edac1a587da827ed42885f1e15231c314b978c75193ec61565976b76396',
  'the hash of the golden row with nulls, an empty field list and a system actor'
);

-- ---- the triggers fire even under session_replication_role = replica -----------------------------------------------------------
-- 'A' is ENABLE ALWAYS. A plain trigger is skipped when a session sets replica mode (what pg_restore and some admin tools do),
-- which would let a write go unaudited and a row be edited without a trace.
select is((select count(*) from pg_trigger where tgrelid = 'app.audit_log'::regclass and not tgisinternal), 3::bigint, 'the log has its three guard triggers');
select is(
  (select count(*) from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'app' and t.tgname in ('audit_write', 'audit_truncate') and not t.tgisinternal and t.tgenabled = 'A'),
  146::bigint, 'and there is a write and a truncate trigger on all 73 audited tables, each enabled always'
);

select * from finish();
rollback;
