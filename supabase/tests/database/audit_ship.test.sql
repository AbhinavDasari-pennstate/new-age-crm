-- The database half of the daily copy to the Object Lock bucket (blueprint 4.5 item 10): api.audit_ship_batch() hands
-- the job the rows since the last shipped tip after verifying the whole chain against that tip, and
-- api.audit_ship_commit() records the object as an audit_shipped row. The upload and the retention lock are in
-- packages/core/src/audit/ship.ts and infra/test/live/audit-ship.int.test.ts.
begin;
select plan(34);

-- Call an api function as the service key. Nothing is undone. A failure returns 'error:<sqlstate>'.
create function pg_temp.svc(p_role text, p_sql text) returns text
language plpgsql as $fn$
declare v text; v_state text;
begin
  perform set_config('request.jwt.claims', jsonb_build_object('role', p_role)::text, true);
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

insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
insert into app.campuses (id, tenant_id, name) values ('cccccccc-cccc-4ccc-8ccc-000000000001', '11111111-1111-4111-8111-000000000001', 'Main');
insert into app.departments (id, tenant_id, name) values ('dddddddd-dddd-4ddd-8ddd-000000000001', '11111111-1111-4111-8111-000000000001', 'Computing');

-- ---- the first batch -------------------------------------------------------------------------------------------------
create temp table b1 as select (pg_temp.svc('service_role', $$select api.audit_ship_batch()::text$$))::jsonb as j;
select is((select j ->> 'ok' from b1), 'true', 'the first batch verifies');
select is((select (j ->> 'fromId') || '/' || (j ->> 'prevId') || '/' || (j ->> 'prevHash') from b1), '1/0/' || repeat('0', 64), 'it starts at row 1 after the genesis hash');
select is((select (j ->> 'toId')::bigint from b1), (select max(id) from app.audit_log where id <= (select (j ->> 'toId')::bigint from b1)), 'it ends at a real row');
select is((select jsonb_array_length(j -> 'rows') from b1), (select count(*)::int from app.audit_log where id <= (select (j ->> 'toId')::bigint from b1)), 'and holds every row up to there');
select is((select (select string_agg(k, ',' order by k) from jsonb_object_keys(j -> 'rows' -> 0) k) from b1),
  'action,actorId,actorKind,actorLabel,atMicros,detailText,fields,hash,id,ip,prevHash,reason,requestId,rowId,tableName,tenantId,userAgent',
  'each row carries every field the TypeScript hash needs, and its two hashes');
select is((select j -> 'rows' -> 0 ->> 'hash' from b1), (select encode(hash, 'hex') from app.audit_log where id = 1), 'the hash is the stored one, in hex');
select is((select j -> 'rows' -> 0 ->> 'detailText' from b1), (select detail::text from app.audit_log where id = 1), 'and the detail is the text PostgreSQL hashed, not a re-serialisation');

-- ---- commit -----------------------------------------------------------------------------------------------------------
create temp table c1 as select
  (select (j ->> 'toId')::bigint from b1) as to_id,
  (select j -> 'rows' -> -1 ->> 'hash' from b1) as last_hash;
select is(
  pg_temp.svc('service_role', format($q$select api.audit_ship_commit(1, %s, %L, 'audit/2026/12/18/1-%s.jsonl', 'v1', %L)::text is not null$q$, (select to_id from c1), (select last_hash from c1), (select to_id from c1), repeat('a', 64))),
  'true', 'commit records the object');
select is((select count(*) from app.audit_log where action = 'audit_shipped'), 1::bigint, 'as one audit_shipped row');
select is(
  (select actor_label || '|' || (detail ->> 'from_id') || '|' || (detail ->> 'to_id') || '|' || (detail ->> 'last_hash') = 'system:audit-ship|1|' || (select to_id from c1) || '|' || (select last_hash from c1)
   from app.audit_log where action = 'audit_shipped'), true, 'run by the job, naming the range and the tip');
select is((select detail ->> 'object_key' || '|' || (detail ->> 'version_id') || '|' || (detail ->> 'sha256') from app.audit_log where action = 'audit_shipped'), 'audit/2026/12/18/1-' || (select to_id from c1) || '.jsonl|v1|' || repeat('a', 64), 'and the object, its version and its checksum');
select is(
  pg_temp.svc('service_role', format($q$select api.audit_ship_commit(1, %s, %L, 'audit/other.jsonl', 'v9', %L)::text$q$, (select to_id from c1), (select last_hash from c1), repeat('b', 64))),
  (select id::text from app.audit_log where action = 'audit_shipped'), 'a commit repeated after a crash returns the first row');
select is((select count(*) from app.audit_log where action = 'audit_shipped'), 1::bigint, 'and writes nothing new');
select is(pg_temp.svc('service_role', format($q$select api.audit_ship_commit(1, %s, %L, 'k', 'v', %L)::text$q$, (select to_id from c1), repeat('c', 64), repeat('a', 64))), 'error:22023', 'a commit whose tip is not a row of the log is refused');
select is(pg_temp.svc('service_role', format($q$select api.audit_ship_commit(5, 2, %L, 'k', 'v', %L)::text$q$, (select last_hash from c1), repeat('a', 64))), 'error:22023', 'a range that runs backwards is refused');
select is(pg_temp.svc('service_role', format($q$select api.audit_ship_commit(1, %s, 'not hex', 'k', 'v', %L)::text$q$, (select to_id from c1), repeat('a', 64))), 'error:22023', 'a tip that is not 64 hex characters is refused');

insert into app.campuses (id, tenant_id, name) values
  ('cccccccc-cccc-4ccc-8ccc-000000000002', '11111111-1111-4111-8111-000000000001', 'North'),
  ('cccccccc-cccc-4ccc-8ccc-000000000003', '11111111-1111-4111-8111-000000000001', 'South'),
  ('cccccccc-cccc-4ccc-8ccc-000000000004', '11111111-1111-4111-8111-000000000001', 'East');
-- ---- the next batch starts after the tip --------------------------------------------------------------------------------
create temp table b2 as select (pg_temp.svc('service_role', $$select api.audit_ship_batch(3)::text$$))::jsonb as j;
select is((select (j ->> 'fromId')::bigint from b2), (select to_id + 1 from c1), 'the next batch starts after the shipped tip');
select is((select j ->> 'prevHash' from b2), (select last_hash from c1), 'chained to the hash the last file ended on');
select is((select jsonb_array_length(j -> 'rows') from b2), 3, 'the limit is honoured');
select is((select j -> 'rows' -> 0 ->> 'action' from b2), 'audit_shipped', 'and the shipped row is the first thing in it: the log vouches for its own copies');

-- ---- who may call ---------------------------------------------------------------------------------------------------------
select is(pg_temp.svc('authenticated', $$select api.audit_ship_batch()::text$$), 'error:42501', 'a signed-in user cannot fetch the batch');
select is(pg_temp.svc('anon', $$select api.audit_ship_batch()::text$$), 'error:42501', 'nor the anon role');
select is(pg_temp.svc('authenticated', $$select api.audit_ship_commit(1, 1, repeat('a', 64), 'k', 'v', repeat('a', 64))::text$$), 'error:42501', 'nor commit');
select is((select has_function_privilege('service_role', 'api.audit_ship_batch(integer, bigint, text)', 'execute')), true, 'the service role can');

-- ---- tampering ---------------------------------------------------------------------------------------------------------------
-- An edited row, a deleted row and a rewritten tail all fail the next batch, which then returns no rows and writes an alert.
alter table app.audit_log disable trigger audit_log_no_change;
update app.audit_log set reason = 'edited after the fact' where id = 2;
select is((pg_temp.svc('service_role', $$select api.audit_ship_batch()::text$$))::jsonb ->> 'ok', 'false', 'an edited row fails the batch');
select is((select detail ->> 'kind' from app.audit_log where action = 'alert' order by id desc limit 1), 'chain_broken', 'with an alert row');
select is((select (detail ->> 'first_bad_id')::bigint from app.audit_log where action = 'alert' order by id desc limit 1), 2::bigint, 'naming the first bad row');
select is((pg_temp.svc('service_role', $$select api.audit_ship_batch()::text$$))::jsonb ? 'rows', false, 'and no rows go out');
select is((pg_temp.svc('service_role', $$select api.audit_ship_batch()::text$$))::jsonb -> 'firstBadId', '2'::jsonb, 'the answer names the bad row in the same camelCase the shipper reads');
update app.audit_log set reason = null where id = 2;
-- The attacker who recomputes the whole chain from row 3 on cannot match the shipped tip.
create function pg_temp.rewrite_from(p_id bigint) returns void language plpgsql as $fn$
declare r app.audit_log; v_prev bytea;
begin
  select hash into v_prev from app.audit_log where id = p_id - 1;
  for r in select * from app.audit_log where id >= p_id order by id loop
    r.prev_hash := v_prev;
    r.reason := coalesce(r.reason, '') || '.';
    r.hash := app.audit_hash(v_prev, r);
    update app.audit_log set prev_hash = r.prev_hash, reason = r.reason, hash = r.hash where id = r.id;
    v_prev := r.hash;
  end loop;
end
$fn$;
select pg_temp.rewrite_from((select to_id from c1));
select is((select (app.verify_audit_chain()).ok), true, 'a rewrite from the shipped tip on is a consistent chain on its own');
select is((pg_temp.svc('service_role', $$select api.audit_ship_batch()::text$$))::jsonb ->> 'problem', 'the anchor row has a different hash than when it was shipped', 'but not against the shipped tip');
delete from app.audit_log where id >= (select to_id from c1);
select is((pg_temp.svc('service_role', $$select api.audit_ship_batch()::text$$))::jsonb ->> 'ok', 'true', 'if the attacker also deletes the audit_shipped rows, the log alone cannot tell');
select is(
  (pg_temp.svc('service_role', format($q$select api.audit_ship_batch(5000, %s, %L)::text$q$, (select to_id from c1), (select last_hash from c1))))::jsonb ->> 'problem',
  'the anchor row is missing', 'but the tip the bucket reports does: deleting the log back past what was shipped is caught');
select is(pg_temp.svc('service_role', $$select api.audit_ship_batch(5000, 5, 'zz')::text$$), 'error:22023', 'a malformed tip is refused');
alter table app.audit_log enable trigger audit_log_no_change;

select * from finish();
rollback;
