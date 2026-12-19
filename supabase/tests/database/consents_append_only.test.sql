-- R1-M6: the consent ledger is append-only for every role, and every row names the notice it was given under.
--   A. consents and consent_notices refuse update, delete and truncate, for the migration role and under
--      session_replication_role = replica.
--   B. a withdrawal is a new row, never an edit; the latest row per purpose is the state.
--   C. a row cannot name a lead of another college, an unknown notice, or a purpose its notice does not list.
--   D. client roles hold no privilege on either table; the audit triggers are on and enabled always.
begin;
select plan(35);

insert into app.tenants (id, name) values
  ('11111111-1111-4111-8111-000000000001', 'College One'),
  ('11111111-1111-4111-8111-000000000002', 'College Two');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
insert into app.leads (id, tenant_id, enquiry_ref) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'NA-27-CON001'),
  ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000002', 'NA-27-CON002');
create function pg_temp.body(p_purposes text[]) returns jsonb language sql as $fn$
  select jsonb_build_object(
    'title', 'Notice', 'intro', 'Why we ask', 'withdrawal', 'Withdraw any time',
    'fields', jsonb_build_array(jsonb_build_object('key', 'name', 'label', 'Name')),
    'purposes', (select jsonb_agg(jsonb_build_object('purpose', p, 'label', p, 'detail', 'Detail of ' || p, 'required', p = 'counselling_contact')) from unnest(p_purposes) p))
$fn$;
insert into app.consent_notices (id, tenant_id, version, language, body) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000001', '11111111-1111-4111-8111-000000000001', 1, 'en', pg_temp.body(array['counselling_contact', 'marketing_email'])),
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000002', '11111111-1111-4111-8111-000000000001', 1, 'hi', pg_temp.body(array['counselling_contact', 'marketing_email'])),
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000003', '11111111-1111-4111-8111-000000000002', 1, 'en', pg_temp.body(array['counselling_contact']));
select throws_ok($$ insert into app.consent_notices (tenant_id, version, language, body) values ('11111111-1111-4111-8111-000000000001', 2, 'en', '{"title":"x"}') $$, '23514', null, 'a notice body that does not list its fields and purposes is refused');
select throws_ok($$ insert into app.consent_notices (tenant_id, version, language, body) values ('11111111-1111-4111-8111-000000000001', 2, 'en', pg_temp.body(array['marketing_email'])) $$, '23514', null, 'a notice without the required counselling purpose is refused');

-- A given row, then a withdrawal of it.
insert into app.consents (id, tenant_id, lead_id, purpose, given_at, notice_id, channel, given_by_relation)
values ('cccccccc-cccc-4ccc-8ccc-000000000001', '11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001',
        'counselling_contact', now(), 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'web_enquiry', 'self');
select is((select count(*) from app.consents), 1::bigint, 'a consent is recorded');
select is((select notice_id from app.consents where id = 'cccccccc-cccc-4ccc-8ccc-000000000001'), 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001'::uuid, 'the row carries the notice it was given under');

-- ---- A. refusals -----------------------------------------------------------------------------------------------
select throws_ok($$ update app.consents set purpose = 'marketing_email' $$, '23001', 'consents is append-only: update is not allowed', 'update is refused for the migration role');
select throws_ok($$ update app.consents set given_at = now() where id = 'cccccccc-cccc-4ccc-8ccc-000000000001' $$, '23001', 'consents is append-only: update is not allowed', 'an edit of the timestamp is refused');
select throws_ok($$ delete from app.consents $$, '23001', 'consents is append-only: delete is not allowed', 'delete is refused for the migration role');
select throws_ok($$ truncate app.consents $$, '23001', 'consents is append-only: truncate is not allowed', 'truncate is refused for the migration role');
select throws_ok($$ update app.consent_notices set version = 2 $$, '23001', 'consent_notices is append-only: update is not allowed', 'a published notice cannot be edited');
select throws_ok($$ delete from app.consent_notices $$, '23001', 'consent_notices is append-only: delete is not allowed', 'a published notice cannot be deleted');
-- The foreign key from consents stops a lone truncate first; truncating both together reaches the guard.
select throws_ok($$ truncate app.consent_notices $$, '0A000', null, 'a notice table cannot be truncated alone (the ledger references it)');
select throws_ok($$ truncate app.consent_notices, app.consents $$, '23001', null, 'nor together with the ledger');

-- The app_owner role (the one api functions run as) has no policy to write: nothing changes, nothing raises.
create function pg_temp.as_owner_rows(p_stmt text) returns text language plpgsql as $fn$
declare n bigint;
begin
  set local role app_owner;
  execute p_stmt;
  get diagnostics n = row_count;
  reset role;
  return 'rows:' || n;
exception when others then
  reset role;
  return 'error:' || sqlstate;
end $fn$;
select is(pg_temp.as_owner_rows($$ update app.consents set channel = 'staff' $$), 'rows:0', 'app_owner: update changes nothing');
select is(pg_temp.as_owner_rows($$ delete from app.consents $$), 'rows:0', 'app_owner: delete removes nothing');
select is(pg_temp.as_owner_rows($$ insert into app.consents (tenant_id, lead_id, purpose, given_at, notice_id, channel) values ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'marketing_email', now(), 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'staff') $$), 'error:42501', 'app_owner: insert is refused by policy');

-- Client roles: no privilege at all.
create function pg_temp.as_role(p_role text, p_stmt text) returns text language plpgsql as $fn$
declare n bigint;
begin
  execute format('set local role %I', p_role);
  execute p_stmt;
  get diagnostics n = row_count;
  reset role;
  return 'rows:' || n;
exception when others then
  reset role;
  return 'error:' || sqlstate;
end $fn$;
select is(pg_temp.as_role('authenticated', 'select * from app.consents'), 'error:42501', 'authenticated cannot read the ledger table directly');
select is(pg_temp.as_role('authenticated', 'update app.consents set channel = ''staff'''), 'error:42501', 'authenticated cannot update');
select is(pg_temp.as_role('authenticated', 'delete from app.consents'), 'error:42501', 'authenticated cannot delete');
select is(pg_temp.as_role('anon', 'select * from app.consents'), 'error:42501', 'anon cannot read the ledger table');
select is(pg_temp.as_role('service_role', 'delete from app.consents'), 'error:42501', 'service_role cannot delete');
select is(pg_temp.as_role('authenticated', 'select * from app.consent_notices'), 'error:42501', 'authenticated cannot read the notice table directly');

-- ---- A2. replica mode cannot switch the guard off ---------------------------------------------------------------
set local session_replication_role = replica;
select throws_ok($$ update app.consents set channel = 'staff' $$, '23001', 'consents is append-only: update is not allowed', 'update is still refused under session_replication_role = replica');
select throws_ok($$ delete from app.consents $$, '23001', 'consents is append-only: delete is not allowed', 'delete is still refused under session_replication_role = replica');
set local session_replication_role = origin;

-- ---- B. a withdrawal is a new row --------------------------------------------------------------------------------
insert into app.consents (tenant_id, lead_id, purpose, withdrawn_at, notice_id, channel, given_by_relation)
values ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'counselling_contact', now(),
        'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'portal', 'self');
select is((select count(*) from app.consents where lead_id = '77777777-7777-4777-8777-000000000001'), 2::bigint, 'a withdrawal adds a row; the first row is still there');
select is(
  (select (given_at is not null)::text || ':' || (withdrawn_at is not null)::text from app.consents where id = 'cccccccc-cccc-4ccc-8ccc-000000000001'),
  'true:false', 'the original row still says given and not withdrawn');
select is(
  (select case when withdrawn_at is not null then 'withdrawn' else 'given' end from app.consents
    where lead_id = '77777777-7777-4777-8777-000000000001' and purpose = 'counselling_contact' order by seq desc limit 1),
  'withdrawn', 'the latest row per purpose is the state');

-- ---- C. what a row may say ---------------------------------------------------------------------------------------
select throws_ok(
  $$ insert into app.consents (tenant_id, lead_id, purpose, given_at, notice_id, channel) values ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'marketing_email', now(), null, 'staff') $$,
  '23502', null, 'a row without a notice version is refused');
select throws_ok(
  $$ insert into app.consents (tenant_id, lead_id, purpose, given_at, withdrawn_at, notice_id, channel) values ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'marketing_email', now(), now(), 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'staff') $$,
  '23514', null, 'a row is a gift or a withdrawal, not both');
select throws_ok(
  $$ insert into app.consents (tenant_id, lead_id, purpose, notice_id, channel) values ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'marketing_email', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'staff') $$,
  '23514', null, 'a row with neither a gift nor a withdrawal is refused');
select throws_ok(
  $$ insert into app.consents (tenant_id, lead_id, purpose, given_at, notice_id, channel) values ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'sharing_with_partner', now(), 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'staff') $$,
  '23514', 'consent purpose is not listed in its notice', 'a purpose the notice does not list is refused');
select throws_ok(
  $$ insert into app.consents (tenant_id, lead_id, purpose, given_at, notice_id, channel) values ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'made_up', now(), 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'staff') $$,
  '23514', null, 'an unknown purpose is refused');
select throws_ok(
  $$ insert into app.consents (tenant_id, lead_id, purpose, given_at, notice_id, channel) values ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000002', 'counselling_contact', now(), 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'staff') $$,
  '23514', 'consent lead is not in this college', 'a lead of another college is refused');
select throws_ok(
  $$ insert into app.consents (tenant_id, lead_id, purpose, given_at, notice_id, channel) values ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'counselling_contact', now(), 'aaaaaaaa-aaaa-4aaa-8aaa-000000000003', 'staff') $$,
  '23514', 'consent notice is not in this college', 'a notice of another college is refused');

-- ---- D. audit ----------------------------------------------------------------------------------------------------
select is(
  (select count(*) from pg_trigger t where t.tgrelid in ('app.consents'::regclass, 'app.consent_notices'::regclass)
     and t.tgname in ('audit_write', 'audit_truncate') and not t.tgisinternal and t.tgenabled = 'A'),
  4::bigint, 'both tables carry the audit triggers, enabled always');
select ok((select count(*) from app.audit_log where table_name = 'consents' and action = 'insert') >= 2, 'ledger writes are audited');

select * from finish();
rollback;
