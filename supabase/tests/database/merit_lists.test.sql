-- R2-M8: merit lists. Who is on a list and with what facts, what the draft save takes and refuses, the five lists and the
-- waitlists, what the list and home pages are told, and the seats left after a publish.
--
-- Programme 31 holds the small contract fixture. Its answer of api.merit_inputs and its list of entries below are the SAME two
-- literals as in packages/core/src/merit/contract.test.ts, which feeds the first to the engine and expects the second. Change
-- both files together.
begin;
select plan(82);
set local timezone = 'UTC';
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
create function pg_temp.call(p_sub int, p_call text, p_aal text default 'aal2') returns jsonb
language sql as $fn$
  select case when v like 'error:%' then jsonb_build_object('code', v, 'status', v) else v::jsonb end
  from pg_temp.val(pg_temp.uid(p_sub), format('select (%s)::text', p_call), p_aal) v
$fn$;
create function pg_temp.svc(p_stmt text) returns jsonb language sql as $fn$
  select case when v like 'error:%' then jsonb_build_object('status', v) else v::jsonb end
  from pg_temp.val(null, format('select (%s)::text', p_stmt), null, 'service_role') v
$fn$;
create function pg_temp.after(p_change text, p_stmt text) returns text language plpgsql as $fn$
declare r text;
begin
  begin
    execute p_change;
    execute p_stmt into r;
    raise exception using errcode = 'P0099', message = r;
  exception when sqlstate 'P0099' then
    get stacked diagnostics r = message_text;
  end;
  return r;
end
$fn$;

-- Staff: 01 director, 05 counsellor, 10 merit officer of programmes 31, 32 and 33, 12 merit officer of programme 32 alone.
insert into app.tenants (id, name) values (pg_temp.uid(900), 'College One'), (pg_temp.uid(901), 'College Two');
insert into app.settings (singleton, tenant_id) values (true, pg_temp.uid(900));
insert into app.programmes (id, tenant_id, name, level, name_hi) values
  (pg_temp.uid(31), pg_temp.uid(900), 'BA Alpha', 'UG', 'Alpha hi'), (pg_temp.uid(32), pg_temp.uid(900), 'BA Beta', 'UG', null),
  (pg_temp.uid(33), pg_temp.uid(900), 'BA Empty', 'UG', null);
insert into app.intakes (id, tenant_id, academic_year, opens_on, closes_on) values
  (pg_temp.uid(41), pg_temp.uid(900), '2027-28', current_date - 10, current_date + 100),
  (pg_temp.uid(42), pg_temp.uid(900), '2026-27', current_date - 400, current_date - 300);
insert into app.teams (id, tenant_id, name) values (pg_temp.uid(50), pg_temp.uid(900), 'Team A');
insert into auth.users (id, email) select pg_temp.uid(n), 'u' || n || '@merit.invalid' from unnest(array[1, 5, 10, 12]) n;
insert into app.staff_users (id, tenant_id, name) select pg_temp.uid(n), pg_temp.uid(900), 'Staff ' || n from unnest(array[1, 5, 10, 12]) n;
insert into app.memberships (tenant_id, staff_user_id, role_id, team_id, programme_ids)
select pg_temp.uid(900), pg_temp.uid(v.n), (select id from app.roles where code = v.role), v.team, v.progs
from (values
  (1, 'DIR', null::uuid, '{}'::uuid[]), (5, 'CNS', pg_temp.uid(50), '{}'),
  (10, 'MOF', null, array[pg_temp.uid(31), pg_temp.uid(32), pg_temp.uid(33)]), (12, 'MOF', null, array[pg_temp.uid(32)])
) as v(n, role, team, progs);

-- A person n: lead 100+n, application 200+n "A-n", sent on day n of January at 10:00.
create function pg_temp.person(n int, p_prog int, p_mark numeric default null, p_category text default null, p_proven boolean default true,
  p_gender text default 'male', p_status text default 'docs_verified', p_quota text default 'general', p_intake int default 41, p_tenant int default 900) returns void
language plpgsql as $fn$
begin
  insert into app.leads (id, tenant_id, enquiry_ref, first_name, last_name, dob_declared)
  values (pg_temp.uid(100 + n), pg_temp.uid(p_tenant), 'NA-27-ML' || lpad(n::text, 4, '0'), 'First' || n, 'Last' || n, date '2008-01-01' + n);
  insert into app.applications (id, tenant_id, lead_id, intake_id, programme_ids, status, quota, application_number, submitted_at)
  values (pg_temp.uid(200 + n), pg_temp.uid(p_tenant), pg_temp.uid(100 + n), pg_temp.uid(p_intake), array[pg_temp.uid(p_prog)], p_status, p_quota,
    'A-' || n, timestamptz '2027-01-01 10:00:00+00' + (n - 1) * interval '1 day');
  if p_mark is not null then
    insert into app.academic_records (tenant_id, lead_id, kind, percentage) values (pg_temp.uid(p_tenant), pg_temp.uid(100 + n), 'class_12', p_mark);
  end if;
  insert into app.applicants (lead_id, tenant_id, gender) values (pg_temp.uid(100 + n), pg_temp.uid(p_tenant), p_gender);
  if p_category is not null then
    insert into app.applicant_sensitive (lead_id, tenant_id, category) values (pg_temp.uid(100 + n), pg_temp.uid(p_tenant), p_category);
    if p_proven then
      insert into app.documents (tenant_id, application_id, doc_type, s3_key, scan_status, verification_status)
      values (pg_temp.uid(p_tenant), pg_temp.uid(200 + n), 'category_certificate', format('documents/%s', 200 + n), 'clean', 'verified');
    end if;
  end if;
end
$fn$;
create function pg_temp.cell(p_id int, p_prog int, p_category text, p_seats int, p_horizontal text default 'none', p_quota text default 'general') returns void language sql as $$
  insert into app.seat_matrix (id, tenant_id, programme_id, intake_id, category, horizontal, quota, sanctioned)
  values (pg_temp.uid(p_id), pg_temp.uid(900), pg_temp.uid(p_prog), pg_temp.uid(41), p_category, p_horizontal, p_quota, p_seats) $$;
create function pg_temp.rules(p_prog int, p_version int, p_rules text) returns void language sql as $$
  insert into app.merit_rules (tenant_id, programme_id, intake_id, version, rules)
  values (pg_temp.uid(900), pg_temp.uid(p_prog), pg_temp.uid(41), p_version, p_rules::jsonb) $$;
create function pg_temp.inputs(p_prog int, p_sub int default 10, p_quota text default 'general') returns jsonb language sql as $$
  select pg_temp.call(p_sub, format('api.merit_inputs(%L, %L, %L)', pg_temp.uid(p_prog), pg_temp.uid(41), p_quota)) $$;
create function pg_temp.hash_of(p_prog int, p_app int) returns text language sql as $$
  select x ->> 'hash' from jsonb_array_elements(pg_temp.inputs(p_prog) -> 'applicants') x where x ->> 'application_id' = pg_temp.uid(p_app)::text $$;
create function pg_temp.save(p_actor int, p_prog int, p_entries jsonb, p_version int default 1, p_quota text default 'general') returns text language sql as $$
  select pg_temp.svc(format('api.svc_save_merit_draft(%L, %L, %L, %L, %s, %L::jsonb)', pg_temp.uid(p_actor), pg_temp.uid(p_prog), pg_temp.uid(41), p_quota, p_version, p_entries)) ->> 'status' $$;
create function pg_temp.list(p_sub int, p_prog int, p_show text default 'all', p_limit int default 50, p_offset int default 0) returns jsonb language sql as $$
  select pg_temp.call(p_sub, format('api.merit_list(%L, %L, %L, %L, %s, %s)', pg_temp.uid(p_prog), pg_temp.uid(41), 'general', p_show, p_limit, p_offset)) $$;
create function pg_temp.numbers(p jsonb) returns text language sql as $$
  select coalesce(string_agg(x ->> 'application_number', ',' order by n), '') from jsonb_array_elements(p -> 'rows') with ordinality t(x, n) $$;

-- ---- the contract with the engine (programme 31) -------------------------------------------------------------------------------
select pg_temp.person(1, 31, 91.20, null, true, 'female');
select pg_temp.person(2, 31, 80, 'sc');
select pg_temp.person(3, 31, 70);
select pg_temp.cell(61, 31, 'gen', 1);
select pg_temp.cell(62, 31, 'sc', 1);
select pg_temp.rules(31, 1, '{"weights": {"class_12": 40, "entrance": 60}, "entrance_out_of": 800, "tie_breaks": ["older"], "conversions": []}');
insert into app.score_imports (id, tenant_id, intake_id, programme_ids, label, sha256, heading, rows_total, matched)
values (pg_temp.uid(70), pg_temp.uid(900), pg_temp.uid(41), array[pg_temp.uid(31)], 'Test 2027', encode(sha256('file'), 'hex'), 'Score', 2, 2);
insert into app.entrance_scores (tenant_id, application_id, programme_id, score, import_id)
values (pg_temp.uid(900), pg_temp.uid(201), pg_temp.uid(31), 612, pg_temp.uid(70)), (pg_temp.uid(900), pg_temp.uid(202), pg_temp.uid(31), 500, pg_temp.uid(70));

create temp table got as select pg_temp.inputs(31) as v;
-- The hashes are of the facts, so the literal names them h-1, h-2, h-3 and the real ones are put in for the save.
create temp table hashes as
  select 'h-' || right(x ->> 'application_number', 1) as name, x ->> 'hash' as hash from got, jsonb_array_elements(v -> 'applicants') x;
select is((select count(*) from hashes where hash ~ '^[0-9a-f]{64}:[0-9a-f]{64}$'), 3::bigint, 'each applicant has a hash of the seats and of their facts');
select is(
  (select v || jsonb_build_object('applicants', (select jsonb_agg(x || jsonb_build_object('hash', h.name) order by n)
     from jsonb_array_elements(v -> 'applicants') with ordinality t(x, n) join hashes h on h.hash = x ->> 'hash')) from got),
  $j${"granted": true, "code": "ok", "rule_version": 1,
    "rules": {"weights": {"class_12": 40, "entrance": 60}, "entrance_out_of": 800, "tie_breaks": ["older"], "conversions": []},
    "cells": [
      {"id": "00000000-0000-4000-8000-000000000061", "category": "gen", "horizontal": "none", "sanctioned": 1},
      {"id": "00000000-0000-4000-8000-000000000062", "category": "sc", "horizontal": "none", "sanctioned": 1}],
    "applicants": [
      {"application_id": "00000000-0000-4000-8000-000000000201", "application_number": "A-1", "category": "gen", "horizontals": ["women"],
       "class_10": null, "class_12": "91.20", "degree": null, "entrance": "612", "born": "2008-01-02", "sent_at": "2027-01-01T10:00:00+00:00", "hash": "h-1"},
      {"application_id": "00000000-0000-4000-8000-000000000202", "application_number": "A-2", "category": "sc", "horizontals": [],
       "class_10": null, "class_12": "80.00", "degree": null, "entrance": "500", "born": "2008-01-03", "sent_at": "2027-01-02T10:00:00+00:00", "hash": "h-2"},
      {"application_id": "00000000-0000-4000-8000-000000000203", "application_number": "A-3", "category": "gen", "horizontals": [],
       "class_10": null, "class_12": "70.00", "degree": null, "entrance": null, "born": "2008-01-04", "sent_at": "2027-01-03T10:00:00+00:00", "hash": "h-3"}]}$j$::jsonb,
  'the whole answer of api.merit_inputs');
select is((select count(*) from app.audit_log where action = 'privileged_read' and detail ->> 'kind' = 'merit_inputs' and (detail ->> 'count')::int = 3), 1::bigint,
  'one privileged_read row for the call');

create temp table literal as select $j$[
  {"application_id": "00000000-0000-4000-8000-000000000201", "category": "gen", "rank_overall": 1, "rank_category": 1, "score": 82.38,
   "seat_matrix_id": "00000000-0000-4000-8000-000000000061", "parts": {"class_12": "91.20", "entrance": "612"}, "tied_by": null, "input_hash": "h-1", "left_out": null},
  {"application_id": "00000000-0000-4000-8000-000000000202", "category": "sc", "rank_overall": 2, "rank_category": 1, "score": 69.5,
   "seat_matrix_id": "00000000-0000-4000-8000-000000000062", "parts": {"class_12": "80.00", "entrance": "500"}, "tied_by": null, "input_hash": "h-2", "left_out": null},
  {"application_id": "00000000-0000-4000-8000-000000000203", "category": "gen", "rank_overall": null, "rank_category": null, "score": null,
   "seat_matrix_id": null, "parts": {"class_12": "70.00"}, "tied_by": null, "input_hash": "h-3", "left_out": "no_entrance"}]$j$::jsonb as v;
select is(pg_temp.save(10, 31, (select jsonb_agg(e || jsonb_build_object('input_hash', h.hash)) from literal, jsonb_array_elements(v) e join hashes h on h.name = e ->> 'input_hash')),
  'saved', 'the engine''s literal answer is saved');
select is(
  (select jsonb_agg(jsonb_build_object('application_id', e.application_id, 'category', l.category, 'rank_overall', e.rank_overall, 'rank_category', e.rank_category,
     'score', e.score, 'seat_matrix_id', e.seat_matrix_id, 'parts', e.parts, 'tied_by', e.tied_by, 'input_hash', h.name, 'left_out', e.left_out) order by e.application_id)
   from app.merit_list_entries e join app.merit_lists l on l.id = e.merit_list_id join hashes h on h.hash = e.input_hash
   where l.programme_id = pg_temp.uid(31)),
  (select v from literal), 'and kept as it was sent, each in the list of its category');
select is((select count(*) || '/' || count(distinct category) || '/' || count(distinct run_id) || '/' || min(rule_version) || max(rule_version) || '/' || count(published_at)
  from app.merit_lists where programme_id = pg_temp.uid(31)), '5/5/1/11/0', 'five lists, one run, the rule version on each, none published');

-- ---- who is on a list (programme 32) ------------------------------------------------------------------------------------------
select pg_temp.person(11, 32, 90);
select pg_temp.person(12, 32, 80, 'sc');
select pg_temp.person(13, 32, 70, 'obc_ncl', false);
select pg_temp.person(14, 32, 60, 'sc');
select pg_temp.person(15, 32, 50, 'st');
select pg_temp.person(16, 32, 40);
-- Nobody of these is on it: every other status, another quota, another intake, restricted, frozen, removed, merged, another college.
select pg_temp.person(20 + n::int, 32, 99, p_status => s) from unnest(array['draft', 'submitted', 'fee_paid', 'under_scrutiny', 'under_review', 'shortlisted', 'offer_issued',
  'accepted', 'fee_received', 'checks_complete', 'admission_confirmed', 'erp_handover_acknowledged', 'withdrawn', 'rejected', 'waitlisted']) with ordinality t(s, n);
select pg_temp.person(40, 32, 99, p_quota => 'nri');
select pg_temp.person(41, 32, 99, p_intake => 42);
select pg_temp.person(n, 32, 99) from unnest(array[42, 43, 44, 45]) n;
update app.leads set erasure_state = 'restricted', restricted_at = now() where id = pg_temp.uid(142);
update app.leads set frozen_at = now() where id = pg_temp.uid(143);
update app.leads set deleted_at = now() where id = pg_temp.uid(144);
update app.leads set duplicate_of = pg_temp.uid(111) where id = pg_temp.uid(145);
select pg_temp.person(46, 32, 99, p_tenant => 901);
-- A second application of person 11, sent later: the one sent first counts.
insert into app.applications (id, tenant_id, lead_id, intake_id, programme_ids, status, application_number, submitted_at)
values (pg_temp.uid(251), pg_temp.uid(900), pg_temp.uid(111), pg_temp.uid(41), array[pg_temp.uid(32), pg_temp.uid(31)], 'docs_verified', 'A-51', '2027-03-01 10:00:00+00');
select pg_temp.cell(71, 32, 'gen', 1);
select pg_temp.cell(72, 32, 'sc', 1);
select pg_temp.cell(73, 32, 'ews', 2);
select pg_temp.cell(74, 32, 'st', 0);
select pg_temp.cell(75, 32, 'gen', 1, 'none', 'management');
select pg_temp.rules(32, 1, '{"weights": {"class_12": 100}, "tie_breaks": [], "conversions": []}');

select is((select string_agg(x ->> 'application_number', ',' order by x ->> 'application_number') from jsonb_array_elements(pg_temp.inputs(32) -> 'applicants') x),
  'A-11,A-12,A-13,A-14,A-15,A-16', 'documents verified, this quota and intake, live profiles of this college, one application a person');
select is((select string_agg(x ->> 'category', ',' order by x ->> 'application_number') from jsonb_array_elements(pg_temp.inputs(32) -> 'applicants') x),
  'gen,sc,gen,sc,st,gen', 'a category counts only with its certificate verified');
insert into app.applicant_sensitive (lead_id, tenant_id, pwd_type_enc) values (pg_temp.uid(116), pg_temp.uid(900), '\x01');
update app.applicants set gender = 'female' where lead_id = pg_temp.uid(111);
create function pg_temp.horizontals(p_app int) returns text language sql as $$
  select (x -> 'horizontals')::text from jsonb_array_elements(pg_temp.inputs(32) -> 'applicants') x where x ->> 'application_id' = pg_temp.uid(p_app)::text $$;
select is(pg_temp.horizontals(216), '[]', 'a disability with no verified certificate does not count');
select is(pg_temp.horizontals(211), '["women"]', 'women is from the gender given');
insert into app.documents (tenant_id, application_id, doc_type, s3_key, scan_status, verification_status)
values (pg_temp.uid(900), pg_temp.uid(216), 'pwd_certificate', format('documents/%s', 216), 'clean', 'verified');
select is(pg_temp.horizontals(216), '["pwd"]', 'a verified disability certificate does');

-- ---- the hash -----------------------------------------------------------------------------------------------------------------
create temp table h0 as select pg_temp.hash_of(32, 211) as v;
select is(pg_temp.hash_of(32, 211), (select v from h0), 'the same facts give the same hash');
select is(pg_temp.after(format('update app.leads set first_name = %L where id = %L', 'Other', pg_temp.uid(111)), format('select pg_temp.hash_of(32, 211)')),
  (select v from h0), 'a name is not a fact of the ranking');
create temp table changes (what text, sql text);
insert into changes values
  ('class 10', format('insert into app.academic_records (tenant_id, lead_id, kind, percentage) values (%L, %L, %L, 50)', pg_temp.uid(900), pg_temp.uid(111), 'class_10')),
  ('class 12', format('update app.academic_records set percentage = 89 where lead_id = %L', pg_temp.uid(111))),
  ('a degree', format('insert into app.academic_records (tenant_id, lead_id, kind, percentage) values (%L, %L, %L, 50)', pg_temp.uid(900), pg_temp.uid(111), 'degree')),
  ('an entrance score', format('insert into app.entrance_scores (tenant_id, application_id, programme_id, score, import_id) values (%L, %L, %L, 1, %L)',
     pg_temp.uid(900), pg_temp.uid(211), pg_temp.uid(32), pg_temp.uid(70))),
  ('a proven category', format('insert into app.applicant_sensitive (lead_id, tenant_id, category) values (%L, %L, %L); insert into app.documents (tenant_id, application_id, doc_type, s3_key, scan_status, verification_status) values (%L, %L, %L, %L, %L, %L)',
     pg_temp.uid(111), pg_temp.uid(900), 'ews', pg_temp.uid(900), pg_temp.uid(211), 'category_certificate', format('documents/%s', 211), 'clean', 'verified')),
  ('a disability certificate', format('insert into app.documents (tenant_id, application_id, doc_type, s3_key, scan_status, verification_status) values (%L, %L, %L, %L, %L, %L)',
     pg_temp.uid(900), pg_temp.uid(211), 'pwd_certificate', format('documents/%s/p', 211), 'clean', 'verified')),
  ('the gender', format('update app.applicants set gender = %L where lead_id = %L', 'male', pg_temp.uid(111))),
  ('the birth date', format('update app.leads set dob_verified = %L where id = %L', '2007-05-05', pg_temp.uid(111))),
  ('the time sent', format('update app.applications set submitted_at = submitted_at - interval %L where id = %L', '1 second', pg_temp.uid(211))),
  ('the application number', format('update app.applications set application_number = %L where id = %L', 'A-11x', pg_temp.uid(211))),
  ('the seats', format('update app.seat_matrix set sanctioned = 2 where id = %L', pg_temp.uid(72)));
select isnt(pg_temp.after(c.sql, 'select pg_temp.hash_of(32, 211)'), (select v from h0), 'the hash changes with ' || c.what) from changes c;

-- ---- what the save refuses ----------------------------------------------------------------------------------------------------
-- Person, overall rank, category rank, the cell taken. Category and hash are as api.merit_inputs says them.
create function pg_temp.entries(p_spec text) returns jsonb language sql as $$
  select jsonb_agg(jsonb_build_object('application_id', x ->> 'application_id', 'category', x ->> 'category', 'rank_overall', s.o, 'rank_category', s.c,
    'score', 100 - s.o, 'seat_matrix_id', case when s.cell is not null then pg_temp.uid(s.cell) end, 'parts', jsonb_build_object('class_12', x ->> 'class_12'),
    'tied_by', null, 'input_hash', x ->> 'hash', 'left_out', null) order by s.o)
  from jsonb_to_recordset(p_spec::jsonb) s(p int, o int, c int, cell int)
  join jsonb_array_elements(pg_temp.inputs(32) -> 'applicants') x on x ->> 'application_id' = pg_temp.uid(200 + s.p)::text
$$;
create temp table good as select pg_temp.entries('[{"p":11,"o":1,"c":1,"cell":71}, {"p":12,"o":2,"c":1,"cell":72}, {"p":13,"o":3,"c":2},
  {"p":14,"o":4,"c":2}, {"p":15,"o":5,"c":1}, {"p":16,"o":6,"c":3}]') as v;
create function pg_temp.with(p_index int, p_patch jsonb) returns jsonb language sql as $$
  select jsonb_agg(case when n = p_index then e || p_patch else e end order by n) from good, jsonb_array_elements(v) with ordinality t(e, n) $$;
select is(pg_temp.save(u, 32, (select v from good)), 'no_access', 'no merit officer of the programme: ' || u) from unnest(array[1, 5]) u;
select is(pg_temp.save(12, 31, '[]'), 'no_access', 'the officer of another programme');
select is(pg_temp.save(10, 32, pg_temp.with(6, '{"rank_overall": 7}')), 'bad_input', 'ranks with a hole');
select is(pg_temp.save(10, 32, pg_temp.with(2, '{"rank_overall": 1}')), 'bad_input', 'two with one rank');
select is(pg_temp.save(10, 32, pg_temp.with(4, '{"rank_category": 3}')), 'bad_input', 'category ranks with a hole');
select is(pg_temp.save(10, 32, pg_temp.with(4, jsonb_build_object('seat_matrix_id', pg_temp.uid(72)))), 'bad_input', 'a cell over its seats');
select is(pg_temp.save(10, 32, pg_temp.with(4, jsonb_build_object('seat_matrix_id', pg_temp.uid(61)))), 'bad_input', 'a cell of another programme');
select is(pg_temp.save(10, 32, pg_temp.with(4, jsonb_build_object('seat_matrix_id', pg_temp.uid(75)))), 'bad_input', 'a cell of another quota');
select is(pg_temp.save(10, 32, pg_temp.with(3, '{"category": "obc_ncl"}')), 'bad_input', 'a category that is not the person''s');
select is(pg_temp.save(10, 32, pg_temp.with(1, '{"score": "x"}')), 'bad_input', 'a score that is no number');
select is(pg_temp.save(10, 32, pg_temp.with(1, '{"parts": {"name": "1"}}')), 'bad_input', 'a part that is no part');
select is(pg_temp.save(10, 32, (select v - 5 from good)), 'changed', 'a missing person');
select is(pg_temp.save(10, 32, pg_temp.with(1, '{"input_hash": "h"}')), 'changed', 'a hash that is not the person''s now');
select is(pg_temp.save(10, 32, (select v from good), 2), 'changed', 'an old or unknown rule');
select pg_temp.cell(81, 33, 'gen', 5);
select pg_temp.rules(33, 1, '{"weights": {"class_12": 100}, "tie_breaks": [], "conversions": []}');
select is(pg_temp.save(10, 33, '[]'), 'empty', 'nobody to rank');
select is((select count(*) from app.audit_log where action = 'access_denied' and detail ->> 'kind' = 'merit_draft'), 16::bigint, 'each refusal left a denied row');
select is((select count(*) from app.merit_lists where programme_id = pg_temp.uid(32)), 0::bigint, 'and nothing of it is kept');
-- A quota whose seats are all 0 is no list: saving an empty quota stores rows with 0.
select pg_temp.cell(82, 32, 'gen', 0, 'none', 'foreign');
select is(pg_temp.inputs(32, 10, 'foreign') ->> 'code', 'no_seats', 'seats that are all 0 are no seats');
select is(pg_temp.save(10, 32, '[]', 1, 'foreign'), 'changed', 'and the save says so too');
select is((select count(*) from jsonb_array_elements(pg_temp.call(1, 'api.merit_home()') -> 'rows') r where r ->> 'quota' = 'foreign'), 0::bigint,
  'and the home page has no row for it');

-- ---- the list and the home page before the publish ----------------------------------------------------------------------------
select is(pg_temp.save(10, 32, (select v from good)), 'saved', 'the draft of programme 32');
create function pg_temp.matrix() returns text language sql as $$
  select string_agg((c ->> 'category') || ' ' || (c ->> 'filled') || '/' || (c ->> 'remaining'), ', ' order by c ->> 'category')
  from jsonb_array_elements(pg_temp.call(1, 'api.seat_matrix()') -> 'programmes') p, jsonb_array_elements(p -> 'quotas') q, jsonb_array_elements(q -> 'cells') c
  where p ->> 'id' = pg_temp.uid(32)::text and q ->> 'quota' = 'general' $$;
select is(pg_temp.matrix(), 'ews 0/2, gen 0/1, sc 0/1, st 0/0', 'a draft takes no seat');
select is(pg_temp.call(1, 'api.merit_waiting()'), '2'::jsonb, 'the director has two drafts to publish');
select is(pg_temp.call(10, 'api.merit_waiting()'), '0'::jsonb, 'a merit officer has none');
select is(
  (select jsonb_agg(r - 'programme_id' - 'name' - 'generated_at' order by r ->> 'programme_id', r ->> 'quota')
   from jsonb_array_elements(pg_temp.call(1, 'api.merit_home()') -> 'rows') r where r ->> 'programme_id' = pg_temp.uid(32)::text),
  jsonb_build_array(
    jsonb_build_object('quota', 'general', 'seats', 4, 'ready', 6, 'not_ready', 3, 'state', 'draft', 'generated_by_name', 'Staff 10',
      'published_at', null, 'published_by_name', null, 'rule_version', 1, 'ranked', 6, 'seated', 2, 'waiting', 4),
    jsonb_build_object('quota', 'management', 'seats', 1, 'ready', 0, 'not_ready', 0, 'state', 'none', 'generated_by_name', null,
      'published_at', null, 'published_by_name', null, 'rule_version', 1, 'ranked', 0, 'seated', 0, 'waiting', 0),
    jsonb_build_object('quota', 'nri', 'seats', 0, 'ready', 1, 'not_ready', 0, 'state', 'none', 'generated_by_name', null,
      'published_at', null, 'published_by_name', null, 'rule_version', 1, 'ranked', 0, 'seated', 0, 'waiting', 0)),
  'home: a row for each quota with seats or applicants');
select is((select string_agg(distinct r ->> 'programme_id', ',') from jsonb_array_elements(pg_temp.call(12, 'api.merit_home()') -> 'rows') r), pg_temp.uid(32)::text,
  'a merit officer reads their programmes only');
select is(pg_temp.list(10, 32) -> 'counts', '{"ranked": 6, "seated": 2, "waiting": 4, "left_out": 0, "new_since": 0, "not_ready": 3}'::jsonb, 'the counts of the list');
select is(pg_temp.list(10, 32) - array['rows', 'cells', 'counts', 'run_id', 'generated_at', 'programme', 'rules'],
  '{"granted": true, "code": "ok", "academic_year": "2027-28", "quota": "general", "state": "draft", "stale": null, "own_draft": true, "rule_version": 1,
    "latest_rule_version": 1, "generated_by_name": "Staff 10", "published_at": null, "published_by_name": null, "total": 6}'::jsonb, 'the head of the list');
select is((select string_agg((c ->> 'category') || ' ' || (c ->> 'sanctioned') || ':' || (c ->> 'given'), ', ' order by c ->> 'category') from jsonb_array_elements(pg_temp.list(1, 32) -> 'cells') c),
  'ews 2:0, gen 1:1, sc 1:1, st 0:0', 'seats given by the list, cell by cell');
select is((pg_temp.list(1, 32) -> 'rows' -> 2) - 'application_id',
  '{"application_number": "A-13", "first_name": "First13", "last_name": "Last13", "category": "gen", "rank_overall": 3, "rank_category": 2, "score": 97,
    "parts": {"class_12": "70.00"}, "tied_by": null, "seat": null, "left_out": null, "unproven": true, "said": "obc_ncl"}'::jsonb, 'a row, with the category that is not proven said');
select is(pg_temp.list(1, 32) -> 'rows' -> 1 -> 'said', 'null'::jsonb, 'a proven category is the category, and nothing else is said');
select is(pg_temp.list(1, 32) -> 'rows' -> 1 -> 'seat', '{"category": "sc", "horizontal": "none"}'::jsonb, 'and the seat of a row');
select is(pg_temp.numbers(pg_temp.list(1, 32, s)) || ' / ' || (pg_temp.list(1, 32, s) ->> 'total'), want, 'show ' || s)
from (values ('sc', 'A-12,A-14 / 2'), ('st', 'A-15 / 1'), ('waiting', 'A-13,A-14,A-15,A-16 / 4'), ('left_out', ' / 0'), ('ews', ' / 0')) v(s, want);
select is(pg_temp.numbers(pg_temp.list(1, 32, 'all', 2, 2)) || ' / ' || (pg_temp.list(1, 32, 'all', 2, 2) ->> 'total'), 'A-13,A-14 / 6', 'a page of two');
select is(pg_temp.list(1, 32, 'x') ->> 'code', 'no_access', 'an unknown filter is refused');
select is(pg_temp.list(5, 32) ->> 'code', 'no_access', 'the counsellor reads no list');
select is(pg_temp.inputs(32, 5) ->> 'code', 'no_access', 'nor the inputs');
select is(pg_temp.call(5, 'api.merit_home()') ->> 'code', 'no_access', 'nor the home page');
select is(pg_temp.call(5, 'api.merit_waiting()'), '0'::jsonb, 'and counts nothing');
select is(pg_temp.inputs(32, 1) ->> 'code', 'no_access', 'the director, who makes no draft, reads no inputs');
select is((select count(*) from app.audit_log where action = 'privileged_read' and detail ->> 'kind' = 'merit_list' and fields @> array['category']) > 0, true,
  'reading a list is recorded');

-- ---- stale, and a person restricted since the draft ----------------------------------------------------------------------------
select is(pg_temp.after(sql, format('select pg_temp.list(1, 32) ->> %L', 'stale')), want, 'the list says why it is stale: ' || want)
from (values
  (format('insert into app.merit_rules (tenant_id, programme_id, intake_id, version, rules) values (%L, %L, %L, 2, %L)', pg_temp.uid(900), pg_temp.uid(32), pg_temp.uid(41), '{}'), 'rules'),
  (format('update app.seat_matrix set sanctioned = 3 where id = %L', pg_temp.uid(73)), 'seats'),
  (format('update app.academic_records set percentage = 1 where lead_id = %L', pg_temp.uid(112)), 'facts')) v(sql, want);
select is(pg_temp.after(format('update app.leads set restricted_at = now(), erasure_state = %L where id = %L', 'restricted', pg_temp.uid(112)),
  format('select concat_ws(%L, pg_temp.numbers(pg_temp.list(1, 32)), pg_temp.list(1, 32) ->> %L, pg_temp.list(1, 32) -> %L ->> %L)', ' ', 'stale', 'counts', 'ranked')),
  'A-11,A-13,A-14,A-15,A-16 people 5', 'a profile restricted after the draft is not shown, and the draft is stale');

-- A hard deletion takes the entry with it, which leaves a hole in the ranks: the purge is the only thing that does that.
select is(pg_temp.after(format('delete from app.applications where id = %L', pg_temp.uid(212)), format('select pg_temp.list(1, 32) ->> %L', 'stale')), 'people',
  'and so is a draft that lost somebody altogether');

-- ---- publish and the waitlists ------------------------------------------------------------------------------------------------
-- Two of them stood on the waitlist before the list is out. One found the cell full, was offered a seat later and let it run out; one lost the
-- last seat with money paid, and so did that. Both wait again, as somebody does who let an offer run out and never stood there.
select is(pg_temp.after(
  format($$insert into app.waitlist_entries (tenant_id, programme_id, intake_id, quota, round, category, application_id, position, reason, promoted_at)
    select a.tenant_id, %L, a.intake_id, 'general', 1, 'gen', a.id, 9, r.reason, now() from app.applications a
    join (values ('A-13', 'merit'), ('A-15', 'lost_last_seat')) r(number, reason) on r.number = a.application_number$$, pg_temp.uid(32))
  || ';' || format($$select api_answer from (select pg_temp.call(1, format('api.publish_merit_list(%%L, %%L, %%L, %%L)', %L, %L, 'general',
      (select run_id from app.merit_lists where programme_id = %L limit 1))) as api_answer) x$$, pg_temp.uid(32), pg_temp.uid(41), pg_temp.uid(32)),
  format($$select string_agg(w.category || ' ' || w.position || ' ' || a.application_number || case when w.promoted_at is not null then ' passed over' else '' end, ', ' order by w.category, a.application_number)
    from app.waitlist_entries w join app.applications a on a.id = w.application_id where w.programme_id = %L$$, pg_temp.uid(32))),
  'gen 1 A-13, gen 2 A-14, gen 9 A-15, gen 4 A-16, sc 1 A-14', 'people on the waitlist already do not stop the list: one takes their rank, the lost seat keeps its place');
select is(pg_temp.call(1, format('api.publish_merit_list(%L, %L, %L, %L)', pg_temp.uid(32), pg_temp.uid(41), 'general',
  (select run_id from app.merit_lists where programme_id = pg_temp.uid(32) limit 1))) ->> 'status', 'published', 'the director publishes programme 32');
select is(
  (select string_agg(w.category || ' ' || w.position || ' ' || a.application_number, ', ' order by w.category, w.position)
   from app.waitlist_entries w join app.applications a on a.id = w.application_id where w.programme_id = pg_temp.uid(32) and w.quota = 'general' and w.round = 1),
  'gen 1 A-13, gen 2 A-14, gen 3 A-15, gen 4 A-16, sc 1 A-14',
  'general: everybody without a seat by overall rank; each reserved category with seats its own: none for ST without seats, none for gen twice');
select is(pg_temp.matrix(), 'ews 0/2, gen 0/1, sc 0/1, st 0/0', 'a published list alone takes nothing: a seat is taken when it is held (R2-M9)');
select is(pg_temp.call(1, 'api.merit_waiting()'), '1'::jsonb, 'one draft is left to publish');
select is(concat_ws(' ', pg_temp.list(1, 32) ->> 'state', pg_temp.list(1, 32) ->> 'stale', pg_temp.list(1, 32) ->> 'published_by_name'), 'published Staff 1',
  'a published list is never called stale');
select is(pg_temp.call(1, format('api.save_seats(%L, %L, %L, %L::jsonb)', pg_temp.uid(32), pg_temp.uid(41), 'general', '[{"category":"gen","horizontal":"none","sanctioned":0}]')) ->> 'status',
  'below_filled', 'seats cannot go below what is promised');

select * from finish();
rollback;
