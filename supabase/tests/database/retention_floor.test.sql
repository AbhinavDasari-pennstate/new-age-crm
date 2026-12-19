-- R1-M12: retention periods ship blank, and never go below the one-year floor (blueprint 2.3 retention_policies, C-6; lawyer item 7).
--   A. the rows: one per rule, every period blank, nothing purges on a blank period.
--   B. the floor: a period under 365 days is refused by the table and by the setter, whoever calls it; 365 and more is accepted;
--      blank is accepted (it switches the rule off).
--   C. who sets a period: the DPO only, with a second factor. Every change is audited and names columns, never values.
begin;
select plan(28);

-- Call as a role with claims; returns the first column as text or 'error:<sqlstate>'.
create function pg_temp.call(p_role text, p_sub uuid, p_stmt text, p_aal text default 'aal2') returns text language plpgsql as $fn$
declare v text;
begin
  perform set_config('request.jwt.claims', jsonb_build_object('role', p_role, 'sub', p_sub, 'aal', p_aal)::text, true);
  begin
    execute format('set local role %I', p_role);
    execute p_stmt into v;
    reset role;
    perform set_config('request.jwt.claims', '', true);
    return v;
  exception when others then
    reset role;
    perform set_config('request.jwt.claims', '', true);
    return 'error:' || sqlstate;
  end;
end $fn$;

insert into app.tenants (id, name) values
  ('11111111-1111-4111-8111-000000000001', 'College One'),
  ('11111111-1111-4111-8111-000000000002', 'College Two');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
insert into auth.users (id, email) values
  ('44444444-4444-4444-8444-000000000004', 'dpo@college.example'),
  ('44444444-4444-4444-8444-000000000003', 'adm@college.example'),
  ('44444444-4444-4444-8444-000000000001', 'dir@college.example');
insert into app.staff_users (id, tenant_id, name, work_email) values
  ('44444444-4444-4444-8444-000000000004', '11111111-1111-4111-8111-000000000001', 'Data Officer', 'dpo@college.example'),
  ('44444444-4444-4444-8444-000000000003', '11111111-1111-4111-8111-000000000001', 'Admin', 'adm@college.example'),
  ('44444444-4444-4444-8444-000000000001', '11111111-1111-4111-8111-000000000001', 'Director', 'dir@college.example');
insert into app.memberships (staff_user_id, tenant_id, role_id)
select u.id, '11111111-1111-4111-8111-000000000001', (select id from app.roles where code = u.role)
from (values ('44444444-4444-4444-8444-000000000004'::uuid, 'DPO'), ('44444444-4444-4444-8444-000000000003'::uuid, 'ADM'), ('44444444-4444-4444-8444-000000000001'::uuid, 'DIR')) as u(id, role);

-- ---- A. the rows --------------------------------------------------------------------------------------------------
select is((select count(*) from app.retention_policies), 0::bigint, 'nothing is seeded until the college asks');
select is(pg_temp.call('anon', null, $$ select api.svc_seed_retention_policies()::text $$), 'error:42501', 'anon cannot seed the policies');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000004', $$ select api.svc_seed_retention_policies()::text $$), 'error:42501', 'a signed-in user cannot seed the policies');
select is(pg_temp.call('service_role', null, $$ select api.svc_seed_retention_policies()::text $$), '3', 'the service role seeds the three rules');
select is(pg_temp.call('service_role', null, $$ select api.svc_seed_retention_policies()::text $$), '0', 'seeding again adds nothing');
select is((select string_agg(rule_key, ',' order by rule_key) from app.retention_policies), 'admitted_record,non_converted_lead,rejected_application', 'one row per rule of blueprint 2.3: non-converted leads, rejected applications, admitted records');
select is((select count(*) from app.retention_policies where period_days is not null), 0::bigint, 'every period ships blank: the college sets them with its lawyer');
select is((select app.erasure_floor_days()), 365, 'the floor is one year');

-- ---- B. the floor --------------------------------------------------------------------------------------------------
select throws_ok($$ update app.retention_policies set period_days = 364 where rule_key = 'non_converted_lead' $$, '23514', null, 'the table refuses 364 days even to the migration role');
select throws_ok($$ update app.retention_policies set period_days = 0 where rule_key = 'non_converted_lead' $$, '23514', null, 'the table refuses zero');
select throws_ok($$ update app.retention_policies set period_days = -30 where rule_key = 'non_converted_lead' $$, '23514', null, 'the table refuses a negative period');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000004', $$ select (api.set_retention_period('non_converted_lead', 364) ->> 'code') $$), 'below_floor', 'the setter refuses 364 days for the DPO');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000004', $$ select (api.set_retention_period('non_converted_lead', 1) ->> 'code') $$), 'below_floor', 'the setter refuses one day for the DPO');
select is((select count(*) from app.retention_policies where period_days is not null), 0::bigint, 'none of the refused periods was stored');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000004', $$ select (api.set_retention_period('non_converted_lead', 365) ->> 'saved') $$), 'true', 'exactly the floor is accepted');
select is((select period_days from app.retention_policies where rule_key = 'non_converted_lead'), 365, 'and it is stored');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000004', $$ select (api.set_retention_period('non_converted_lead', 730) ->> 'saved') $$), 'true', 'two years is accepted');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000004', $$ select (api.set_retention_period('non_converted_lead', null) ->> 'saved') $$), 'true', 'blank is accepted and switches the rule off');
select is((select period_days from app.retention_policies where rule_key = 'non_converted_lead'), null::integer, 'and it is stored as blank');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000004', $$ select (api.set_retention_period('no_such_rule', 400) ->> 'code') $$), 'unknown_rule', 'an unknown rule is refused');

-- ---- C. who sets a period ----------------------------------------------------------------------------------------
create temp table denied_before as select count(*) as n from app.audit_log where action = 'access_denied';
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000003', $$ select (api.set_retention_period('non_converted_lead', 400) ->> 'code') $$), 'not_permitted', 'the administrator cannot set a period');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', $$ select (api.set_retention_period('non_converted_lead', 400) ->> 'code') $$), 'not_permitted', 'the director cannot set a period');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000004', $$ select (api.set_retention_period('non_converted_lead', 400) ->> 'code') $$, 'aal1'), 'not_permitted', 'the DPO needs a second factor');
select is(pg_temp.call('anon', null, $$ select (api.set_retention_period('non_converted_lead', 400) ->> 'code') $$), 'error:42501', 'a request with no sign-in cannot call it');
select is((select period_days from app.retention_policies where rule_key = 'non_converted_lead'), null::integer, 'none of the refused changes was stored');
select is((select count(*) from app.audit_log where action = 'access_denied' and detail ->> 'kind' = 'retention') - (select n from denied_before), 3::bigint, 'each of the three refusals wrote an access_denied row');
select is(
  (select count(*) from app.audit_log where table_name = 'retention_policies' and action = 'update' and actor_id = '44444444-4444-4444-8444-000000000004' and 'period_days' = any (fields)),
  3::bigint, 'each accepted change is audited under the DPO, naming the column'
);
select is((select count(*) from app.audit_log a where a.table_name = 'retention_policies' and (a::text ~ '(:| )730( |,|$|})' )), 0::bigint, 'and no audit row carries the period itself');

select * from finish();
rollback;
