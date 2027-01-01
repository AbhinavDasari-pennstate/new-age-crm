-- R2-M8: the merit rules of a programme and intake. One code for each fault in the rules document; each save is a new version.
begin;
select plan(52);
create function pg_temp.val(p_sub uuid, p_stmt text, p_aal text default 'aal2', p_role text default 'authenticated') returns text
language plpgsql as $fn$
declare v text; v_state text;
begin
  perform set_config('request.jwt.claims', jsonb_strip_nulls(jsonb_build_object('role', p_role, 'sub', p_sub, 'aal', p_aal))::text, true);
  begin
    execute format('set local role %I', p_role);
    execute p_stmt into v;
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
create function pg_temp.uid(p int) returns uuid language sql immutable as $$ select ('00000000-0000-4000-8000-' || lpad(p::text, 12, '0'))::uuid $$;
-- A call of an api function by a person, as jsonb. An error comes back as {"code": "error:..."}.
create function pg_temp.call(p_sub int, p_call text, p_aal text default 'aal2') returns jsonb
language sql as $fn$
  select case when v like 'error:%' then jsonb_build_object('code', v, 'status', v) else v::jsonb end
  from pg_temp.val(pg_temp.uid(p_sub), format('select (%s)::text', p_call), p_aal) v
$fn$;
create function pg_temp.denied(p_kind text) returns bigint language sql as $$ select count(*) from app.audit_log where action = 'access_denied' and detail ->> 'kind' = p_kind $$;

-- Staff: 01 director, 02 administrator, 03 DPO, 04 team leader, 05 counsellor, 07 tele-caller, 08 scrutiny officer, 09 leadership viewer,
-- 10 merit officer of programme 1, 11 accounts, 12 merit officer of programme 2. 21 is an applicant account. Programmes 1 and 2; 3 is removed.
insert into app.tenants (id, name) values (pg_temp.uid(900), 'College One');
insert into app.settings (singleton, tenant_id) values (true, pg_temp.uid(900));
insert into app.programmes (id, tenant_id, name, level, name_hi, deleted_at) values
  (pg_temp.uid(31), pg_temp.uid(900), 'BA Alpha', 'UG', 'Alpha hi', null), (pg_temp.uid(32), pg_temp.uid(900), 'BA Beta', 'UG', null, null),
  (pg_temp.uid(33), pg_temp.uid(900), 'BA Gone', 'UG', null, now());
insert into app.intakes (id, tenant_id, academic_year, opens_on, closes_on) values
  (pg_temp.uid(41), pg_temp.uid(900), '2027-28', current_date - 10, current_date + 100),
  (pg_temp.uid(42), pg_temp.uid(900), '2026-27', current_date - 400, current_date - 300);
insert into app.teams (id, tenant_id, name) values (pg_temp.uid(50), pg_temp.uid(900), 'Team A');
insert into auth.users (id, email)
select pg_temp.uid(n), 'u' || n || '@merit.invalid' from unnest(array[1, 2, 3, 4, 5, 7, 8, 9, 10, 11, 12, 21]) n;
insert into app.staff_users (id, tenant_id, name)
select pg_temp.uid(n), pg_temp.uid(900), 'Staff ' || n from unnest(array[1, 2, 3, 4, 5, 7, 8, 9, 10, 11, 12]) n;
insert into app.memberships (tenant_id, staff_user_id, role_id, team_id, programme_ids, queue_stages)
select pg_temp.uid(900), pg_temp.uid(v.n), (select id from app.roles where code = v.role), v.team, v.progs, v.stages
from (values
  (1, 'DIR', null::uuid, '{}'::uuid[], '{}'::text[]), (2, 'ADM', null, '{}', '{}'), (3, 'DPO', null, '{}', '{}'),
  (4, 'TL', pg_temp.uid(50), '{}', '{}'), (5, 'CNS', pg_temp.uid(50), '{}', '{}'),
  (7, 'TC', pg_temp.uid(50), array[pg_temp.uid(31)], array['new']), (8, 'SCR', null, array[pg_temp.uid(31)], array['fee_paid', 'under_scrutiny']),
  (9, 'LDR', null, '{}', '{}'), (10, 'MOF', null, array[pg_temp.uid(31)], '{}'), (11, 'ACC', null, '{}', '{}'),
  (12, 'MOF', null, array[pg_temp.uid(32)], '{}')
) as v(n, role, team, progs, stages);
insert into app.account_holders (id, tenant_id, kind) values (pg_temp.uid(21), pg_temp.uid(900), 'self');
create function pg_temp.good() returns jsonb language sql immutable as $$
  select '{"weights":{"class_12":40,"entrance":60},"entrance_out_of":800,"tie_breaks":["class_12","older"],"conversions":[{"from":"st","to":"sc"},{"from":"women","to":"same"}]}'::jsonb $$;
create function pg_temp.problem(p_patch jsonb) returns text language sql as $$ select coalesce(app.merit_rules_problem(pg_temp.good() || p_patch), 'ok') $$;
create function pg_temp.save(p_sub int, p_prog int, p_rules jsonb, p_expected int, p_aal text default 'aal2') returns jsonb language sql as $$
  select pg_temp.call(p_sub, format('api.save_merit_rules(%L, %L, %L::jsonb, %L)', pg_temp.uid(p_prog), pg_temp.uid(41), p_rules, p_expected), p_aal) $$;
create function pg_temp.read(p_sub int, p_prog int, p_aal text default 'aal2') returns jsonb language sql as $$
  select pg_temp.call(p_sub, format('api.merit_rules(%L, %L)', pg_temp.uid(p_prog), pg_temp.uid(41)), p_aal) $$;

-- ---- the checks ---------------------------------------------------------------------------------------------------------------
select is(pg_temp.problem('{}'), 'ok', 'the example is accepted');
select is(pg_temp.problem('{"weights":{"class_10":100},"entrance_out_of":null}' ::jsonb), 'entrance_out_of', 'out of is there only when entrance is used');
select is(coalesce(app.merit_rules_problem('{"weights":{"class_10":100},"tie_breaks":[],"conversions":[]}'), 'ok'), 'ok', 'one part, no tie breaks, no conversions, no entrance');
select is(coalesce(app.merit_rules_problem('{"weights":{"class_10":100},"entrance_out_of":100,"tie_breaks":["entrance"],"conversions":[]}'), 'ok'), 'ok', 'entrance as a tie break alone needs out of');
select is(app.merit_rules_problem(x.doc::jsonb), 'bad_shape', 'bad shape: ' || x.doc) from (values
  ('[]'), ('{"tie_breaks":[],"conversions":[]}'), ('{"weights":{"class_10":100},"conversions":[]}'), ('{"weights":{"class_10":100},"tie_breaks":[]}'),
  ('{"weights":[],"tie_breaks":[],"conversions":[]}'), ('{"weights":{"class_10":100},"tie_breaks":{},"conversions":[]}')) x(doc);
select is(pg_temp.problem('{"extra":1}'), 'bad_shape', 'nothing else in it');
select is(pg_temp.problem('{"weights":{"class_12":99}}'), 'weights_sum', 'adds up to 100');
select is(pg_temp.problem('{"weights":{}}'), 'weights_sum', 'no parts');
select is(pg_temp.problem(x.w::jsonb), 'bad_weight', 'bad weight: ' || x.w) from (values
  ('{"weights":{"class_12":0,"entrance":100}}'), ('{"weights":{"class_12":40.5,"entrance":59.5}}'), ('{"weights":{"class_12":"40","entrance":60}}'),
  ('{"weights":{"class_12":101,"entrance":-1}}'), ('{"weights":{"gate":100}}')) x(w);
select is(pg_temp.problem(x.w::jsonb), 'entrance_out_of', 'out of: ' || x.w) from (values
  ('{"entrance_out_of":0}'), ('{"entrance_out_of":100001}'), ('{"entrance_out_of":"800"}'), ('{"entrance_out_of":null}')) x(w);
select is(pg_temp.problem(x.w::jsonb), 'tie_breaks', 'tie breaks: ' || x.w) from (values
  ('{"tie_breaks":["older","older"]}'), ('{"tie_breaks":["younger"]}'), ('{"tie_breaks":[1]}')) x(w);
select is(pg_temp.problem(x.w::jsonb), 'conversions', 'conversions: ' || x.w) from (values
  ('{"conversions":[{"from":"gen","to":"sc"}]}'), ('{"conversions":[{"from":"st","to":"st"}]}'), ('{"conversions":[{"from":"st","to":"same"}]}'),
  ('{"conversions":[{"from":"pwd","to":"gen"}]}'), ('{"conversions":[{"from":"st","to":"sc"},{"from":"st","to":"sc"}]}'), ('{"conversions":[{"from":"st"}]}'),
  ('{"conversions":["st"]}'), ('{"conversions":[{"from":"st","to":"sc","x":1}]}')) x(w);
select is(pg_temp.problem(jsonb_build_object('conversions', (select jsonb_agg(jsonb_build_object('from', f, 'to', t))
  from unnest(array['ews', 'obc_ncl', 'sc', 'st']) f, unnest(array['gen', 'ews', 'obc_ncl', 'sc']) t where f <> t))), 'conversions', 'at most 12');

select is(pg_temp.problem('{"conversions":[{"from":"st","to":"sc"},{"from":"st","to":"gen"}]}'), 'conversions', 'a category stands on one row only: a second row could never move a seat');
select is(pg_temp.problem('{"conversions":[{"from":"st","to":"sc"},{"from":"sc","to":"gen"}]}'), 'ok', 'a chain through a second category is taken');

-- ---- saving -------------------------------------------------------------------------------------------------------------------
select is(pg_temp.save(10, 31, pg_temp.good(), 0), '{"status":"saved","version":1}'::jsonb, 'a merit officer saves the first version');
select is(pg_temp.save(10, 31, pg_temp.good(), 0), '{"status":"same","version":1}'::jsonb, 'equal to the latest');
select is(pg_temp.save(1, 31, pg_temp.good() || '{"tie_breaks":[]}', 1), '{"status":"saved","version":2}'::jsonb, 'the director saves the next');
select is(pg_temp.save(2, 31, pg_temp.good() || '{"tie_breaks":["older"]}', 1) ->> 'status', 'changed', 'somebody saved since');
select is(pg_temp.save(2, 31, pg_temp.good() || '{"weights":{"class_12":1}}', 2), '{"status":"bad_rules","problem":"weights_sum"}'::jsonb, 'bad rules name their fault');
select is((select string_agg(pg_temp.save(u, 31, pg_temp.good(), 2) ->> 'status', ',' order by u) from unnest(array[4, 5, 7, 8, 9, 11, 12, 21]) u),
  'no_access,no_access,no_access,no_access,no_access,no_access,no_access,no_access', 'nobody else saves them');
select is(pg_temp.save(1, 31, pg_temp.good(), 2, 'aal1') ->> 'status', 'no_access', 'not without a second factor');
select is((select count(*) from app.merit_rules), 2::bigint, 'two versions and no more');
select is(pg_temp.denied('merit_rules'), 11::bigint, 'each refusal left a denied row');

-- ---- reading ------------------------------------------------------------------------------------------------------------------
select is((select string_agg(k, ',' order by k) from jsonb_object_keys(pg_temp.read(1, 31)) k), 'academic_year,code,granted,latest,programme,versions', 'the keys');
select is(pg_temp.read(10, 31) #>> '{latest,version}', '2', 'the newest is latest');
select is((select string_agg(v ->> 'version', ',') from jsonb_array_elements(pg_temp.read(2, 31) -> 'versions') v), '2,1', 'newest first');
select is(pg_temp.read(1, 31) #>> '{versions,1,saved_by_name}', 'Staff 10', 'who saved');
select is(pg_temp.read(1, 32) -> 'latest', 'null'::jsonb, 'none yet');
select is((select string_agg(pg_temp.read(u, 31) ->> 'code', ',' order by u) from unnest(array[4, 5, 7, 8, 9, 11, 12, 21]) u),
  'no_access,no_access,no_access,no_access,no_access,no_access,no_access,no_access', 'nobody else reads them');
select is(pg_temp.read(1, 31, 'aal1') ->> 'code', 'mfa_required', 'not without a second factor');
select * from finish();
rollback;
