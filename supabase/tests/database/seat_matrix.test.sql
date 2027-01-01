-- R2-M8: seats by programme, intake and quota. Who reads what (only the merit officer and the director learn how many of a
-- category are taken), who saves, and that every refusal leaves a denied row.
begin;
select plan(47);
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
create function pg_temp.matrix(p_sub int, p_intake int default null, p_aal text default 'aal2') returns jsonb language sql as $$
  select pg_temp.call(p_sub, format('api.seat_matrix(%L)', case when p_intake is not null then pg_temp.uid(p_intake) end), p_aal) $$;
create function pg_temp.save(p_sub int, p_prog int, p_cells text, p_quota text default 'general', p_aal text default 'aal2') returns text language sql as $$
  select pg_temp.call(p_sub, format('api.save_seats(%L, %L, %L, %L::jsonb)', pg_temp.uid(p_prog), pg_temp.uid(41), p_quota, p_cells), p_aal) ->> 'status' $$;
create function pg_temp.prog(p jsonb, p_prog int) returns jsonb language sql as $$
  select x from jsonb_array_elements(p -> 'programmes') x where x ->> 'id' = pg_temp.uid(p_prog)::text $$;
create function pg_temp.seats(p_prog int, p_cat text, p_hor text default 'none', p_quota text default 'general') returns integer language sql as $$
  select sanctioned from app.seat_matrix where programme_id = pg_temp.uid(p_prog) and category = p_cat and horizontal = p_hor and quota = p_quota and intake_id = pg_temp.uid(41) $$;

insert into app.seat_matrix (id, tenant_id, programme_id, intake_id, category, horizontal, quota, sanctioned) values
  (pg_temp.uid(61), pg_temp.uid(900), pg_temp.uid(31), pg_temp.uid(41), 'gen', 'none', 'general', 5),
  (pg_temp.uid(62), pg_temp.uid(900), pg_temp.uid(31), pg_temp.uid(41), 'sc', 'none', 'general', 2),
  (pg_temp.uid(63), pg_temp.uid(900), pg_temp.uid(31), pg_temp.uid(41), 'sc', 'women', 'general', 1),
  (pg_temp.uid(64), pg_temp.uid(900), pg_temp.uid(31), pg_temp.uid(41), 'gen', 'none', 'management', 3),
  (pg_temp.uid(65), pg_temp.uid(900), pg_temp.uid(32), pg_temp.uid(41), 'gen', 'none', 'general', 4);
-- A published list for programme 1 (general quota) with one general and one SC seat given and one person left out, and a draft for programme 2.
insert into app.leads (id, tenant_id, enquiry_ref) select pg_temp.uid(100 + n), pg_temp.uid(900), 'NA-27-SM000' || n from generate_series(1, 4) n;
insert into app.applications (id, tenant_id, lead_id, intake_id, programme_ids, status)
select pg_temp.uid(200 + n), pg_temp.uid(900), pg_temp.uid(100 + n), pg_temp.uid(41), array[pg_temp.uid(31), pg_temp.uid(32)], 'docs_verified' from generate_series(1, 4) n;
insert into app.merit_rules (tenant_id, programme_id, intake_id, version, rules) values
  (pg_temp.uid(900), pg_temp.uid(31), pg_temp.uid(41), 1, '{}'), (pg_temp.uid(900), pg_temp.uid(32), pg_temp.uid(41), 1, '{}');
insert into app.merit_lists (id, tenant_id, programme_id, intake_id, round, category, published_at) values
  (pg_temp.uid(71), pg_temp.uid(900), pg_temp.uid(31), pg_temp.uid(41), 1, 'gen', now()),
  (pg_temp.uid(72), pg_temp.uid(900), pg_temp.uid(31), pg_temp.uid(41), 1, 'sc', now()),
  (pg_temp.uid(73), pg_temp.uid(900), pg_temp.uid(32), pg_temp.uid(41), 1, 'gen', null);
insert into app.merit_list_entries (tenant_id, merit_list_id, application_id, seat_matrix_id, rank_overall, rank_category, score, left_out) values
  (pg_temp.uid(900), pg_temp.uid(71), pg_temp.uid(201), pg_temp.uid(61), 1, 1, 90, null),
  (pg_temp.uid(900), pg_temp.uid(71), pg_temp.uid(203), null, null, null, null, 'no_class_12'),
  (pg_temp.uid(900), pg_temp.uid(72), pg_temp.uid(202), pg_temp.uid(62), 2, 1, 80, null),
  (pg_temp.uid(900), pg_temp.uid(73), pg_temp.uid(204), pg_temp.uid(65), 1, 1, 70, null);

select throws_ok($$insert into app.merit_list_entries (tenant_id, merit_list_id, application_id, rank_overall, score) values
  (pg_temp.uid(900), pg_temp.uid(73), pg_temp.uid(201), 3, 1)$$, '23514', null, 'an entry is ranked with all of rank, category rank and score, or left out');
select throws_ok($$insert into app.merit_lists (tenant_id, programme_id, intake_id, round, category, rule_version) values
  (pg_temp.uid(900), pg_temp.uid(31), pg_temp.uid(41), 1, 'st', 7)$$, '23503', null, 'a list points at a rule version that exists');

create function pg_temp.seat(p_app int, p_cell int, p_status text) returns void language sql as $$
  insert into app.seat_allocations (tenant_id, seat_matrix_id, application_id, lead_id, intake_id, status)
  values (pg_temp.uid(900), pg_temp.uid(p_cell), pg_temp.uid(200 + p_app), pg_temp.uid(100 + p_app), pg_temp.uid(41), p_status) $$;
select is(pg_temp.prog(pg_temp.matrix(1), 31) ->> 'filled', '0', 'R2-M9: a published list alone takes nothing');
-- Seats are taken by claims: one admitted in general, one held in SC.
select pg_temp.seat(1, 61, 'allocated');
select pg_temp.seat(2, 62, 'held');
update app.applications set status = 'admission_confirmed' where id = pg_temp.uid(201);

-- ---- who reads what ------------------------------------------------------------------------------------------------------------
select is(pg_temp.matrix(1) ->> 'intake_id', pg_temp.uid(41)::text, 'no intake given: the one that opened last');
select is(jsonb_array_length(pg_temp.matrix(1) -> 'programmes'), 2, 'the director sees both live programmes');
select is(pg_temp.prog(pg_temp.matrix(1), 31) - 'quotas' - 'id',
  '{"name": {"en": "BA Alpha", "hi": "Alpha hi"}, "can_manage": true, "detail": true, "total": 11, "filled": 2, "remaining": 9}'::jsonb, 'director: totals of programme 1');
select is((select string_agg(c ->> 'category' || '/' || (c ->> 'horizontal') || ' ' || (c ->> 'sanctioned') || ' ' || (c ->> 'filled') || ' ' || (c ->> 'remaining'), ', ' order by c ->> 'category', c ->> 'horizontal')
  from jsonb_array_elements(pg_temp.prog(pg_temp.matrix(1), 31) -> 'quotas' -> 0 -> 'cells') c), 'gen/none 5 1 4, sc/none 2 1 1, sc/women 1 0 1', 'director: cells with filled and remaining');
select is((select string_agg(c ->> 'category' || ' ' || (c ->> 'held') || ' ' || (c ->> 'confirmed'), ', ' order by c ->> 'category', c ->> 'horizontal')
  from jsonb_array_elements(pg_temp.prog(pg_temp.matrix(1), 31) -> 'quotas' -> 0 -> 'cells') c), 'gen 0 1, sc 1 0, sc 0 0', 'director: held and confirmed');
select is((select string_agg((q ->> 'quota') || ':' || (q -> 'published_at' <> 'null'::jsonb)::text, ',' order by q ->> 'quota')
  from jsonb_array_elements(pg_temp.prog(pg_temp.matrix(1), 31) -> 'quotas') q), 'general:true,management:false', 'each quota says when its list was published');
select is(pg_temp.prog(pg_temp.matrix(1), 32) ->> 'filled', '0', 'a draft list takes no seat');
select is((select string_agg(x ->> 'id', ',') from jsonb_array_elements(pg_temp.matrix(10) -> 'programmes') x), pg_temp.uid(31)::text, 'a merit officer sees only their programmes');
select is(pg_temp.prog(pg_temp.matrix(10), 31) ->> 'detail', 'true', 'with detail');
select is((select string_agg(x ->> 'id', ',') from jsonb_array_elements(pg_temp.matrix(12) -> 'programmes') x), pg_temp.uid(32)::text, 'and the other officer only theirs');
select is(pg_temp.prog(pg_temp.matrix(2), 31) - 'quotas' - 'id',
  '{"name": {"en": "BA Alpha", "hi": "Alpha hi"}, "can_manage": true, "detail": false, "total": 11, "filled": 2, "remaining": 9}'::jsonb, 'the administrator reads the three totals');
select is((select string_agg(distinct k, ',' order by k) from jsonb_array_elements(pg_temp.matrix(2) -> 'programmes') p,
  jsonb_array_elements(p -> 'quotas') q, jsonb_array_elements(q -> 'cells') c, jsonb_object_keys(c) k), 'category,horizontal,id,sanctioned', 'and cells with sanctioned alone');
select is((select count(*) from unnest(array[9, 3, 11]) u where not exists (select 1 from jsonb_array_elements(pg_temp.matrix(u) -> 'programmes') p where p ? 'quotas')
  and jsonb_array_length(pg_temp.matrix(u) -> 'programmes') = 2), 3::bigint, 'the leadership viewer, the DPO and accounts: totals only');
select ok(pg_temp.matrix(9)::text !~* '"(gen|ews|obc_ncl|sc|st)"|categor|horizontal|women', 'no word for a category anywhere in what the leadership viewer gets');
select is(pg_temp.matrix(u) ->> 'code', 'no_access', 'refused: ' || u) from unnest(array[4, 5, 7, 8, 21]) u;
select is(pg_temp.matrix(1, null, 'aal1') ->> 'code', 'mfa_required', 'no second factor: refused');
select is(pg_temp.matrix(1, 99) ->> 'code', 'no_access', 'an intake that does not exist is refused');
select is(pg_temp.denied('seat_matrix'), 7::bigint, 'each refusal left a denied row');

-- ---- who saves -----------------------------------------------------------------------------------------------------------------
select is(pg_temp.save(10, 31, '[{"category":"ews","horizontal":"none","sanctioned":2}]'), 'saved', 'a merit officer saves seats of their programme');
select is(pg_temp.seats(31, 'ews'), 2, 'the cell is there');
select is(pg_temp.seats(31, 'gen'), 5, 'a cell not named stays');
select is(pg_temp.save(10, 32, '[{"category":"gen","horizontal":"none","sanctioned":9}]'), 'no_access', 'not another programme');
select is(pg_temp.save(9, 31, '[{"category":"gen","horizontal":"none","sanctioned":9}]'), 'no_access', 'not the leadership viewer');
select is(pg_temp.save(5, 31, '[{"category":"gen","horizontal":"none","sanctioned":9}]'), 'no_access', 'not a counsellor');
select is(pg_temp.save(1, 31, '[{"category":"gen","horizontal":"none","sanctioned":9}]', 'general', 'aal1'), 'no_access', 'not without a second factor');
select is(pg_temp.save(1, 33, '[{"category":"gen","horizontal":"none","sanctioned":9}]'), 'no_access', 'not a removed programme');
select is((select string_agg(pg_temp.save(1, 31, c.cells), ',' order by c.n) from (values
  (1, '[]'), (2, '{}'), (3, '[{"category":"x","horizontal":"none","sanctioned":1}]'), (4, '[{"category":"gen","horizontal":"x","sanctioned":1}]'),
  (5, '[{"category":"gen","horizontal":"none","sanctioned":-1}]'), (6, '[{"category":"gen","horizontal":"none","sanctioned":10001}]'),
  (7, '[{"category":"gen","horizontal":"none","sanctioned":1.5}]'), (8, '[{"category":"gen","horizontal":"none","sanctioned":"1"}]'),
  (9, '[{"category":"gen","horizontal":"none","sanctioned":1},{"category":"gen","horizontal":"none","sanctioned":2}]'), (10, '[1]')) c(n, cells)),
  'bad_input,bad_input,bad_input,bad_input,bad_input,bad_input,bad_input,bad_input,bad_input,bad_input', 'bad cells are refused');
select is(pg_temp.save(1, 31, '[{"category":"gen","horizontal":"none","sanctioned":1}]', 'x'), 'bad_input', 'an unknown quota');
select is(pg_temp.save(1, 31, '[{"category":"sc","horizontal":"women","sanctioned":0},{"category":"gen","horizontal":"none","sanctioned":0}]'), 'below_filled', 'fewer than a published list has given');
select is(pg_temp.seats(31, 'sc', 'women'), 1, 'and none of that call is kept');
select is(pg_temp.save(1, 31, '[{"category":"gen","horizontal":"none","sanctioned":1}]'), 'saved', 'down to what is given');
-- The administrator may not learn the number by trying smaller ones: after a list is published, they only add.
select is(pg_temp.save(2, 31, '[{"category":"sc","horizontal":"none","sanctioned":1}]'), 'below_filled', 'the administrator cannot lower a cell of a published quota, whatever is taken');
select is(pg_temp.save(2, 31, '[{"category":"sc","horizontal":"none","sanctioned":10000}]'), 'saved', 'but can add seats');
select is(pg_temp.save(2, 31, '[{"category":"gen","horizontal":"none","sanctioned":1}]', 'management'), 'saved', 'and change a quota with no published list');
select is(pg_temp.save(2, 31, '[{"category":"gen","horizontal":"none","sanctioned":0}]', 'management'), 'saved', 'down to none');
-- R2-M9: once a seat of a quota was given, somebody who may not read what is taken only adds, even after it is released.
select pg_temp.save(2, 31, '[{"category":"gen","horizontal":"none","sanctioned":3}]', 'management');
select pg_temp.seat(3, 64, 'allocated');
select is(pg_temp.save(2, 31, '[{"category":"gen","horizontal":"none","sanctioned":2}]', 'management'), 'below_filled', 'the administrator only adds once a seat was given');
update app.seat_allocations set status = 'released', released_reason = 'cancelled' where seat_matrix_id = pg_temp.uid(64);
select is(pg_temp.save(2, 31, '[{"category":"gen","horizontal":"none","sanctioned":2}]', 'management'), 'below_filled', 'and after it was released');
select is(pg_temp.save(10, 31, '[{"category":"gen","horizontal":"none","sanctioned":1}]', 'management'), 'saved', 'the merit officer reads what is taken and may lower');
insert into app.merit_list_entries (tenant_id, merit_list_id, application_id, seat_matrix_id, rank_overall, rank_category, score)
values (pg_temp.uid(900), pg_temp.uid(72), pg_temp.uid(204), pg_temp.uid(63), 5, 2, 10);
select is(pg_temp.save(10, 31, '[{"category":"sc","horizontal":"women","sanctioned":0}]'), 'below_filled', 'a published winner with no offer yet is promised a seat');
select is(pg_temp.denied('seats'), 21::bigint, 'each refusal left a denied row');
select * from finish();
rollback;
