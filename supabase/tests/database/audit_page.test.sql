-- R1-M13: the Audit Log page (blueprint 7.32) and the alert feed the worker watches.
--   A. who: the Director, the administrator and the DPO with a second factor; nobody else; each refusal is in the log.
--   B. the filters: by actor, by agent acting for a person, by action, table, subject, kind, date; a bad filter is refused; paging.
--   C. the figures: reveals today by person (top five), exports this week, refused access, privileged reads, break-glass sessions, on an India day and week.
--   D. the alert feed: a broken chain, a reveal limit, a flood of refusals, an opened incident and every break-glass session, after an id, never a value.
begin;
select plan(55);

create function pg_temp.val(p_sub uuid, p_aal text, p_stmt text) returns text
language plpgsql as $fn$
declare v text; v_state text; v_role text := case when p_sub is null then 'anon' else 'authenticated' end;
begin
  perform set_config('request.jwt.claims', jsonb_strip_nulls(jsonb_build_object('role', v_role, 'sub', p_sub, 'aal', p_aal))::text, true);
  begin
    execute format('set local role %I', v_role);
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
create function pg_temp.svc(p_stmt text) returns text
language plpgsql as $fn$
declare v text; v_state text;
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  begin
    set local role service_role;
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
create function pg_temp.dir(p_stmt text) returns text language sql as $$ select pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', p_stmt) $$;

insert into auth.users (id, email) values
  ('44444444-4444-4444-8444-000000000001', 'dir@au.invalid'), ('44444444-4444-4444-8444-000000000002', 'adm@au.invalid'),
  ('44444444-4444-4444-8444-000000000003', 'dpo@au.invalid'), ('44444444-4444-4444-8444-000000000005', 'cns@au.invalid');
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
insert into app.staff_users (id, tenant_id, name) values
  ('44444444-4444-4444-8444-000000000001', '11111111-1111-4111-8111-000000000001', 'Dir'),
  ('44444444-4444-4444-8444-000000000002', '11111111-1111-4111-8111-000000000001', 'Adm'),
  ('44444444-4444-4444-8444-000000000003', '11111111-1111-4111-8111-000000000001', 'Dpo'),
  ('44444444-4444-4444-8444-000000000005', '11111111-1111-4111-8111-000000000001', 'Cns');
insert into app.memberships (tenant_id, staff_user_id, role_id)
select '11111111-1111-4111-8111-000000000001', v.sid::uuid, (select id from app.roles where code = v.role)
from (values
  ('44444444-4444-4444-8444-000000000001', 'DIR'), ('44444444-4444-4444-8444-000000000002', 'ADM'),
  ('44444444-4444-4444-8444-000000000003', 'DPO'), ('44444444-4444-4444-8444-000000000005', 'CNS')
) as v(sid, role);

-- ---- A. who ----------------------------------------------------------------------------------------------------------------------
select is(pg_temp.dir($$select (api.audit_search())->>'granted'$$), 'true', 'the Director with a second factor opens the log');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.audit_search())->>'granted'$$), 'true', 'so does the administrator');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (api.audit_search())->>'granted'$$), 'true', 'and the DPO');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal1', $$select (api.audit_search())->>'code'$$), 'mfa_required', 'a second factor is needed');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.audit_search())->>'code'$$), 'not_permitted', 'a counsellor cannot read the log');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.audit_kpis())->>'code'$$), 'not_permitted', 'nor its figures');
select is(pg_temp.val(null, null, $$select (api.audit_search())->>'code'$$), 'error:42501', 'a call with no sign-in is refused before it starts');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select api.svc_recent_alerts()::text$$), 'error:42501', 'a person cannot read the alert feed: it is for the service role');
select is((select count(*) from app.audit_log where action = 'access_denied' and table_name = 'audit_log' and detail ->> 'kind' = 'audit_page'), 3::bigint, 'the three refusals are in the log');

-- ---- B. the filters ------------------------------------------------------------------------------------------------------------------
-- The log stamps its own time and id on a row, so a test that needs old rows stages them and writes them with the stamping trigger off for that one statement.
create temp table staged (at timestamptz, kind text, who uuid, label text, action text, tbl text, row_id text, fields text[], reason text, detail jsonb);
create function pg_temp.flush() returns void language plpgsql as $fn$
begin
  alter table app.audit_log disable trigger audit_log_chain;
  insert into app.audit_log (id, tenant_id, at, actor_kind, actor_id, actor_label, action, table_name, row_id, fields, reason, detail, prev_hash, hash)
  select (select coalesce(max(id), 0) from app.audit_log) + row_number() over (order by s.at, s.ctid), '11111111-1111-4111-8111-000000000001', s.at, s.kind, s.who, s.label, s.action, s.tbl, s.row_id,
         coalesce(s.fields, '{}'), s.reason, coalesce(s.detail, '{}'), '\x00', '\x00'
  from staged s;
  alter table app.audit_log enable always trigger audit_log_chain;
  delete from staged;
end
$fn$;
-- An agent acts for the Director; the audit trigger has no agent branch yet, so the rows are written the way the audit job writes them.
insert into staged (at, kind, who, label, action, tbl, row_id, fields, reason, detail) values
  ('2030-02-12 09:00:00+05:30', 'agent', '44444444-4444-4444-8444-000000000001', 'agent:inbox-helper', 'reveal', 'lead_contact', 'lead-A', '{phone}', 'asked by the family', '{}'),
  ('2030-02-12 10:00:00+05:30', 'user', '44444444-4444-4444-8444-000000000005', null, 'reveal', 'lead_contact', 'lead-B', '{phone}', 'call back', '{}'),
  ('2030-02-12 10:00:01+05:30', 'user', '44444444-4444-4444-8444-000000000005', null, 'reveal', 'lead_contact', 'lead-C', '{phone,email}', 'call back', '{}'),
  ('2030-02-12 10:30:00+05:30', 'user', '44444444-4444-4444-8444-000000000002', null, 'privileged_read', 'leads', null, null, null, '{"kind": "export", "rows": 40}'),
  ('2030-02-12 10:40:00+05:30', 'user', '44444444-4444-4444-8444-000000000003', null, 'privileged_read', 'breach_register', 'BR-X', null, null, '{"kind": "breach_pack", "rows": 1}'),
  ('2030-02-12 10:50:00+05:30', 'system', null, 'system:ana', 'privileged_read', 'lead_contact', null, null, 'incident 42: restoring a lead by hand', '{"kind": "break_glass", "rows": 1}'),
  ('2030-02-12 11:00:00+05:30', 'user', '44444444-4444-4444-8444-000000000005', null, 'access_denied', 'leads', 'lead-D', null, null, '{"kind": "lead_read", "code": "not_permitted"}');
select pg_temp.flush();
-- Every search below is held to the day those rows were written on.
create function pg_temp.sb(p_f jsonb, p_limit int default 50, p_before bigint default null) returns jsonb language plpgsql as $fn$
begin
  return pg_temp.dir(format($f$select (api.audit_search(%L::jsonb, %s, %L))::text$f$,
    p_f || '{"from": "2030-02-12T00:00:00+05:30", "to": "2030-02-13T00:00:00+05:30"}'::jsonb, p_limit, p_before))::jsonb;
end
$fn$;
create function pg_temp.nb(p_f jsonb) returns text language sql as $$ select jsonb_array_length(pg_temp.sb(p_f) -> 'rows')::text $$;
select is(pg_temp.nb('{"actor_kind": "agent"}'), '1', 'filtered to what an agent did: one row');
select is(pg_temp.sb('{"actor_kind": "agent"}') -> 'rows' -> 0 ->> 'actor_label', 'agent:inbox-helper', 'it names the agent');
select is(pg_temp.sb('{"actor_kind": "agent"}') -> 'rows' -> 0 ->> 'actor_name', 'Dir', 'and the person it acted for');
select is(pg_temp.nb('{"actor_id": "44444444-4444-4444-8444-000000000001"}'), '1', 'filtering to the Director finds the agent''s reveal done on their behalf: the Director has done nothing else');
select is(pg_temp.nb('{"actor_kind": "user", "action": "reveal"}'), '2', 'the counsellor''s two reveals by a person, apart from the agent''s');
select is(pg_temp.sb('{"action": "reveal"}') -> 'rows' -> 0 ->> 'reason', 'call back', 'a reveal carries the reason that was given, newest first');
select is(pg_temp.nb('{"action": "access_denied", "detail_kind": "lead_read"}'), '1', 'a refused access, by its kind');
select is(pg_temp.nb('{"detail_kind": "any_export"}'), '2', 'every kind of export together: the leads export and the breach pack');
select is(pg_temp.nb('{"detail_kind": "export"}'), '1', 'one kind of export alone');
select is(pg_temp.nb('{"detail_kind": "break_glass"}'), '1', 'a break-glass session');
select is(pg_temp.sb('{"detail_kind": "break_glass"}') -> 'rows' -> 0 ->> 'reason', 'incident 42: restoring a lead by hand', 'with the reason its operator wrote');
select is(pg_temp.nb('{"table_name": "lead_contact"}'), '4', 'a table');
select is(pg_temp.nb('{"subject": "lead-B"}'), '1', 'a subject');
select is(pg_temp.dir($$select jsonb_array_length((api.audit_search('{"from": "2030-02-12T10:35:00+05:30", "to": "2030-02-12T10:55:00+05:30"}'))->'rows')::text$$), '2', 'a time range: the pack and the break-glass session');
select is(pg_temp.dir($$select (api.audit_search('{"actor_kind": "robot"}'))->>'code'$$), 'bad_filters', 'an actor kind that does not exist is refused');
select is(pg_temp.dir($$select (api.audit_search('{"action": "peek"}'))->>'code'$$), 'bad_filters', 'so is an action');
select is(pg_temp.dir($$select (api.audit_search('{"actor_id": "not an id"}'))->>'code'$$), 'bad_filters', 'an actor that is not an id');
select is(pg_temp.dir($$select (api.audit_search('{"from": "yesterday-ish"}'))->>'code'$$), 'bad_filters', 'a date that is not one');
select is(pg_temp.dir($$select (api.audit_search('[1]'::jsonb))->>'code'$$), 'bad_filters', 'filters that are not an object');
select is(pg_temp.dir(format($$select (api.audit_search(%L))->>'code'$$, jsonb_build_object('table_name', repeat('x', 81)))), 'bad_filters', 'and a table name too long to be one');
select is(jsonb_array_length(pg_temp.sb('{}', 3) -> 'rows')::text, '3', 'a page is as long as asked');
select isnt(pg_temp.sb('{}', 3) ->> 'next_before_id', null, 'with a pointer to the next page');
select is(jsonb_array_length(pg_temp.sb('{}', 3, (pg_temp.sb('{}', 3) ->> 'next_before_id')::bigint) -> 'rows')::text, '3', 'the next page has the next three');
select is((select min((r ->> 'id')::bigint) from jsonb_array_elements(pg_temp.sb('{}', 3) -> 'rows') r) > (select max((r ->> 'id')::bigint) from jsonb_array_elements(pg_temp.sb('{}', 3, (pg_temp.sb('{}', 3) ->> 'next_before_id')::bigint) -> 'rows') r), true, 'every row on it is older than the first page: none is repeated');
select is(pg_temp.sb('{}', 3, (pg_temp.sb('{}', 3, (pg_temp.sb('{}', 3) ->> 'next_before_id')::bigint) ->> 'next_before_id')::bigint) -> 'next_before_id', 'null'::jsonb, 'the last page has no pointer');
select is(jsonb_array_length(pg_temp.sb('{}', 100000) -> 'rows')::text, '7', 'a limit larger than the cap is capped, not refused');
select is(pg_temp.sb('{}')::text ~ '(prev_hash|"hash"|user_agent)', false, 'the page never carries the hashes or the user agent');

-- ---- C. the figures --------------------------------------------------------------------------------------------------------------------
-- A clock fixed at noon in India on Wednesday 13 March 2030, with rows on and around the edges of the day and the week (the week starts on Monday 11 March).
insert into staged (at, kind, who, label, action, tbl, detail) values
  ('2030-03-13 12:00:00+05:30', 'user', '44444444-4444-4444-8444-000000000005', null, 'reveal', 'lead_contact', '{}'),
  ('2030-03-13 11:00:00+05:30', 'user', '44444444-4444-4444-8444-000000000005', null, 'reveal', 'lead_contact', '{}'),
  ('2030-03-13 00:00:00+05:30', 'user', '44444444-4444-4444-8444-000000000005', null, 'reveal', 'lead_contact', '{}'),
  ('2030-03-12 23:59:00+05:30', 'user', '44444444-4444-4444-8444-000000000005', null, 'reveal', 'lead_contact', '{}'),
  ('2030-03-13 09:00:00+05:30', 'user', '44444444-4444-4444-8444-000000000002', null, 'reveal', 'lead_contact', '{}'),
  ('2030-03-13 10:00:00+05:30', 'agent', '44444444-4444-4444-8444-000000000001', 'agent:inbox-helper', 'reveal', 'lead_contact', '{}'),
  ('2030-03-13 12:30:00+05:30', 'user', '44444444-4444-4444-8444-000000000005', null, 'reveal', 'lead_contact', '{}'),
  ('2030-03-12 10:00:00+05:30', 'user', '44444444-4444-4444-8444-000000000002', null, 'privileged_read', 'leads', '{"kind": "export"}'),
  ('2030-03-11 00:00:00+05:30', 'user', '44444444-4444-4444-8444-000000000002', null, 'privileged_read', 'leads', '{"kind": "access_export"}'),
  ('2030-03-10 23:59:00+05:30', 'user', '44444444-4444-4444-8444-000000000002', null, 'privileged_read', 'leads', '{"kind": "export"}'),
  ('2030-03-13 08:00:00+05:30', 'user', '44444444-4444-4444-8444-000000000003', null, 'privileged_read', 'breach_register', '{"kind": "breach_pack"}'),
  ('2030-03-13 07:00:00+05:30', 'system', null, 'system:ana', 'privileged_read', 'lead_contact', '{"kind": "break_glass"}'),
  ('2030-03-12 07:00:00+05:30', 'system', null, 'system:nightly', 'privileged_read', 'leads', '{"kind": "service_job"}'),
  ('2030-03-13 06:00:00+05:30', 'user', '44444444-4444-4444-8444-000000000005', null, 'access_denied', 'leads', '{"kind": "lead_read"}'),
  ('2030-03-12 06:00:00+05:30', 'user', '44444444-4444-4444-8444-000000000005', null, 'access_denied', 'leads', '{"kind": "lead_read"}');
select pg_temp.flush();
create function pg_temp.kp(p_key text) returns text language sql as $$
  select pg_temp.dir($f$select (api.audit_kpis('2030-03-13 12:00:00+05:30'))->>$f$ || quote_literal(p_key))
$$;
select is(pg_temp.kp('reveals_today_total'), '5', 'reveals today: five, counting from midnight in India and not past the clock (not 23:59 the day before, not 12:30)');
select is(pg_temp.dir($$select (api.audit_kpis('2030-03-13 12:00:00+05:30'))->'reveals_today_top'->0->>'count'$$), '3', 'the most is three, by the counsellor');
select is(pg_temp.dir($$select (api.audit_kpis('2030-03-13 12:00:00+05:30'))->'reveals_today_top'->0->>'name'$$), 'Cns', 'named');
select is(pg_temp.dir($$select jsonb_array_length((api.audit_kpis('2030-03-13 12:00:00+05:30'))->'reveals_today_top')::text$$), '3', 'three people revealed anything');
select is(pg_temp.dir($$select (api.audit_kpis('2030-03-13 12:00:00+05:30'))->'reveals_today_top'->1->>'label'$$), 'agent:inbox-helper', 'the agent is shown by its label');
select is(pg_temp.kp('exports_week'), '3', 'exports this week: Monday midnight in India onward, every kind (the one on Sunday night is last week)');
select is(pg_temp.kp('refused_today'), '1', 'refused today');
select is(pg_temp.kp('refused_week'), '2', 'and this week');
select is(pg_temp.kp('privileged_reads_week'), '5', 'privileged reads this week');
select is(pg_temp.kp('break_glass_week'), '1', 'break-glass sessions this week');
select is((pg_temp.kp('week_start')::timestamptz = '2030-03-11 00:00:00+05:30'::timestamptz), true, 'the week starts at Monday midnight in India');
select is((pg_temp.kp('day_start')::timestamptz = '2030-03-13 00:00:00+05:30'::timestamptz), true, 'and the day at midnight in India');

-- ---- D. the alert feed ----------------------------------------------------------------------------------------------------------------
create temp table base as select coalesce(max(id), 0) as id from app.audit_log;
insert into staged (at, kind, who, label, action, tbl, row_id, detail) values
  (now() - interval '3 minutes', 'system', null, 'system:audit-chain', 'alert', 'audit_log', null, '{"kind": "chain_broken"}'),
  (now() - interval '2 minutes', 'user', '44444444-4444-4444-8444-000000000005', null, 'alert', 'lead_contact', null, '{"kind": "reveal_limit", "limit": 30}'),
  (now() - interval '110 seconds', 'user', '44444444-4444-4444-8444-000000000003', null, 'alert', 'breach_register', 'b1', '{"kind": "breach_opened", "drill": true}'),
  (now() - interval '100 seconds', 'system', null, 'system:ana', 'privileged_read', 'lead_contact', null, '{"kind": "break_glass", "rows": 1}'),
  (now() - interval '90 seconds', 'system', null, 'system:nightly', 'privileged_read', 'leads', null, '{"kind": "service_job"}'),
  (now() - interval '80 seconds', 'system', null, 'system:x', 'alert', null, null, '{"kind": "Contains A Name 9876543210"}'),
  (now() - interval '2 hours', 'system', null, 'system:old', 'alert', null, null, '{"kind": "access_denied_flood"}');
select pg_temp.flush();
create function pg_temp.feed(p_after bigint, p_window text) returns text language plpgsql as $fn$
declare v text;
begin
  v := pg_temp.svc(format($f$select api.svc_recent_alerts(%s, now() - interval %L)::text$f$, p_after, p_window));
  return v;
end
$fn$;
select is(jsonb_array_length(pg_temp.feed((select id from base), '10 minutes')::jsonb)::text, '5', 'five alerts in the last ten minutes: the chain, the limit, the incident, the break-glass session and the one with an odd kind; not the service job, not the one from two hours ago');
select is((select string_agg(a ->> 'kind', ',' order by (a ->> 'id')::bigint) from jsonb_array_elements(pg_temp.feed((select id from base), '10 minutes')::jsonb) a), 'chain_broken,reveal_limit,breach_opened,break_glass,other', 'each by its kind, a break-glass session as break_glass, a kind that is not a short code as other');
select is(pg_temp.feed((select id from base), '10 minutes') ~ '9876543210|Contains A Name|"limit"', false, 'the feed carries no value from the row: the kind and the id');
select is((select (a ->> 'drill')::boolean from jsonb_array_elements(pg_temp.feed((select id from base), '10 minutes')::jsonb) a where a ->> 'kind' = 'breach_opened'), true, 'a drill says so, so the path is exercised without waking anyone');
select is(jsonb_array_length(pg_temp.feed((select id + 3 from base), '10 minutes')::jsonb)::text, '3', 'after an id it returns only what came later, so a restart does not replay the minute');
select is(jsonb_array_length(pg_temp.feed((select id from base), '3 hours')::jsonb)::text, '6', 'a longer window brings the old one back');
select is(pg_temp.svc($$select (jsonb_array_length(api.svc_recent_alerts()) >= 5)::text$$), 'true', 'with no arguments it still answers: from the start of the log, the last ten minutes');

select * from finish();
rollback;
