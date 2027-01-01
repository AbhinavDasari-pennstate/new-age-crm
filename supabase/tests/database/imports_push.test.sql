-- R1-M9, the rest of the database side: the Next best action rules a college publishes, the push subscriptions of staff devices, and the
-- import run (blueprint 7.10).
--   A. rules: the default in force, a publish makes version 1 and 2, a bad shape is refused, a version is never changed or deleted,
--      and only the administrator publishes. Dismissal counts are counts only.
--   B. push: a subscription is saved by the signed-in person, moves with the device, is capped, is deleted by its owner only; the worker
--      gets the number of follow-ups due and the subscription, nothing else; a gone subscription is forgotten.
--   C. imports: the run goes uploaded, checked, importing, done and no other way; the error list holds row numbers and reason codes and
--      nothing else; a second go is refused; only the director and the administrator, with the second factor, touch a run; an old
--      open run is closed.
--   Every write above leaves a row in audit_log, and no audit row carries an endpoint, a key or a value.
begin;
select plan(103);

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
    perform set_config('request.jwt.claims', '', true);
    return 'error:' || v_state;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v;
end
$fn$;

-- The worker's service role, which has no person behind it.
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
    perform set_config('request.jwt.claims', '', true);
    return 'error:' || v_state;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v;
end
$fn$;

-- Staff: 01 director, 02 administrator, 04 team A leader, 05 counsellor, 07 tele-caller.
insert into auth.users (id, email) values
  ('44444444-4444-4444-8444-000000000001', 'dir@ip.invalid'), ('44444444-4444-4444-8444-000000000002', 'adm@ip.invalid'),
  ('44444444-4444-4444-8444-000000000004', 'tl@ip.invalid'), ('44444444-4444-4444-8444-000000000005', 'cns@ip.invalid'),
  ('44444444-4444-4444-8444-000000000007', 'tc@ip.invalid');
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
insert into app.teams (id, tenant_id, name) values ('22222222-2222-4222-8222-000000000001', '11111111-1111-4111-8111-000000000001', 'Team A');
insert into app.staff_users (id, tenant_id, name) values
  ('44444444-4444-4444-8444-000000000001', '11111111-1111-4111-8111-000000000001', 'Dir'),
  ('44444444-4444-4444-8444-000000000002', '11111111-1111-4111-8111-000000000001', 'Adm'),
  ('44444444-4444-4444-8444-000000000004', '11111111-1111-4111-8111-000000000001', 'Tl A'),
  ('44444444-4444-4444-8444-000000000005', '11111111-1111-4111-8111-000000000001', 'Cns One'),
  ('44444444-4444-4444-8444-000000000007', '11111111-1111-4111-8111-000000000001', 'Tc');
insert into app.memberships (tenant_id, staff_user_id, role_id, team_id)
select '11111111-1111-4111-8111-000000000001', v.sid::uuid, (select id from app.roles where code = v.role), v.team::uuid
from (values
  ('44444444-4444-4444-8444-000000000001', 'DIR', null),
  ('44444444-4444-4444-8444-000000000002', 'ADM', null),
  ('44444444-4444-4444-8444-000000000004', 'TL', '22222222-2222-4222-8222-000000000001'),
  ('44444444-4444-4444-8444-000000000005', 'CNS', '22222222-2222-4222-8222-000000000001'),
  ('44444444-4444-4444-8444-000000000007', 'TC', '22222222-2222-4222-8222-000000000001')
) as v(sid, role, team);
insert into app.stages (tenant_id, code, name_en, name_hi, position, kind) values
  ('11111111-1111-4111-8111-000000000001', 'new', 'New', 'New', 10, 'open');

create temp table audit_mark as select coalesce(max(id), 0) as last_id from app.audit_log;

-- ---- A. the rules ------------------------------------------------------------------------------------------------------------
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.nba_rules() -> 'active' ->> 'version')$$), '0', 'with nothing published, version 0 (the default in the code) is in force');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.nba_rules() -> 'versions')::text$$), '[]', 'and there are no earlier versions to list');

create temp table rules_a as select '[{"code":"follow_up_overdue","enabled":true},{"code":"follow_up_today","enabled":true},{"code":"chase_fee","enabled":true},{"code":"remind_draft","enabled":true},{"code":"call_new","enabled":true},{"code":"quiet","enabled":true}]'::jsonb as rules,
  '{"call_after_hours":2,"quiet_days":3,"dismiss_days":3,"remind_days":3}'::jsonb as params;
grant select on rules_a to public;

select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.publish_nba_rules((select rules from rules_a), (select params from rules_a), 'first') ->> 'version')$$), '1', 'the administrator publishes version 1');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.publish_nba_rules('[{"code":"quiet","enabled":true},{"code":"call_new","enabled":false},{"code":"follow_up_today","enabled":true},{"code":"follow_up_overdue","enabled":true},{"code":"chase_fee","enabled":true},{"code":"remind_draft","enabled":true}]'::jsonb, '{"call_after_hours":4,"quiet_days":5,"dismiss_days":7,"remind_days":3}'::jsonb, 'quiet first, call after 4 hours') ->> 'version')$$), '2', 'and version 2, with the rules in another order, one switched off and new settings');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.nba_rules() -> 'active' ->> 'version') || '|' || (api.nba_rules() -> 'active' -> 'rules' -> 0 ->> 'code') || '|' || (api.nba_rules() -> 'active' -> 'params' ->> 'call_after_hours')$$), '2|quiet|4', 'every member of staff then sees version 2 in force, in its order, with its settings');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.nba_rules() -> 'versions' -> 1 ->> 'version') || '|' || (api.nba_rules() -> 'versions' -> 1 ->> 'note')$$), '1|first', 'and version 1 stays on the list, with its note');
select is((select count(*) from app.audit_log where table_name = 'nba_rule_sets' and action = 'insert'), 2::bigint, 'each publish is an audit row');
select is((select count(*) from app.audit_log a where a::text ~* '(quiet first|call_new)'), 0::bigint, 'which names fields, not the rules or the note');

select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.publish_nba_rules('[{"code":"quiet","enabled":true}]'::jsonb, (select params from rules_a)) ->> 'code')$$), 'invalid', 'a rule set that leaves rules out is refused');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.publish_nba_rules('[{"code":"chase_fee","enabled":true},{"code":"remind_draft","enabled":true},{"code":"quiet","enabled":true},{"code":"quiet","enabled":true},{"code":"call_new","enabled":true},{"code":"follow_up_today","enabled":true}]'::jsonb, (select params from rules_a)) ->> 'code')$$), 'invalid', 'or repeats one');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.publish_nba_rules('[{"code":"chase_fee","enabled":true},{"code":"remind_draft","enabled":true},{"code":"lead_score","enabled":true},{"code":"call_new","enabled":true},{"code":"follow_up_today","enabled":true},{"code":"quiet","enabled":true}]'::jsonb, (select params from rules_a)) ->> 'code')$$), 'invalid', 'or names a rule that does not exist (there is no lead score before R5)');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.publish_nba_rules((select rules from rules_a), '{"call_after_hours":0,"quiet_days":3,"dismiss_days":3,"remind_days":3}'::jsonb) ->> 'code')$$), 'invalid', 'a setting below its range is refused');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.publish_nba_rules((select rules from rules_a), '{"call_after_hours":2,"quiet_days":99,"dismiss_days":3,"remind_days":3}'::jsonb) ->> 'code')$$), 'invalid', 'and above it');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.publish_nba_rules((select rules from rules_a), '{"call_after_hours":2.5,"quiet_days":3,"dismiss_days":3,"remind_days":3}'::jsonb) ->> 'code')$$), 'invalid', 'and a setting that is not a whole number');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.publish_nba_rules((select rules from rules_a), '{"call_after_hours":2,"quiet_days":3,"remind_days":3}'::jsonb) ->> 'code')$$), 'invalid', 'and one with a setting missing');
select is((select max(version) from app.nba_rule_sets), 2, 'none of the six refusals stored a version');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.publish_nba_rules((select rules from rules_a), (select params from rules_a)) ->> 'code')$$), 'not_permitted', 'a counsellor cannot publish');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.publish_nba_rules((select rules from rules_a), (select params from rules_a)) ->> 'code')$$), 'not_permitted', 'nor can the director: the rules are Setup, and Setup is the administrator''s');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal1', $$select (api.publish_nba_rules((select rules from rules_a), (select params from rules_a)) ->> 'code')$$), 'not_permitted', 'and the administrator needs the second factor');
select is((select count(*) from app.audit_log where table_name = 'nba_rule_sets' and action = 'access_denied'), 3::bigint, 'each of the three refusals of access is in the audit log');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$update app.nba_rule_sets set note = 'edited' where version = 1$$), 'error:42501', 'a published version cannot be written to, even by the one who published it');
select is(pg_temp.svc($$delete from app.nba_rule_sets$$), 'error:42501', 'nor deleted');
-- The migration role itself is stopped by the ledger guard.
select throws_ok($$update app.nba_rule_sets set note = 'edited'$$, '23001', null, 'and the table itself refuses an edit from anyone');
select throws_ok($$delete from app.nba_rule_sets$$, '23001', null, 'or a delete');
select throws_ok($$insert into app.nba_rule_sets (tenant_id, version, rules, params) values ('11111111-1111-4111-8111-000000000001', 7, (select rules from rules_a), (select params from rules_a))$$, '23514', null, 'and a version number is the next one, never a gap');

-- Dismissal counts: the administrator sees how often each rule was turned down, and why, and not by whom or on which lead.
insert into app.leads (id, tenant_id, enquiry_ref, first_name, phone_masked, owner_id, team_id, stage, dob_declared) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'NA-27-IP0001', 'Asha', '98xxxxxx01', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '2000-01-01');
select pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.dismiss_suggestion('77777777-7777-4777-8777-000000000001', 'quiet', 'wrong_time'))::text$$);
select pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.dismiss_suggestion('77777777-7777-4777-8777-000000000001', 'quiet', 'wrong_time'))::text$$);
select pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.dismiss_suggestion('77777777-7777-4777-8777-000000000001', 'call_new', 'other'))::text$$);
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (select string_agg((c ->> 'rule') || ':' || (c ->> 'reason') || ':' || (c ->> 'version') || ':' || (c ->> 'n'), ',' order by c ->> 'rule') from jsonb_array_elements(api.nba_dismissal_counts(30)) c)$$), 'call_new:other:2:1,quiet:wrong_time:2:2', 'dismissals are counted by rule, reason and the version in force (here 2)');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.nba_dismissal_counts(30))::text ~* '(Asha|Cns One|44444444|77777777)'$$), 'false', 'with no name and no id in it');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.nba_dismissal_counts(30) is null)::text$$), 'true', 'and a counsellor does not see the counts');

-- ---- B. push -----------------------------------------------------------------------------------------------------------------
create temp table keys as select 'AAAAAAAAAAAAAAAAAAAAAA'::text as k1, 'BBBBBBBBBBBBBBBBBBBBBB'::text as k2;
grant select on keys to public;
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.save_push_subscription('https://push.example/dev-1', (select k1 from keys), (select k2 from keys), 'hi') ->> 'saved')$$), 'true', 'a counsellor saves their device');
select is((select staff_id::text || '|' || lang from app.push_subscriptions where endpoint = 'https://push.example/dev-1'), '44444444-4444-4444-8444-000000000005|hi', 'against their own account, with the language of the page');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.save_push_subscription('https://push.example/dev-1', (select k1 from keys), (select k2 from keys), 'en') ->> 'saved')$$), 'true', 'saving it again is fine');
select is((select count(*) from app.push_subscriptions), 1::bigint, 'and keeps one row');
select is(pg_temp.val('44444444-4444-4444-8444-000000000007', 'aal2', $$select (api.save_push_subscription('https://push.example/dev-1', (select k1 from keys), (select k2 from keys), 'en') ->> 'saved')$$), 'true', 'a shared phone signs in as the tele-caller and turns reminders on');
select is((select staff_id::text from app.push_subscriptions where endpoint = 'https://push.example/dev-1'), '44444444-4444-4444-8444-000000000007', 'the device now belongs to the tele-caller: the counsellor no longer gets reminders on it');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.save_push_subscription('http://push.example/x', (select k1 from keys), (select k2 from keys)) ->> 'code')$$), 'invalid', 'an endpoint that is not https is refused');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.save_push_subscription('https://push.example/x', 'short', (select k2 from keys)) ->> 'code')$$), 'invalid', 'so is a key that is not a key');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal1', $$select (api.save_push_subscription('https://push.example/x', (select k1 from keys), (select k2 from keys)) ->> 'code')$$), 'not_permitted', 'and a sign-in without the second factor saves nothing');
select is(pg_temp.val('44444444-4444-4444-8444-000000000004', 'aal2', $$select (select count(*) from app.push_subscriptions)::text$$), 'error:42501', 'nobody reads the subscriptions table directly');
select is(
  (select string_agg(r, ',') from (select pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', format($$select (api.save_push_subscription('https://push.example/n%s', (select k1 from keys), (select k2 from keys)) ->> 'saved')$$, i)) as r from generate_series(1, 10) i) x),
  'true,true,true,true,true,true,true,true,true,true',
  'a person may have ten devices'
);
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.save_push_subscription('https://push.example/n1', (select k1 from keys), (select k2 from keys)) ->> 'saved')$$), 'true', 'a device they already have can still be saved again');
update app.push_subscriptions set updated_at = now() - interval '1 day',
  created_at = now() - case when endpoint = 'https://push.example/n1' then interval '3 days' else interval '2 days' end
where endpoint in ('https://push.example/n1', 'https://push.example/n2');
update app.push_subscriptions set created_at = now() - interval '4 days' where endpoint = 'https://push.example/n3';
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.save_push_subscription('https://push.example/n11', (select k1 from keys), (select k2 from keys)) ->> 'saved')$$), 'true', 'the eleventh device is saved');
select is((select array_agg(endpoint order by endpoint) from app.push_subscriptions where staff_id = '44444444-4444-4444-8444-000000000005'),
  (select array_agg('https://push.example/n' || i order by i::text) from generate_series(2, 11) i),
  'only the least recently updated device goes, with creation time breaking the tie');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.delete_push_subscription('https://push.example/dev-1') ->> 'deleted')$$), 'false', 'a person cannot delete a device that is another person''s');
select is(pg_temp.val('44444444-4444-4444-8444-000000000007', 'aal2', $$select (api.delete_push_subscription('https://push.example/dev-1') ->> 'deleted')$$), 'true', 'but can delete their own');
select is((select count(*) from app.audit_log where table_name = 'push_subscriptions' and action in ('insert', 'update', 'delete')) >= 3, true, 'the saves, the move and the delete are in the audit log');
select is((select count(*) from app.audit_log a where a::text ~* '(push\.example|AAAAAAAAAAAA|BBBBBBBBBBBB)'), 0::bigint, 'and no audit row carries an endpoint or a key');

-- What the worker gets: for each subscription, how many follow-ups its person has due by the end of today (India), and the subscription.
delete from app.push_subscriptions;
insert into app.leads (id, tenant_id, enquiry_ref, first_name, phone_masked, owner_id, team_id, stage, dob_declared) values
  ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000001', 'NA-27-IP0002', 'Bhavna', '98xxxxxx02', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '2000-01-01');
insert into app.tasks (tenant_id, lead_id, due_at, assignee_id, status) values
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', now() - interval '1 day', '44444444-4444-4444-8444-000000000005', 'open'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000002', now() - interval '1 hour', '44444444-4444-4444-8444-000000000005', 'open'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000002', now() - interval '1 hour', '44444444-4444-4444-8444-000000000005', 'done'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000002', now() + interval '3 days', '44444444-4444-4444-8444-000000000005', 'open'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000002', now() - interval '1 hour', '44444444-4444-4444-8444-000000000007', 'cancelled');
select pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.save_push_subscription('https://push.example/cns-phone', (select k1 from keys), (select k2 from keys), 'en'))::text$$);
select pg_temp.val('44444444-4444-4444-8444-000000000007', 'aal2', $$select (api.save_push_subscription('https://push.example/tc-phone', (select k1 from keys), (select k2 from keys), 'hi'))::text$$);
select is(pg_temp.svc($$select (select string_agg((t ->> 'endpoint') || ':' || (t ->> 'due') || ':' || (t ->> 'lang'), ',' order by t ->> 'endpoint') from jsonb_array_elements(api.svc_push_targets()) t)$$), 'https://push.example/cns-phone:2:en', 'only a person with follow-ups due is a target: the counsellor has two open ones due (the done one, the one in 3 days and the other person''s cancelled one do not count)');
select is(pg_temp.svc($$select (select string_agg(k, ',' order by k) from (select jsonb_object_keys(api.svc_push_targets() -> 0) as k) x)$$), 'auth,due,endpoint,id,lang,p256dh', 'and each carries the subscription and the count, no name, no phone, no lead');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select api.svc_push_targets()::text$$), 'error:42501', 'a signed-in person cannot ask for everybody''s subscriptions');
select is(pg_temp.val(null, null, $$select api.svc_push_targets()::text$$), 'error:42501', 'nor can a signed-out caller');
create temp table gone as select id from app.push_subscriptions where endpoint = 'https://push.example/cns-phone';
grant select on gone to public;
select is(pg_temp.svc($$select api.svc_push_forget(array[(select id from gone)])::text$$), '1', 'a subscription the push service says is gone is forgotten');
select is((select count(*) from app.push_subscriptions), 1::bigint, 'and the other stays');

-- Reminders belong to one person (gate item 6). The counsellor turns them on, on a shared phone; their session runs out and the
-- tele-caller opens a page on it.
select pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.save_push_subscription('https://push.example/shared', (select k1 from keys), (select k2 from keys), 'en'))::text$$);
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select api.check_push_subscription('https://push.example/shared') ->> 'mine'$$), 'true', 'the device is the counsellor''s own, so it stays');
select is(pg_temp.val('44444444-4444-4444-8444-000000000007', 'aal1', $$select api.check_push_subscription('https://push.example/shared')::text$$), '{"code": "not_permitted", "mine": null}', 'a sign-in without the second factor is told nothing');
select is(pg_temp.val(null, null, $$select api.check_push_subscription('https://push.example/shared')::text$$), 'error:42501', 'nor is a signed-out caller');
select is(pg_temp.val('44444444-4444-4444-8444-000000000007', 'aal2', $$select api.check_push_subscription('https://push.example/nobody') ->> 'mine'$$), 'false', 'an endpoint nobody holds is not theirs');
select is((select count(*) from app.push_subscriptions where endpoint in ('https://push.example/shared', 'https://push.example/tc-phone')), 2::bigint, 'and none of that removed a device');
select is(pg_temp.svc($$select (select string_agg(t ->> 'endpoint', ',' order by t ->> 'endpoint') from jsonb_array_elements(api.svc_push_targets()) t)$$), 'https://push.example/shared', 'the shared phone gets the counsellor''s count');
select is(pg_temp.val('44444444-4444-4444-8444-000000000007', 'aal2', $$select api.check_push_subscription('https://push.example/shared') ->> 'mine'$$), 'false', 'the tele-caller opens a page on it: it is not theirs');
select is(pg_temp.svc($$select jsonb_array_length(api.svc_push_targets())::text$$), '0', 'and the counsellor''s reminder is gone from it');

-- ---- C. imports ------------------------------------------------------------------------------------------------------------
create temp table run as select '99999999-9999-4999-8999-000000000001'::uuid as id;
grant select on run to public;
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.import_start((select id from run), 'Kochi fair', 'column') ->> 'started')$$), 'true', 'the administrator opens an import run');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.import_start(gen_random_uuid(), 'Delhi fair', 'none') ->> 'started')$$), 'true', 'and so does the director');
select is(pg_temp.val('44444444-4444-4444-8444-000000000004', 'aal2', $$select (api.import_start(gen_random_uuid(), 'x', 'none') ->> 'code')$$), 'not_permitted', 'a team leader does not');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.import_start(gen_random_uuid(), 'x', 'none') ->> 'code')$$), 'not_permitted', 'nor a counsellor');
select is(pg_temp.val('44444444-4444-4444-8444-000000000007', 'aal2', $$select (api.import_start(gen_random_uuid(), 'x', 'none') ->> 'code')$$), 'not_permitted', 'nor a tele-caller');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal1', $$select (api.import_start(gen_random_uuid(), 'x', 'none') ->> 'code')$$), 'mfa_required', 'and the second factor is needed');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.import_start(gen_random_uuid(), 'x', 'by phone') ->> 'code')$$), 'invalid', 'a consent basis that is not on the list is refused');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.import_start(gen_random_uuid(), '   ', 'none') ->> 'code')$$), 'invalid', 'so is a run with no name');
select is((select count(*) from app.import_runs), 2::bigint, 'the five refusals opened nothing');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.import_begin((select id from run)) ->> 'code')$$), 'not_ready', 'a run cannot be started before its dry run');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.import_checked((select id from run), '{"rows":20,"to_create":10,"dropped_dob":10,"duplicates":0,"errors":10,"without_consent":4}'::jsonb,
  '[{"row":3,"reason":"no_adult_dob"},{"row":5,"reason":"no_adult_dob"}]'::jsonb) ->> 'checked')$$), 'true', 'the dry run stores its counts and its error rows');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.import_checked((select id from run), '{"rows":20,"to_create":10,"dropped_dob":10,"duplicates":0,"errors":10,"without_consent":4}'::jsonb, '[]'::jsonb) ->> 'code')$$), 'not_ready', 'and is not stored twice');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.get_import((select id from run)) -> 'error_rows')::text$$), '[{"row": 3, "reason": "no_adult_dob"}, {"row": 5, "reason": "no_adult_dob"}]', 'the director reads the run, error rows by number and reason');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.get_import((select id from run)) is null)::text$$), 'true', 'a counsellor does not');

-- The error list never holds a value.
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.import_start('99999999-9999-4999-8999-000000000002', 'Guard fair', 'none') ->> 'started')$$), 'true', 'a second run is opened');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.import_checked('99999999-9999-4999-8999-000000000002', '{"rows":1,"to_create":0,"dropped_dob":0,"duplicates":0,"errors":1,"without_consent":0}'::jsonb, '[{"row":2,"reason":"no_adult_dob","name":"Asha"}]'::jsonb) ->> 'code')$$), 'invalid', 'an error row with a name beside it is refused');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.import_checked('99999999-9999-4999-8999-000000000002', '{"rows":1,"to_create":0,"dropped_dob":0,"duplicates":0,"errors":1,"without_consent":0}'::jsonb, '[{"row":2,"reason":"Asha Rao 98765"}]'::jsonb) ->> 'code')$$), 'invalid', 'a reason that is a sentence, or anyone''s name or number, is refused');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.import_checked('99999999-9999-4999-8999-000000000002', '{"rows":1,"to_create":0,"dropped_dob":0,"duplicates":0,"errors":1,"without_consent":0}'::jsonb, '[{"row":1,"reason":"no_adult_dob"}]'::jsonb) ->> 'code')$$), 'invalid', 'row 1 is the header, never a record');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.import_checked('99999999-9999-4999-8999-000000000002', '{"rows":-1,"to_create":0,"dropped_dob":0,"duplicates":0,"errors":0,"without_consent":0}'::jsonb, '[]'::jsonb) ->> 'code')$$), 'invalid', 'and a count below zero');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (select status from app.import_runs where id = '99999999-9999-4999-8999-000000000002')$$), 'error:42501', 'the table is not readable by the caller directly');
select is((select status from app.import_runs where id = '99999999-9999-4999-8999-000000000002'), 'uploaded', 'none of the four refusals moved the run');

-- The go: one winner.
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.import_begin((select id from run)) ->> 'begun')$$), 'true', 'the go moves a checked run to importing');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.import_begin((select id from run)) ->> 'code')$$), 'not_ready', 'a second click does not start it again');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.import_cancel((select id from run)) ->> 'cancelled')$$), 'false', 'a run that is writing cannot be cancelled');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.import_finish((select id from run), 10, 0, 4, '[{"row":9,"reason":"create_failed"}]'::jsonb) ->> 'finished')$$), 'true', 'the finish stores what was created');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.get_import((select id from run)) ->> 'status') || '|' || (api.get_import((select id from run)) ->> 'created') || '|' || (api.get_import((select id from run)) ->> 'dropped_dob') || '|' || (api.get_import((select id from run)) ->> 'errors')$$), 'done|10|10|11', 'with the rows dropped at the gate counted with any the database refused, and a failed row counted as an error');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.get_import((select id from run)) -> 'error_rows')::text$$), '[{"row": 3, "reason": "no_adult_dob"}, {"row": 5, "reason": "no_adult_dob"}, {"row": 9, "reason": "create_failed"}]', 'and the error rows, in order of row number');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.import_finish((select id from run), 99, 0, 0, '[]'::jsonb) ->> 'code')$$), 'not_ready', 'a finished run cannot be finished again');
select throws_ok($$update app.import_runs set status = 'checked' where id = '99999999-9999-4999-8999-000000000001'$$, '23001', null, 'and nothing, not even the migration role, can move it back');
select throws_ok($$update app.import_runs set status = 'done' where id = '99999999-9999-4999-8999-000000000002'$$, '23514', null, 'a run cannot jump from uploaded to done');
select throws_ok($$update app.import_runs set source = 'Another name' where id = '99999999-9999-4999-8999-000000000002'$$, '42501', null, 'and the name of a run does not change after it was opened');

select lives_ok($$update app.import_runs set errors = '[{"row": 4, "reason": "has_aadhaar"}]'::jsonb where id = '99999999-9999-4999-8999-000000000002'$$, 'a row left out for an Aadhaar number in it is a reason the error list may hold (R1-M13)');

-- The list, and expiry.
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select jsonb_array_length(api.list_imports())::text$$), '3', 'the page lists the three runs');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.list_imports())::text ~ 'error_rows'$$), 'false', 'without the error rows (the report is fetched for one run at a time)');
update app.import_runs set updated_at = now() - interval '30 hours' where id = '99999999-9999-4999-8999-000000000002';
select is(pg_temp.svc($$select api.svc_expire_imports(24)::text$$), '{99999999-9999-4999-8999-000000000002}', 'a run left open for more than a day is closed and its id comes back so the file is deleted');
select is((select status from app.import_runs where id = '99999999-9999-4999-8999-000000000002'), 'cancelled', 'it was only uploaded, so it is cancelled');
select is(pg_temp.svc($$select api.svc_expire_imports(24)::text$$), '{}', 'and nothing else is touched, nor the finished one');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select api.svc_expire_imports(24)::text$$), 'error:42501', 'a signed-in person cannot run the job');

-- The duplicate check takes indexes and gives indexes back.
update app.leads set phone_bidx = 'bidx-p-1', email_bidx = 'bidx-e-1' where id = '77777777-7777-4777-8777-000000000001';
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.existing_contacts(array['bidx-p-1', 'bidx-p-9'], array['bidx-e-9']))::text$$), '{"email": [], "phone": ["bidx-p-1"]}', 'of the indexes sent, the ones that already belong to a lead come back');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.existing_contacts(array['bidx-p-1'], '{}') is null)::text$$), 'true', 'only the roles that import may ask');

-- Every write by an import is in the audit log.
select is((select count(*) from app.audit_log where table_name = 'import_runs' and action = 'insert' and id > (select last_id from audit_mark)), 3::bigint, 'the three runs opened are three audit rows');
select is((select count(*) from app.audit_log where table_name = 'import_runs' and action = 'update' and id > (select last_id from audit_mark)) >= 4, true, 'and the checks, the go, the finish and the expiry are audit rows too');
select is((select count(*) from app.audit_log a where a.id > (select last_id from audit_mark) and a::text ~* '(Kochi fair|Delhi fair|Guard fair|no_adult_dob)'), 0::bigint, 'none of which carries the name of a run or an error row');

select * from finish();
rollback;
