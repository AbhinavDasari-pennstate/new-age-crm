-- R2-M8: entrance scores. Candidates leave as ids and a sealed roll number; only the web server imports, only when the checksum
-- holds, only for a merit officer of every programme named. The export of a person carries their scores and their published place.
begin;
select plan(37);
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
create function pg_temp.svc(p_stmt text) returns jsonb language sql as $fn$
  select case when v like 'error:%' then jsonb_build_object('status', v) else v::jsonb end
  from pg_temp.val(null, format('select (%s)::text', p_stmt), null, 'service_role') v
$fn$;
create function pg_temp.sum_of(p text) returns text language sql as $$ select encode(sha256(convert_to(p, 'utf8')), 'hex') $$;
-- p_scores as application number and score. The sums are worked out, never written.
create function pg_temp.imp(p_actor int, p_scores text, p_progs int[] default '{31}', p_expected text default null, p_label text default 'CUET UG 2027',
  p_errors text default '[{"row": 2, "reason": "no_score"}]') returns jsonb language sql as $fn$
  select pg_temp.svc(format('api.svc_import_scores(%L, %L, %L::uuid[], %L, %L, %L, %L, %s, %L::jsonb, %L::jsonb, %L::jsonb)',
    pg_temp.uid(p_actor), pg_temp.uid(41), (select array_agg(pg_temp.uid(x)) from unnest(p_progs) x), p_label,
    coalesce(p_expected, pg_temp.sum_of('file')), pg_temp.sum_of('file'), 'Score', 3, p_scores, '{"all": 3, "no_score": 1}', p_errors))
$fn$;
create function pg_temp.sc(p_app int, p_score text) returns text language sql as $$
  select format('{"application_id": %s, "score": %s}', to_jsonb(pg_temp.uid(p_app)), p_score) $$;
create function pg_temp.scores(p_a text, p_b text default null) returns text language sql as $$ select '[' || concat_ws(',', p_a, p_b) || ']' $$;
create function pg_temp.cands(p_sub int, p_progs int[] default '{31}', p_aal text default 'aal2') returns jsonb language sql as $fn$
  select pg_temp.call(p_sub, format('api.score_candidates(%L, %L::uuid[])', pg_temp.uid(41), (select array_agg(pg_temp.uid(x)) from unnest(p_progs) x)), p_aal)
$fn$;
create function pg_temp.list(p_sub int, p_aal text default 'aal2') returns jsonb language sql as $$ select pg_temp.call(p_sub, 'api.score_imports()', p_aal) $$;

-- L1 applied to programmes 1 and 2, L2 to programme 1, L3 is restricted, L4 merged into L1, L5 a draft, L6 withdrawn, L7 rejected,
-- L8 applied to the older intake, L9 to programme 2 only.
insert into app.leads (id, tenant_id, enquiry_ref, first_name, duplicate_of, restricted_at, erasure_state)
select pg_temp.uid(100 + n), pg_temp.uid(900), 'NA-27-SI000' || n, 'Zzname' || n, case when n = 4 then pg_temp.uid(101) end,
  case when n = 3 then now() end, case when n = 3 then 'restricted' else 'none' end from generate_series(1, 9) n;
insert into app.applications (id, tenant_id, lead_id, intake_id, programme_ids, status, application_number, submitted_at)
select pg_temp.uid(200 + v.n), pg_temp.uid(900), pg_temp.uid(100 + v.n), pg_temp.uid(v.intake), v.progs, v.status, 'APP-' || v.n, case when v.status <> 'draft' then now() end
from (values (1, 41, array[pg_temp.uid(31), pg_temp.uid(32)], 'docs_verified'), (2, 41, array[pg_temp.uid(31)], 'submitted'),
  (3, 41, array[pg_temp.uid(31)], 'submitted'), (4, 41, array[pg_temp.uid(31)], 'submitted'), (5, 41, array[pg_temp.uid(31)], 'draft'),
  (6, 41, array[pg_temp.uid(31)], 'withdrawn'), (7, 41, array[pg_temp.uid(31)], 'rejected'), (8, 42, array[pg_temp.uid(31)], 'submitted'),
  (9, 41, array[pg_temp.uid(32)], 'submitted')) v(n, intake, progs, status);
insert into app.academic_records (tenant_id, lead_id, kind, roll_number_enc) values (pg_temp.uid(900), pg_temp.uid(101), 'test', decode('ab01', 'hex'));

-- ---- candidates ---------------------------------------------------------------------------------------------------------------
select is((select string_agg(right(c ->> 'application_id', 3), ',' order by c ->> 'application_id') from jsonb_array_elements(pg_temp.cands(10) -> 'candidates') c),
  '201,202', 'sent applications of the programme and intake, live profiles only');
select is((select string_agg(k, ',' order by k) from jsonb_object_keys(pg_temp.cands(10) #> '{candidates,0}') k),
  'application_id,application_number,lead_id,programme_ids,roll_enc', 'ids, the number and the sealed roll number, no name, category or score');
select is(pg_temp.cands(10) #>> '{candidates,0,roll_enc}', E'\\xab01', 'the roll number is the ciphertext');
select is(pg_temp.cands(10) #> '{candidates,0,programme_ids}', to_jsonb(array[pg_temp.uid(31)]), 'only the programmes named');
select ok(pg_temp.cands(10)::text !~ 'Zzname', 'no name');
select is((select count(*) from app.audit_log where action = 'privileged_read' and detail ->> 'kind' = 'score_candidates'), 5::bigint, 'one privileged read for each call');
select is((select string_agg(pg_temp.cands(u) ->> 'code', ',' order by u) from unnest(array[1, 2, 5, 9, 12, 21]) u),
  'no_access,no_access,no_access,no_access,no_access,no_access', 'only a merit officer of the programme');
select is(pg_temp.cands(10, '{31,32}') ->> 'code', 'no_access', 'every programme named');
select is(pg_temp.cands(10, '{31}', 'aal1') ->> 'code', 'mfa_required', 'with a second factor');
select is(pg_temp.cands(10, '{}') ->> 'code', 'no_access', 'some programme');

-- ---- import -------------------------------------------------------------------------------------------------------------------
select is(pg_temp.imp(10, pg_temp.scores(pg_temp.sc(201, '612')), '{31}', pg_temp.sum_of('another file')) ->> 'status', 'checksum', 'the checksums differ');
select is((select count(*) from app.score_imports) + (select count(*) from app.entrance_scores), 0::bigint, 'nothing stored');
select is(pg_temp.denied('score_import'), 1::bigint, 'one denied row');
select ok((select bool_and(a::text !~ pg_temp.sum_of('another file') and a::text !~ pg_temp.sum_of('file')) from app.audit_log a), 'no sum in the audit log');
select is(pg_temp.val(pg_temp.uid(10), format('select (api.svc_import_scores(%L, %L, array[%L]::uuid[], %L, %L, %L, %L, 1, %L::jsonb, %L::jsonb, %L::jsonb))::text',
  pg_temp.uid(10), pg_temp.uid(41), pg_temp.uid(31), 'x', 'a', 'a', 'h', '[]', '{}', '[]')), 'error:42501', 'a merit officer cannot call it with their own token');
select is((select string_agg(pg_temp.imp(u, pg_temp.scores(pg_temp.sc(201, '612'))) ->> 'status', ',' order by u) from unnest(array[1, 2, 5, 12]) u),
  'no_access,no_access,no_access,no_access', 'the acting person must be a merit officer of the programme');
select is(pg_temp.imp(10, pg_temp.scores(pg_temp.sc(201, '612')), '{31,32}') ->> 'status', 'no_access', 'of every programme named');
select is((select string_agg(pg_temp.imp(10, c.s) ->> 'status', ',' order by c.n) from (values
  (1, pg_temp.scores(pg_temp.sc(201, '1'), pg_temp.sc(209, '1'))), (2, pg_temp.scores(pg_temp.sc(203, '1'))), (3, pg_temp.scores(pg_temp.sc(208, '1'))),
  (4, pg_temp.scores(pg_temp.sc(201, '1.000000001'))), (5, pg_temp.scores(pg_temp.sc(201, '100001'))), (6, pg_temp.scores(pg_temp.sc(201, '-1'))),
  (7, pg_temp.scores(pg_temp.sc(201, '"1"'))), (8, pg_temp.scores(pg_temp.sc(201, '1'), pg_temp.sc(201, '2'))), (9, '{}'), (10, '[{"application_id":"x","score":1}]')) c(n, s)),
  'bad_input,bad_input,bad_input,bad_input,bad_input,bad_input,bad_input,bad_input,bad_input,bad_input', 'an application that is not a candidate, or a bad score, refuses the whole call');
select is((select string_agg(x, ',') from (values (pg_temp.imp(10, '[]', '{31}', null, '') ->> 'status'),
  (pg_temp.imp(10, '[]', '{31}', null, 'l', '[{"row": 2, "reason": "Zzname"}]') ->> 'status')) v(x)), 'bad_input,bad_input', 'a label and errors of the words allowed only');
select is(pg_temp.imp(10, '[]') ->> 'status', 'nothing_matched', 'no score matched');
select is((select count(*) from app.score_imports) + (select count(*) from app.entrance_scores), 0::bigint, 'nothing stored by any refusal');
select is(pg_temp.imp(10, pg_temp.scores(pg_temp.sc(201, '612.5'), pg_temp.sc(202, '700.12345678'))) - 'import_id', '{"status":"imported","matched":2}'::jsonb, 'imported');
select is((select string_agg(right(application_id::text, 3) || ':' || right(programme_id::text, 2) || ':' || score, ',' order by application_id) from app.entrance_scores),
  '201:31:612.5,202:31:700.12345678', 'each score on the named programmes the application chose');
select is(pg_temp.imp(10, pg_temp.scores(pg_temp.sc(201, '650')), '{31}', upper(pg_temp.sum_of('file'))) ->> 'status', 'imported', 'a second file, capitals forgiven');
select is((select score from app.entrance_scores where application_id = pg_temp.uid(201)), 650::numeric, 'the newer value replaces the older');
select is((select count(*) from app.score_imports), 2::bigint, 'the older import stays');
select ok((select bool_and(concat_ws(' ', a.fields::text, a.reason, a.detail::text) !~ 'CUET|612\.5|\m650\M') from app.audit_log a where a.table_name in ('score_imports', 'entrance_scores')), 'the audit log holds field names, never values');

-- ---- reading the imports --------------------------------------------------------------------------------------------------------
select is(jsonb_array_length(pg_temp.list(10) -> 'imports'), 2, 'the merit officer reads the imports of their programme');
select is(pg_temp.list(10) #>> '{imports,0,by_name}', 'Staff 10', 'with who made it');
select is(jsonb_array_length(pg_temp.list(12) -> 'imports'), 0, 'not those of another programme');
select is(jsonb_array_length(pg_temp.list(1) -> 'imports'), 2, 'the director reads all');
select is((select string_agg(pg_temp.list(u) ->> 'code', ',' order by u) from unnest(array[2, 4, 5, 8, 9]) u), 'no_access,no_access,no_access,no_access,no_access', 'nobody else');
select is(pg_temp.list(1, 'aal1') ->> 'code', 'mfa_required', 'not without a second factor');

-- ---- the person's own file and the clock ------------------------------------------------------------------------------------------
select is((app.privacy_export_rows(pg_temp.uid(101)) -> 'entrance_scores' -> 0) - 'at', '{"programme":"BA Alpha","score":650,"label":"CUET UG 2027"}'::jsonb, 'the export has their scores and the import''s label');
insert into app.merit_rules (tenant_id, programme_id, intake_id, version, rules) values (pg_temp.uid(900), pg_temp.uid(31), pg_temp.uid(41), 1, '{}');
insert into app.merit_lists (id, tenant_id, programme_id, intake_id, round, category) values (pg_temp.uid(71), pg_temp.uid(900), pg_temp.uid(31), pg_temp.uid(41), 1, 'obc_ncl');
insert into app.merit_list_entries (tenant_id, merit_list_id, application_id, rank_overall, rank_category, score) values (pg_temp.uid(900), pg_temp.uid(71), pg_temp.uid(201), 3, 1, 88.5);
select is(app.privacy_export_rows(pg_temp.uid(101)) -> 'merit_places', '[]'::jsonb, 'a draft is never in it');
update app.merit_lists set published_at = now() where id = pg_temp.uid(71);
select is((app.privacy_export_rows(pg_temp.uid(101)) -> 'merit_places' -> 0) - 'published_at',
  '{"programme":"BA Alpha","academic_year":"2027-28","rank_overall":3,"score":88.5,"left_out":null}'::jsonb, 'their place once published, and no category or quota: the file never opens those');
update app.applications set created_at = now() - interval '900 days', updated_at = now() - interval '900 days' where id = pg_temp.uid(202);
update app.entrance_scores set created_at = now() - interval '1 day', updated_at = now() - interval '1 day' where application_id = pg_temp.uid(202);
select ok(app.application_last_processing(pg_temp.uid(102)) > now() - interval '2 days', 'an entrance score counts for the retention clock');
select * from finish();
rollback;
