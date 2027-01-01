-- R2-M8 (roadmap): a merit list is published by a director, and only if everything it was made from is still true. Nobody else
-- can, nobody can publish their own draft, and a published list takes no second draft.
begin;
select plan(57);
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
create function pg_temp.denied(p_kind text) returns bigint language sql as $$ select count(*) from app.audit_log where action = 'access_denied' and detail ->> 'kind' = p_kind $$;
-- Runs a change, then a statement, and takes both back: what would that statement answer after that change.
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

-- Staff: 01 director, 02 administrator, 03 DPO, 04 team leader, 05 counsellor, 07 tele-caller, 08 scrutiny officer, 09 leadership viewer,
-- 10 merit officer of programme 1, 11 accounts, 12 merit officer of programme 2, 13 director and merit officer, 14 a director whose
-- membership has ended. 21 is an applicant account.
insert into app.tenants (id, name) values (pg_temp.uid(900), 'College One');
insert into app.settings (singleton, tenant_id) values (true, pg_temp.uid(900));
insert into app.programmes (id, tenant_id, name, level) values (pg_temp.uid(31), pg_temp.uid(900), 'BA Alpha', 'UG'), (pg_temp.uid(32), pg_temp.uid(900), 'BA Beta', 'UG');
insert into app.intakes (id, tenant_id, academic_year, opens_on, closes_on) values (pg_temp.uid(41), pg_temp.uid(900), '2027-28', current_date - 10, current_date + 100);
insert into app.teams (id, tenant_id, name) values (pg_temp.uid(50), pg_temp.uid(900), 'Team A');
insert into auth.users (id, email)
select pg_temp.uid(n), 'u' || n || '@merit.invalid' from unnest(array[1, 2, 3, 4, 5, 7, 8, 9, 10, 11, 12, 13, 14, 21]) n;
insert into app.staff_users (id, tenant_id, name)
select pg_temp.uid(n), pg_temp.uid(900), 'Staff ' || n from unnest(array[1, 2, 3, 4, 5, 7, 8, 9, 10, 11, 12, 13, 14]) n;
insert into app.memberships (tenant_id, staff_user_id, role_id, team_id, programme_ids, queue_stages)
select pg_temp.uid(900), pg_temp.uid(v.n), (select id from app.roles where code = v.role), v.team, v.progs, v.stages
from (values
  (1, 'DIR', null::uuid, '{}'::uuid[], '{}'::text[]), (2, 'ADM', null, '{}', '{}'), (3, 'DPO', null, '{}', '{}'),
  (4, 'TL', pg_temp.uid(50), '{}', '{}'), (5, 'CNS', pg_temp.uid(50), '{}', '{}'),
  (7, 'TC', pg_temp.uid(50), array[pg_temp.uid(31)], array['new']), (8, 'SCR', null, array[pg_temp.uid(31)], array['fee_paid', 'under_scrutiny']),
  (9, 'LDR', null, '{}', '{}'), (10, 'MOF', null, array[pg_temp.uid(31)], '{}'), (11, 'ACC', null, '{}', '{}'),
  (12, 'MOF', null, array[pg_temp.uid(32)], '{}'), (13, 'DIR', null, '{}', '{}'), (13, 'MOF', null, array[pg_temp.uid(31)], '{}')
) as v(n, role, team, progs, stages);
insert into app.memberships (tenant_id, staff_user_id, role_id, valid_from, valid_to)
values (pg_temp.uid(900), pg_temp.uid(14), (select id from app.roles where code = 'DIR'), now() - interval '2 days', now() - interval '1 day');
insert into app.account_holders (id, tenant_id, kind) values (pg_temp.uid(21), pg_temp.uid(900), 'self');

-- Three people, documents verified. The third says SC and has the verified certificate. One seat open to all, one SC seat.
insert into app.leads (id, tenant_id, enquiry_ref, first_name, dob_declared)
select pg_temp.uid(100 + n), pg_temp.uid(900), 'NA-27-PB000' || n, 'Person ' || n, date '2008-01-01' + n from generate_series(1, 4) n;
insert into app.applications (id, tenant_id, lead_id, intake_id, programme_ids, status, application_number, submitted_at)
select pg_temp.uid(200 + n), pg_temp.uid(900), pg_temp.uid(100 + n), pg_temp.uid(41), array[pg_temp.uid(31)], 'docs_verified', 'A-' || n, ('2027-01-0' || n || ' 10:00:00+00')::timestamptz
from generate_series(1, 3) n;
insert into app.academic_records (tenant_id, lead_id, kind, percentage)
select pg_temp.uid(900), pg_temp.uid(100 + n), 'class_12', 95 - n from generate_series(1, 4) n;
insert into app.applicants (lead_id, tenant_id, gender) select pg_temp.uid(100 + n), pg_temp.uid(900), 'male' from generate_series(1, 4) n;
insert into app.applicant_sensitive (lead_id, tenant_id, category) values (pg_temp.uid(103), pg_temp.uid(900), 'sc');
insert into app.documents (tenant_id, application_id, doc_type, s3_key, scan_status, verification_status)
values (pg_temp.uid(900), pg_temp.uid(203), 'category_certificate', format('documents/%s', 203), 'clean', 'verified');
insert into app.seat_matrix (id, tenant_id, programme_id, intake_id, category, horizontal, quota, sanctioned) values
  (pg_temp.uid(61), pg_temp.uid(900), pg_temp.uid(31), pg_temp.uid(41), 'gen', 'none', 'general', 1),
  (pg_temp.uid(62), pg_temp.uid(900), pg_temp.uid(31), pg_temp.uid(41), 'sc', 'none', 'general', 1);
insert into app.merit_rules (tenant_id, programme_id, intake_id, version, rules) values
  (pg_temp.uid(900), pg_temp.uid(31), pg_temp.uid(41), 1, '{"weights": {"class_12": 100}, "tie_breaks": [], "conversions": []}');

create function pg_temp.inputs(p_sub int, p_aal text default 'aal2') returns jsonb language sql as $$
  select pg_temp.call(p_sub, format('api.merit_inputs(%L, %L, %L)', pg_temp.uid(31), pg_temp.uid(41), 'general'), p_aal) $$;
-- What the engine would send for the fixture: ranked by the mark, the first takes the open seat, the SC person the SC seat.
create function pg_temp.entries() returns jsonb language sql as $$
  with a as (
    select x, row_number() over (order by (x ->> 'class_12')::numeric desc, x ->> 'application_number') as n
    from jsonb_array_elements(pg_temp.inputs(10) -> 'applicants') x
  ), r as (select a.*, row_number() over (partition by x ->> 'category' order by n) as m from a)
  select coalesce(jsonb_agg(jsonb_build_object(
    'application_id', x ->> 'application_id', 'category', x ->> 'category', 'rank_overall', n, 'rank_category', m, 'score', (x ->> 'class_12')::numeric,
    'seat_matrix_id', case when n = 1 then pg_temp.uid(61) when x ->> 'category' = 'sc' then pg_temp.uid(62) end,
    'parts', jsonb_build_object('class_12', x ->> 'class_12'), 'tied_by', null, 'input_hash', x ->> 'hash', 'left_out', null) order by n), '[]'::jsonb)
  from r
$$;
create function pg_temp.draft(p_actor int) returns text language sql as $$
  select pg_temp.svc(format('api.svc_save_merit_draft(%L, %L, %L, %L, 1, %L::jsonb)', pg_temp.uid(p_actor), pg_temp.uid(31), pg_temp.uid(41), 'general', pg_temp.entries())) ->> 'status' $$;
create function pg_temp.run() returns uuid language sql as $$ select run_id from app.merit_lists where programme_id = pg_temp.uid(31) and quota = 'general' limit 1 $$;
create function pg_temp.publish(p_sub int, p_run uuid default null, p_aal text default 'aal2') returns text language sql as $$
  select pg_temp.call(p_sub, format('api.publish_merit_list(%L, %L, %L, %L)', pg_temp.uid(31), pg_temp.uid(41), 'general', coalesce(p_run, pg_temp.run())), p_aal) ->> 'status' $$;
create function pg_temp.published() returns bigint language sql as $$
  select count(*) from app.merit_lists where published_at is not null $$;
create function pg_temp.apps() returns text language sql as $$
  select (select string_agg(a::text, ';' order by a.id) from app.applications a) || '|' || (select count(*) from app.application_status_history)
    || '|' || (select count(*) from app.seat_allocations) || '|' || (select count(*) from app.offers) $$;

select is(pg_temp.publish(1, pg_temp.uid(1)), 'no_draft', 'nothing to publish yet');

-- ---- who can write a draft -----------------------------------------------------------------------------------------------------
select is(pg_temp.val(pg_temp.uid(10), format('select api.svc_save_merit_draft(%L, %L, %L, %L, 1, %L::jsonb)::text', pg_temp.uid(10), pg_temp.uid(31), pg_temp.uid(41), 'general', '[]')),
  'error:42501', 'a merit officer cannot write a draft with their own token');
select is(pg_temp.val(pg_temp.uid(1), format('select api.svc_save_merit_draft(%L, %L, %L, %L, 1, %L::jsonb)::text', pg_temp.uid(1), pg_temp.uid(31), pg_temp.uid(41), 'general', '[]')),
  'error:42501', 'nor the director');
select is(pg_temp.draft(10), 'saved', 'the web server saves the officer''s draft');

-- ---- who can publish -----------------------------------------------------------------------------------------------------------
create temp table before_apps as select pg_temp.apps() as v;
select is(pg_temp.publish(u), 'no_access', 'refused: staff ' || u) from unnest(array[2, 3, 4, 5, 7, 8, 9, 10, 11, 12, 14, 21]) u;
select is(pg_temp.publish(1, null, 'aal1'), 'no_access', 'a director without the second factor');
select is(pg_temp.denied('merit_publish'), 14::bigint, 'each refusal, and the first no_draft, left a denied row');
select is(pg_temp.published(), 0::bigint, 'and nothing is published');
select is((select count(*) from app.waitlist_entries), 0::bigint, 'nor waiting');
select is(pg_temp.publish(1, pg_temp.uid(999)), 'changed', 'another run id: a newer draft was made');

-- ---- who reads no list, with a draft there to read -------------------------------------------------------------------------------
select is(
  (select string_agg(distinct concat_ws(' ',
     pg_temp.call(u, format('api.merit_list(%L, %L, %L)', pg_temp.uid(31), pg_temp.uid(41), 'general')) ->> 'code', pg_temp.inputs(u) ->> 'code',
     pg_temp.call(u, 'api.merit_home()') ->> 'code', pg_temp.call(u, 'api.merit_waiting()')::text), ',')
   from unnest(array[2, 3, 4, 5, 7, 8, 9, 11, 14, 21]) u),
  'no_access no_access no_access 0',
  'the administrator, DPO, team leader, counsellor, tele-caller, scrutiny officer, viewer, accounts, an ended director and an applicant read nothing and count nothing');

-- ---- each thing that makes a draft stale ----------------------------------------------------------------------------------------
create temp table changes (what text, sql text);
insert into changes values
  ('a newer rule version', format('insert into app.merit_rules (tenant_id, programme_id, intake_id, version, rules) values (%L, %L, %L, 2, %L)',
     pg_temp.uid(900), pg_temp.uid(31), pg_temp.uid(41), '{}')),
  ('more seats in a cell', format('update app.seat_matrix set sanctioned = 5 where id = %L', pg_temp.uid(62))),
  ('a new cell', format('insert into app.seat_matrix (tenant_id, programme_id, intake_id, category, sanctioned) values (%L, %L, %L, %L, 1)',
     pg_temp.uid(900), pg_temp.uid(31), pg_temp.uid(41), 'st')),
  ('a mark', format('update app.academic_records set percentage = 60 where lead_id = %L', pg_temp.uid(101))),
  ('a certificate rejected', format('update app.documents set verification_status = %L where application_id = %L', 'rejected', pg_temp.uid(203))),
  ('a disability certificate verified', format('insert into app.documents (tenant_id, application_id, doc_type, s3_key, scan_status, verification_status) values (%L, %L, %L, %L, %L, %L)',
     pg_temp.uid(900), pg_temp.uid(201), 'pwd_certificate', format('documents/%s', 201), 'clean', 'verified')),
  ('the gender', format('update app.applicants set gender = %L where lead_id = %L', 'female', pg_temp.uid(101))),
  ('the birth date', format('update app.leads set dob_verified = %L where id = %L', '2007-05-05', pg_temp.uid(101))),
  ('restricted', format('update app.leads set erasure_state = %L, restricted_at = now() where id = %L', 'restricted', pg_temp.uid(101))),
  ('frozen', format('update app.leads set frozen_at = now() where id = %L', pg_temp.uid(101))),
  ('removed', format('update app.leads set deleted_at = now() where id = %L', pg_temp.uid(101))),
  ('merged', format('update app.leads set duplicate_of = %L where id = %L', pg_temp.uid(104), pg_temp.uid(101))),
  ('withdrawn', format('update app.applications set status = %L where id = %L', 'withdrawn', pg_temp.uid(201))),
  ('back under scrutiny', format('update app.applications set status = %L where id = %L', 'under_scrutiny', pg_temp.uid(201))),
  ('another quota', format('update app.applications set quota = %L where id = %L', 'nri', pg_temp.uid(201)));
select is(pg_temp.after(c.sql, 'select pg_temp.publish(1)'), 'stale', 'stale after ' || c.what) from changes c;
select is(pg_temp.published(), 0::bigint, 'and nothing was published by any of them');

-- ---- never one's own draft ------------------------------------------------------------------------------------------------------
select is(pg_temp.draft(13), 'saved', 'somebody with both roles makes a draft');
select is(pg_temp.publish(13), 'own_draft', 'and cannot publish it');
select is(pg_temp.published(), 0::bigint, 'nothing is published');

-- ---- what waits for the director is only what can be published --------------------------------------------------------------------
create function pg_temp.waiting() returns text language sql as $$ select pg_temp.call(1, 'api.merit_waiting()')::text $$;
select is(pg_temp.draft(10), 'saved', 'the officer makes the draft again');
select is(pg_temp.waiting(), '1', 'a good draft waits');
select is(pg_temp.after(c.sql, 'select pg_temp.waiting()'), '0', 'a stale draft does not: ' || c.what)
from changes c where c.what in ('a certificate rejected', 'back under scrutiny');
select is(pg_temp.after(format('update app.seat_matrix set sanctioned = 0 where programme_id = %L', pg_temp.uid(31)), 'select pg_temp.waiting()'), '0',
  'nor one whose quota has no seats left to give');

-- ---- the director publishes -----------------------------------------------------------------------------------------------------
-- A person who became ready after the draft does not make it stale.
insert into app.applications (id, tenant_id, lead_id, intake_id, programme_ids, status, application_number, submitted_at)
values (pg_temp.uid(204), pg_temp.uid(900), pg_temp.uid(104), pg_temp.uid(41), array[pg_temp.uid(31)], 'docs_verified', 'A-4', '2027-01-04 10:00:00+00');
update before_apps set v = pg_temp.apps();
select is(pg_temp.publish(1), 'published', 'the director publishes');
select is((select count(*) from app.merit_lists where published_at is not null and published_by = pg_temp.uid(1)), 5::bigint, 'all five lists at once');
select is(pg_temp.apps(), (select v from before_apps), 'no application, history, allocation or offer row changed');
select is(pg_temp.publish(1), 'already', 'a second publish is already');
select is(pg_temp.draft(10), 'published', 'and no draft can be saved after it');
select is(pg_temp.published(), 5::bigint, 'the published lists are as they were');

-- ---- a draft with nobody ranked is not published -------------------------------------------------------------------------------
-- The management quota, rules that need an entrance score, and no score yet: both people on the draft are left out.
insert into app.merit_rules (tenant_id, programme_id, intake_id, version, rules) values
  (pg_temp.uid(900), pg_temp.uid(31), pg_temp.uid(41), 2, '{"weights": {"entrance": 100}, "entrance_out_of": 800, "tie_breaks": [], "conversions": []}');
insert into app.seat_matrix (id, tenant_id, programme_id, intake_id, category, horizontal, quota, sanctioned) values
  (pg_temp.uid(63), pg_temp.uid(900), pg_temp.uid(31), pg_temp.uid(41), 'gen', 'none', 'management', 1);
insert into app.leads (id, tenant_id, enquiry_ref, first_name) select pg_temp.uid(100 + n), pg_temp.uid(900), 'NA-27-PB000' || n, 'Person ' || n from generate_series(5, 6) n;
insert into app.applications (id, tenant_id, lead_id, intake_id, programme_ids, status, quota, application_number, submitted_at)
select pg_temp.uid(200 + n), pg_temp.uid(900), pg_temp.uid(100 + n), pg_temp.uid(41), array[pg_temp.uid(31)], 'docs_verified', 'management', 'A-' || n, '2027-01-05 10:00:00+00'
from generate_series(5, 6) n;
create function pg_temp.mgmt(p_ranked boolean) returns text language sql as $$
  select pg_temp.svc(format('api.svc_save_merit_draft(%L, %L, %L, %L, 2, %L::jsonb)', pg_temp.uid(10), pg_temp.uid(31), pg_temp.uid(41), 'management', (
    select jsonb_agg(jsonb_build_object('application_id', x ->> 'application_id', 'category', x ->> 'category', 'parts', '{}'::jsonb, 'input_hash', x ->> 'hash',
      'rank_overall', case when p_ranked then n end, 'rank_category', case when p_ranked then n end, 'score', case when p_ranked then 76.5 end,
      'seat_matrix_id', case when p_ranked and n = 1 then pg_temp.uid(63) end, 'left_out', case when not p_ranked then 'no_entrance' end) order by n)
    from (select x, row_number() over (order by x ->> 'application_number') as n
          from jsonb_array_elements(pg_temp.call(10, format('api.merit_inputs(%L, %L, %L)', pg_temp.uid(31), pg_temp.uid(41), 'management')) -> 'applicants') x) a))) ->> 'status' $$;
create function pg_temp.mgmt_publish() returns text language sql as $$
  select pg_temp.call(1, format('api.publish_merit_list(%L, %L, %L, %L)', pg_temp.uid(31), pg_temp.uid(41), 'management',
    (select run_id from app.merit_lists where programme_id = pg_temp.uid(31) and quota = 'management' limit 1))) ->> 'status' $$;
select is(pg_temp.mgmt(false), 'saved', 'a draft of people all left out is saved, so that the reasons can be read');
select is(concat_ws(' ', pg_temp.mgmt_publish(), pg_temp.call(1, format('api.merit_list(%L, %L, %L)', pg_temp.uid(31), pg_temp.uid(41), 'management')) ->> 'stale',
  pg_temp.waiting()), 'stale unranked 0', 'it cannot be published, says why, and does not wait for the director');
select is((select count(*) from app.merit_lists where quota = 'management' and published_at is not null), 0::bigint, 'nothing of it is published');
select is(pg_temp.svc(format('api.svc_import_scores(%L, %L, %L::uuid[], %L, %L, %L, %L, 2, %L::jsonb, %L::jsonb, %L::jsonb)',
  pg_temp.uid(10), pg_temp.uid(41), array[pg_temp.uid(31)], 'Entrance 2027', encode(sha256('file'), 'hex'), encode(sha256('file'), 'hex'), 'Score',
  (select jsonb_agg(jsonb_build_object('application_id', pg_temp.uid(200 + n), 'score', 612)) from generate_series(5, 6) n), '{}', '[]')) ->> 'status',
  'imported', 'the scores come in');
select is(concat_ws(' ', pg_temp.mgmt(true), pg_temp.waiting(), pg_temp.mgmt_publish()), 'saved 1 published', 'a new draft is made, waits and is published');

select * from finish();
rollback;
