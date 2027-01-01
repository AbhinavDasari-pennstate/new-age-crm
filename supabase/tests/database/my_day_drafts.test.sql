-- R2-M3 T4, the two new My Day rules: an unfinished application left alone for some days, and an admission fee due by the end of tomorrow.
-- Only the two dates leave the application and the offer (a counsellor is outside the offer policy), only for the caller's own leads.
--   A. which lead is in the new group (3), and the dates on its row
--   B. the rule sets: six rules and four settings in a new version; an older version of four is read with the two added after it
--   C. the rules switched off, and another number of days
begin;
select plan(28);

create function pg_temp.val(p_sub uuid, p_stmt text) returns text
language plpgsql as $fn$
declare v text; v_state text;
begin
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', p_sub, 'aal', 'aal2')::text, true);
  begin
    set local role authenticated;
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

create function pg_temp.lead(n integer) returns uuid language sql immutable as $$ select ('77777777-7777-4777-8777-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.app(n integer) returns uuid language sql immutable as $$ select ('abababab-abab-4bab-8bab-' || lpad(n::text, 12, '0'))::uuid $$;
-- 05 is the counsellor whose queue is read, 06 another, 02 the administrator.
create function pg_temp.who(n integer) returns uuid language sql immutable as $$ select ('44444444-4444-4444-8444-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.day_end() returns timestamptz language sql stable as $$ select (date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata') + interval '1 day' $$;
-- The refs in the queue with their group, in order.
create function pg_temp.queue() returns text language sql as $fn$
  select pg_temp.val(pg_temp.who(5), $$select coalesce((select string_agg(right(r ->> 'enquiry_ref', 2) || ':' || (r ->> 'g'), ',' order by r ->> 'enquiry_ref') from jsonb_array_elements(api.my_day(200) -> 'rows') r), 'none')$$)
$fn$;
create function pg_temp.row_of(n integer, p_key text) returns text language sql as $fn$
  select pg_temp.val(pg_temp.who(5), format($$select r ->> %L from jsonb_array_elements(api.my_day(200) -> 'rows') r where r ->> 'lead_id' = %L$$, p_key, pg_temp.lead(n)))
$fn$;

insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
insert into auth.users (id, email) select pg_temp.who(n), 's' || n || '@draft.invalid' from unnest(array[2, 5, 6]) n;
insert into app.teams (id, tenant_id, name) values ('22222222-2222-4222-8222-000000000001', '11111111-1111-4111-8111-000000000001', 'Team A');
insert into app.staff_users (id, tenant_id, name) select pg_temp.who(n), '11111111-1111-4111-8111-000000000001', 'S' || n from unnest(array[2, 5, 6]) n;
insert into app.memberships (tenant_id, staff_user_id, role_id, team_id)
select '11111111-1111-4111-8111-000000000001', pg_temp.who(v.n), (select id from app.roles where code = v.r), v.t::uuid
from (values (2, 'ADM', null), (5, 'CNS', '22222222-2222-4222-8222-000000000001'), (6, 'CNS', '22222222-2222-4222-8222-000000000001')) v(n, r, t);
insert into app.stages (tenant_id, code, name_en, name_hi, position, kind) values ('11111111-1111-4111-8111-000000000001', 'new', 'New', 'New', 10, 'open');
insert into app.programmes (id, tenant_id, name, level) values ('33333333-3333-4333-8333-000000000001', '11111111-1111-4111-8111-000000000001', 'BSc', 'UG');
insert into app.intakes (id, tenant_id, academic_year, opens_on, closes_on) values
  ('eeeeeeee-eeee-4eee-8eee-000000000001', '11111111-1111-4111-8111-000000000001', '2027-28', (now() - interval '60 days')::date, (now() + interval '60 days')::date),
  ('eeeeeeee-eeee-4eee-8eee-000000000002', '11111111-1111-4111-8111-000000000001', '2026-27', (now() - interval '90 days')::date, (now() - interval '2 days')::date);
insert into app.consent_notices (id, tenant_id, version, language, body) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000001', '11111111-1111-4111-8111-000000000001', 1, 'en',
   '{"title":"t","intro":"i","withdrawal":"w","fields":[{"key":"name","label":"Name"}],"purposes":[{"purpose":"counselling_contact","label":"l","detail":"d","required":true},{"purpose":"application_processing","label":"l","detail":"d","required":false}]}');

-- Every lead was called an hour ago unless a case says otherwise, so only the new facts (or a follow-up) can put it in the queue.
create function pg_temp.lead_of(n integer, p_owner integer default 5, p_called interval default '1 hour', p_agreed boolean default true) returns void language plpgsql as $fn$
begin
  insert into app.leads (id, tenant_id, enquiry_ref, first_name, phone_masked, owner_id, team_id, stage, dob_declared, created_at)
  values (pg_temp.lead(n), '11111111-1111-4111-8111-000000000001', 'NA-27-DR' || lpad(n::text, 4, '0'), 'L' || n, '98xxxxxx01', pg_temp.who(p_owner), '22222222-2222-4222-8222-000000000001', 'new', '2000-01-01', now() - interval '40 days');
  insert into app.interactions (tenant_id, lead_id, kind, direction, occurred_at, actor_id)
  values ('11111111-1111-4111-8111-000000000001', pg_temp.lead(n), 'call', 'outbound', now() - p_called, pg_temp.who(p_owner));
  if p_agreed then
    insert into app.consents (tenant_id, lead_id, purpose, given_at, notice_id, channel)
    values ('11111111-1111-4111-8111-000000000001', pg_temp.lead(n), 'application_processing', now(), 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'staff');
  end if;
end
$fn$;
create function pg_temp.apply_(n integer, p_status text, p_age interval default '5 days', p_intake integer default 1) returns void language sql as $fn$
  insert into app.applications (id, tenant_id, lead_id, intake_id, programme_ids, status, created_at, updated_at)
  values (pg_temp.app(n), '11111111-1111-4111-8111-000000000001', pg_temp.lead(n), ('eeeeeeee-eeee-4eee-8eee-00000000000' || p_intake)::uuid,
    array['33333333-3333-4333-8333-000000000001']::uuid[], p_status, now() - p_age, now() - p_age)
$fn$;
create function pg_temp.offer(n integer, p_expires timestamptz, p_status text default 'issued', p_fee bigint default 500000) returns void language sql as $fn$
  insert into app.offers (tenant_id, application_id, programme_id, category_seat, quota, fee_due_paise, expires_at, status)
  values ('11111111-1111-4111-8111-000000000001', pg_temp.app(n), '33333333-3333-4333-8333-000000000001', 'sc', 'management', p_fee, p_expires, p_status)
$fn$;

-- 1: a draft left 5 days. 2: left 1 day. 3: the intake has closed. 4: the application agreement never given. 5: taken back.
-- 6: a fee due by the end of tomorrow. 7: due a minute later. 8: paid. 9: declined. 10: nothing to pay. 11: another counsellor's draft.
-- 12: a fee due and an overdue follow-up. 13: a draft and no contact for 10 days. 14: only no contact for 10 days.
-- 15: an old draft whose document was added yesterday. 16: a merged record's offer counts for the profile it went into (17).
select pg_temp.lead_of(n) from unnest(array[1, 2, 3, 5, 6, 7, 8, 9, 10, 12, 15, 16, 17]) n;
select pg_temp.lead_of(11, 6);
select pg_temp.lead_of(4, 5, '1 hour', false);
select pg_temp.lead_of(n, 5, '10 days') from unnest(array[13, 14]) n;
select pg_temp.apply_(1, 'draft');
select pg_temp.apply_(2, 'draft', '1 day');
select pg_temp.apply_(3, 'draft', '5 days', 2);
select pg_temp.apply_(4, 'draft');
select pg_temp.apply_(5, 'draft');
insert into app.consents (tenant_id, lead_id, purpose, withdrawn_at, notice_id, channel) values ('11111111-1111-4111-8111-000000000001', pg_temp.lead(5), 'application_processing', now(), 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'portal');
select pg_temp.apply_(n, 'offer_issued') from unnest(array[6, 7, 8, 9, 10, 12, 16]) n;
select pg_temp.offer(6, pg_temp.day_end() + interval '1 day' - interval '1 minute');
select pg_temp.offer(7, pg_temp.day_end() + interval '1 day' + interval '1 minute');
select pg_temp.offer(8, now() + interval '1 hour', 'accepted');
insert into app.payments (tenant_id, application_id, payer, purpose, amount_paise, status, captured_at, offer_id) values ('11111111-1111-4111-8111-000000000001', pg_temp.app(8), 'applicant', 'admission_fee', 500000, 'captured', now(), (select id from app.offers where application_id = pg_temp.app(8)));
select pg_temp.offer(9, now() + interval '1 hour', 'declined');
select pg_temp.offer(10, now() + interval '1 hour', 'issued', 0);
select pg_temp.apply_(11, 'draft');
select pg_temp.offer(12, now() + interval '1 hour');
insert into app.tasks (tenant_id, lead_id, due_at, assignee_id, status, kind) values ('11111111-1111-4111-8111-000000000001', pg_temp.lead(12), now() - interval '2 hours', pg_temp.who(5), 'open', 'application_draft');
select pg_temp.apply_(13, 'draft');
select pg_temp.apply_(15, 'draft', '10 days');
insert into app.documents (tenant_id, application_id, doc_type, s3_key, updated_at) values ('11111111-1111-4111-8111-000000000001', pg_temp.app(15), 'photo', 'k', now() - interval '1 day');
select pg_temp.offer(16, now() + interval '1 hour');
update app.leads set duplicate_of = pg_temp.lead(17) where id = pg_temp.lead(16);

-- ---- A. the new group ---------------------------------------------------------------------------------------------------------
select is(pg_temp.queue(), '01:3,06:3,12:1,13:3,14:4,17:3', 'a draft left, a fee due by the end of tomorrow and no other; a follow-up keeps its own group; quiet is 4');
select is(pg_temp.val(pg_temp.who(5), $$select (api.my_day() -> 'counts' ->> 'overdue') || ',' || (api.my_day() -> 'counts' ->> 'drafts') || ',' || (api.my_day() -> 'counts' ->> 'quiet')$$), '1,4,1', 'the sizes of the groups');
select is(pg_temp.row_of(1, 'draft_since')::timestamptz, (select updated_at from app.applications where id = pg_temp.app(1)), 'the draft row carries when it was last touched');
select is(pg_temp.row_of(1, 'fee_due_at'), null, 'and no fee date');
select is(pg_temp.row_of(6, 'fee_due_at')::timestamptz, (select expires_at from app.offers where application_id = pg_temp.app(6)), 'the offer row carries the date the fee is due');
select is(pg_temp.row_of(6, 'draft_since'), null, 'and no draft date');
select is(pg_temp.row_of(17, 'fee_due_at') is not null, true, 'a merged record''s offer is shown on the profile it went into');
select is(pg_temp.row_of(12, 'task_kind'), 'application_draft', 'the row says which kind of follow-up it is');
select ok(pg_temp.val(pg_temp.who(5), $$select api.my_day(200)::text$$) !~* 'category|quota|seat|management|"sc"|fee_due_paise', 'no category, seat or quota leaves with the dates');
select is(pg_temp.val(pg_temp.who(5), $$select count(*)::text from app.offers$$), 'error:42501', 'and the counsellor still cannot read the offer');
select is(has_function_privilege('authenticated', 'app.my_day_facts(uuid[], boolean, boolean)', 'execute'), false, 'nor call the function behind it');
select is(pg_temp.val(pg_temp.who(5), format($$select (api.dismiss_suggestion(%L, 'chase_fee', 'already_done') ->> 'dismissed')$$, pg_temp.lead(6))), 'true', 'the fee suggestion can be set aside');
select is(pg_temp.val(pg_temp.who(5), format($$select (api.dismiss_suggestion(%L, 'remind_draft', 'other') ->> 'dismissed')$$, pg_temp.lead(1))), 'true', 'and the draft one');

select is(pg_temp.val(pg_temp.who(5), format($$select kind from api.list_follow_ups('open') where lead_id = %L$$, pg_temp.lead(12))), 'application_draft', 'the Follow-ups page can name the job''s task');

-- ---- B. versions of the rules ----------------------------------------------------------------------------------------------------
select is(pg_temp.val(pg_temp.who(5), $$select (select string_agg(r ->> 'code', ',') from jsonb_array_elements(api.nba_rules() -> 'active' -> 'rules') r) || '|' || (api.nba_rules() -> 'active' -> 'params' ->> 'remind_days')$$),
  'follow_up_overdue,follow_up_today,chase_fee,remind_draft,call_new,quiet|3', 'the default order, with 3 days');

-- A version published before this milestone: four rules, three settings. It is written past the guard, as it was before it changed.
alter table app.nba_rule_sets disable trigger nba_rule_sets_guard;
insert into app.nba_rule_sets (tenant_id, version, rules, params) values ('11111111-1111-4111-8111-000000000001', 1,
  '[{"code":"quiet","enabled":true},{"code":"call_new","enabled":false},{"code":"follow_up_today","enabled":true},{"code":"follow_up_overdue","enabled":true}]',
  '{"call_after_hours":4,"quiet_days":5,"dismiss_days":7}');
alter table app.nba_rule_sets enable trigger nba_rule_sets_guard;
select is(pg_temp.val(pg_temp.who(5), $$select (select string_agg(r ->> 'code' || ':' || (r ->> 'enabled'), ',') from jsonb_array_elements(api.nba_rules() -> 'active' -> 'rules') r)$$),
  'quiet:true,call_new:false,follow_up_today:true,follow_up_overdue:true,chase_fee:true,remind_draft:true', 'the older version is read with the two added after it, on');
select is(pg_temp.val(pg_temp.who(5), $$select (api.nba_rules() -> 'active' -> 'params')::text$$), '{"quiet_days": 5, "remind_days": 3, "dismiss_days": 7, "call_after_hours": 4}', 'with its own settings and the default for the new one');
select is((select jsonb_array_length(rules)::text || '|' || (params ->> 'remind_days' is null)::text from app.nba_rule_sets where version = 1), '4|true', 'and nothing published is changed');
select is(pg_temp.queue(), '01:3,06:3,12:1,13:3,14:4,17:3', 'the new rules are on under it');

create temp table six as select '[{"code":"follow_up_overdue","enabled":true},{"code":"follow_up_today","enabled":true},{"code":"chase_fee","enabled":true},{"code":"remind_draft","enabled":true},{"code":"call_new","enabled":true},{"code":"quiet","enabled":true}]'::jsonb as rules,
  '{"call_after_hours":2,"quiet_days":3,"dismiss_days":3,"remind_days":1}'::jsonb as params;
grant select on six to public;
select is(pg_temp.val(pg_temp.who(2), $$select api.publish_nba_rules((select rules from six) - 2 - 2, (select params from six)) ->> 'code'$$), 'invalid', 'a new version with four rules is refused');
select is(pg_temp.val(pg_temp.who(2), $$select api.publish_nba_rules((select rules from six), (select params from six) - 'remind_days') ->> 'code'$$), 'invalid', 'and one with three settings');
select is(pg_temp.val(pg_temp.who(2), $$select api.publish_nba_rules((select rules from six), (select params from six) || '{"remind_days":31}') ->> 'code'$$), 'invalid', 'and 31 days');

-- ---- C. another number of days, and the rules off -----------------------------------------------------------------------------
select is(pg_temp.val(pg_temp.who(2), $$select api.publish_nba_rules((select rules from six), (select params from six)) ->> 'version'$$), '2', 'six rules and four settings publish');
select is(pg_temp.queue(), '01:3,02:3,06:3,12:1,13:3,14:4,15:3,17:3', 'at one day, the draft of yesterday and the one with yesterday''s document are due');
select is(pg_temp.val(pg_temp.who(2), $$select api.publish_nba_rules((select jsonb_agg(case when r ->> 'code' = 'remind_draft' then r || '{"enabled":false}' else r end) from six, jsonb_array_elements(rules) r), (select params from six)) ->> 'version'$$), '3', 'the draft rule off');
select is(pg_temp.queue(), '06:3,12:1,13:4,14:4,17:3', 'drafts leave the group; the quiet one is quiet again');
select is(pg_temp.val(pg_temp.who(2), $$select api.publish_nba_rules((select jsonb_agg(case when r ->> 'code' in ('remind_draft', 'chase_fee') then r || '{"enabled":false}' else r end) from six, jsonb_array_elements(rules) r), (select params from six)) ->> 'version'$$), '4', 'and both off');
select is(pg_temp.queue() || '|' || coalesce(pg_temp.row_of(12, 'fee_due_at'), 'no date'), '12:1,13:4,14:4|no date', 'no fee date is read when its rule is off');

select * from finish();
rollback;
