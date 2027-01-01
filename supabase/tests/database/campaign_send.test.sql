-- R3-M4: drafting, sending, testing and stopping a campaign: who may, which text, when it leaves, what it changes on the
-- profile, and the figures. The profiles a campaign reaches are campaign_audience.test.sql.
begin;
select plan(98);

create function pg_temp.val(p_sub uuid, p_stmt text, p_aal text default 'aal2') returns text
language plpgsql as $fn$
declare v text; v_state text;
begin
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', p_sub, 'aal', p_aal)::text, true);
  begin
    set local role authenticated;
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
create function pg_temp.uid(p_kind text, p_n int) returns uuid language sql immutable as $fn$
  select (p_kind || '0000000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid
$fn$;
create function pg_temp.lid(p_n int) returns uuid language sql immutable as $fn$ select pg_temp.uid('7', p_n) $fn$;
-- Tomorrow (p_day 1) or the day after at a time on the wall clock of India.
create function pg_temp.ist(p_day int, p_time text) returns timestamptz language sql stable as $fn$
  select ((((now() at time zone 'Asia/Kolkata')::date + p_day) + p_time::time) at time zone 'Asia/Kolkata')
$fn$;

insert into app.tenants (id, name) values (pg_temp.uid('1', 1), 'College One');
insert into app.settings (singleton, tenant_id) values (true, pg_temp.uid('1', 1));
insert into app.teams (id, tenant_id, name) values (pg_temp.uid('2', 1), pg_temp.uid('1', 1), 'Team A');
-- Staff: 1 director, 2 administrator, 5 marketing manager, 6 marketing executive, 9 counsellor.
insert into auth.users (id, email) select pg_temp.uid('4', n), 's' || n || '@send.invalid' from unnest(array[1, 2, 5, 6, 9]) n;
insert into app.staff_users (id, tenant_id, name) select pg_temp.uid('4', n), pg_temp.uid('1', 1), 'Staff ' || n from unnest(array[1, 2, 5, 6, 9]) n;
insert into app.memberships (tenant_id, staff_user_id, role_id, team_id)
select pg_temp.uid('1', 1), pg_temp.uid('4', v.n), (select id from app.roles where code = v.role), v.team
from (values (1, 'DIR', null), (2, 'ADM', null), (5, 'MKM', null), (6, 'MKE', null), (9, 'CNS', pg_temp.uid('2', 1))) v(n, role, team);
insert into app.stages (tenant_id, code, name_en, name_hi, position, kind) values (pg_temp.uid('1', 1), 'new', 'New', 'New', 10, 'open');
insert into app.consent_notices (id, tenant_id, version, language, body) values (pg_temp.uid('a', 1), pg_temp.uid('1', 1), 1, 'en',
  '{"title":"t","intro":"i","withdrawal":"w","fields":[{"key":"name","label":"Name"}],"purposes":[{"purpose":"counselling_contact","label":"l","detail":"d","required":true},{"purpose":"application_processing","label":"l","detail":"d","required":false},{"purpose":"marketing_whatsapp","label":"l","detail":"d","required":false},{"purpose":"marketing_sms","label":"l","detail":"d","required":false},{"purpose":"marketing_email","label":"l","detail":"d","required":false}]}');

-- 1 the WhatsApp marketing text, 2 the SMS one, 3 an SMS with no DLT id, 4 one only submitted, 5 switched off, 6 utility,
-- 7 with a blank, 8 an ordinary update for a staff send, 9 marketing email.
insert into app.templates (id, tenant_id, code, name, channel, language, category, subject, body, variable_count, consent_purpose, dlt_template_id, dlt_header, dlt_category, wa_template_name, wa_approval_status, approval_status, active) values
  (pg_temp.uid('b', 1), pg_temp.uid('1', 1), 't_wa', 'Open day', 'whatsapp', 'en', 'marketing', null, 'Visit us. {{ref}} {{withdraw}}', 0, 'marketing_whatsapp', null, null, null, 't_wa', 'approved', null, true),
  (pg_temp.uid('b', 2), pg_temp.uid('1', 1), 't_sms', 'Sms offer', 'sms', 'en', 'marketing', null, 'Visit us. {{ref}} {{withdraw}}', 0, 'marketing_sms', '1107160000000000001', 'COLLEG', 'promotional', null, null, null, true),
  (pg_temp.uid('b', 3), pg_temp.uid('1', 1), 't_nodlt', 'No id', 'sms', 'en', 'marketing', null, 'Visit us. {{ref}} {{withdraw}}', 0, 'marketing_sms', null, null, null, null, null, null, true),
  (pg_temp.uid('b', 4), pg_temp.uid('1', 1), 't_sub', 'Submitted', 'sms', 'en', 'marketing', null, 'Visit us. {{ref}} {{withdraw}}', 0, 'marketing_sms', null, null, null, null, null, 'submitted', false),
  (pg_temp.uid('b', 5), pg_temp.uid('1', 1), 't_off', 'Off', 'whatsapp', 'en', 'marketing', null, 'Visit us. {{ref}} {{withdraw}}', 0, 'marketing_whatsapp', null, null, null, 't_off', 'approved', null, false),
  (pg_temp.uid('b', 6), pg_temp.uid('1', 1), 't_util', 'Utility', 'whatsapp', 'en', 'utility', null, 'An update. {{ref}}', 0, 'counselling_contact', null, null, null, 't_util', 'approved', null, true),
  (pg_temp.uid('b', 7), pg_temp.uid('1', 1), 't_blank', 'Blank', 'whatsapp', 'en', 'marketing', null, 'Hi {{1}}. {{ref}} {{withdraw}}', 1, 'marketing_whatsapp', null, null, null, 't_blank', 'approved', null, true),
  (pg_temp.uid('b', 9), pg_temp.uid('1', 1), 't_mail', 'Mail', 'email', 'en', 'marketing', 'News', 'Visit us. {{ref}} {{withdraw}}', 0, 'marketing_email', null, null, null, null, null, null, true);

-- 35 adults who gave the WhatsApp marketing consent, and a contact for each.
insert into app.leads (id, tenant_id, enquiry_ref, first_name, phone_bidx, phone_masked, city, stage, dob_declared)
select pg_temp.lid(n), pg_temp.uid('1', 1), 'NA-27-CS' || lpad(n::text, 4, '0'), 'Zzyname' || n, 'p-' || n, '98xxxxxx' || lpad(n::text, 2, '0'), case when n <= 3 then 'Few' else 'Many' end, 'new', '2000-01-01'
from generate_series(1, 35) n;
insert into app.lead_contact (lead_id, tenant_id, phone_enc) select pg_temp.lid(n), pg_temp.uid('1', 1), decode('0a', 'hex') from generate_series(1, 35) n;
insert into app.consents (tenant_id, lead_id, purpose, given_at, notice_id, channel)
select pg_temp.uid('1', 1), pg_temp.lid(n), p.purpose, now(), pg_temp.uid('a', 1), 'staff' from generate_series(1, 35) n cross join unnest(array['counselling_contact', 'marketing_whatsapp']) p(purpose);

insert into app.saved_views (id, tenant_id, owner_id, name, filters) values
  (pg_temp.uid('9', 1), pg_temp.uid('1', 1), pg_temp.uid('4', 5), 'Few', '{"city": "Few", "q": "zzy", "phone_bidx": "p-1", "email_bidx": "e-1"}'),
  (pg_temp.uid('9', 2), pg_temp.uid('1', 1), pg_temp.uid('4', 5), 'Many', '{"city": "Many"}'),
  (pg_temp.uid('9', 3), pg_temp.uid('1', 1), pg_temp.uid('4', 5), 'Nobody', '{"city": "Nowhere"}'),
  (pg_temp.uid('9', 4), pg_temp.uid('1', 1), pg_temp.uid('4', 6), 'Private of the executive', '{}');

-- Every answer of a campaign function, to be read at the end for anything that names a person.
create temp table answers (body text);
create function pg_temp.call(p_n int, p_stmt text, p_aal text default 'aal2') returns jsonb language plpgsql as $fn$
declare v text;
begin
  v := pg_temp.val(pg_temp.uid('4', p_n), format('select (%s)::text', p_stmt), p_aal);
  insert into answers values (v);
  return v::jsonb;
end
$fn$;
create function pg_temp.save(p_n int, p_name text, p_view int, p_template int, p_id uuid default null, p_seen text default null, p_aal text default 'aal2') returns jsonb language sql as $fn$
  select pg_temp.call(p_n, format('api.save_campaign(%L, %L, jsonb_build_object(''name'', %L::text, ''view_id'', %L::uuid, ''template_id'', %L::uuid))',
    p_id, p_seen, p_name, case when p_view is not null then pg_temp.uid('9', p_view) end, pg_temp.uid('b', p_template)), p_aal)
$fn$;
create function pg_temp.get(p_n int, p_id uuid, p_aal text default 'aal2') returns jsonb language sql as $fn$ select pg_temp.call(p_n, format('api.campaign(%L)', p_id), p_aal) $fn$;
create function pg_temp.seen(p_id uuid) returns text language sql as $fn$ select pg_temp.get(5, p_id) ->> 'seen' $fn$;
create function pg_temp.send(p_n int, p_id uuid, p_at timestamptz default null, p_aal text default 'aal2') returns jsonb language sql as $fn$
  select pg_temp.call(p_n, format('api.send_campaign(%L, %L, %L)', p_id, pg_temp.seen(p_id), p_at), p_aal)
$fn$;
create function pg_temp.try(p_n int, p_id uuid, p_ref text, p_aal text default 'aal2') returns jsonb language sql as $fn$
  select pg_temp.call(p_n, format('api.test_campaign(%L, %L, %L)', p_id, pg_temp.seen(p_id), p_ref), p_aal)
$fn$;
create function pg_temp.stop(p_n int, p_id uuid, p_aal text default 'aal2') returns jsonb language sql as $fn$ select pg_temp.call(p_n, format('api.stop_campaign(%L)', p_id), p_aal) $fn$;
-- A new draft on a view and template, as the marketing manager, and its id.
create function pg_temp.draft(p_view int default 1, p_template int default 1) returns uuid language sql as $fn$
  select (pg_temp.save(5, 'Draft', p_view, p_template) ->> 'id')::uuid
$fn$;
create function pg_temp.rows(p_id uuid) returns bigint language sql as $fn$ select count(*) from app.message_sends where campaign_id = p_id $fn$;

-- ---- who may -----------------------------------------------------------------------------------------------------------
create temp table d as select pg_temp.draft() as id;
select ok((pg_temp.save(6, 'By the executive', 4, 1) ->> 'saved')::boolean, 'the marketing executive may draft');
select is(pg_temp.send(6, (select id from d)) ->> 'code', 'cannot_send', 'and may not send');
select is(pg_temp.try(6, (select id from d), 'NA-27-CS0001') ->> 'code', 'cannot_send', 'nor test');
select is(pg_temp.stop(6, (select id from d)) ->> 'code', 'cannot_send', 'nor stop');
select is(pg_temp.rows((select id from d)), 0::bigint, 'and nothing was queued');
select is((pg_temp.call(6, 'api.list_campaigns()') ->> 'may_send')::boolean, false, 'the list says so to the executive');
select is((pg_temp.call(5, 'api.list_campaigns()') ->> 'may_send')::boolean, true, 'and that the manager may');
select is(
  (select string_agg(concat_ws(' ', v.n, pg_temp.save(v.n, 'X', 1, 1) ->> 'code', pg_temp.send(v.n, (select id from d)) ->> 'code', pg_temp.try(v.n, (select id from d), 'NA-27-CS0001') ->> 'code',
    pg_temp.stop(v.n, (select id from d)) ->> 'code', pg_temp.call(v.n, 'api.list_campaigns()') ->> 'code', pg_temp.get(v.n, (select id from d)) ->> 'code'), '; ' order by v.n)
   from (values (1), (2), (9)) v(n)),
  '1 no_access no_access no_access no_access no_access no_access; 2 no_access no_access no_access no_access no_access no_access; 9 no_access no_access no_access no_access no_access no_access',
  'the director (bulk send, no campaigns), the administrator and a counsellor are refused everything');
select is(
  concat_ws(' ', pg_temp.save(5, 'X', 1, 1, p_aal => 'aal1') ->> 'code', pg_temp.send(5, (select id from d), p_aal => 'aal1') ->> 'code', pg_temp.try(5, (select id from d), 'NA-27-CS0001', 'aal1') ->> 'code',
    pg_temp.stop(5, (select id from d), 'aal1') ->> 'code', pg_temp.call(5, 'api.list_campaigns()', 'aal1') ->> 'code', pg_temp.get(5, (select id from d), 'aal1') ->> 'code'),
  'mfa_required mfa_required mfa_required mfa_required mfa_required mfa_required', 'the manager without a second factor is refused everything');
select ok((select count(*) from app.audit_log where action = 'access_denied' and detail ->> 'kind' = 'campaign') >= 20, 'each refusal is audited');

-- ---- drafting -------------------------------------------------------------------------------------------------------------
select is((pg_temp.get(5, (select id from d)) #> '{campaign,filters}')::text, '{"city": "Few"}', 'the copy of the view holds no search text and no contact index');
select is(pg_temp.get(5, (select id from d)) #>> '{campaign,view_name}', 'Few', 'and keeps the view''s name');
update app.saved_views set filters = '{"city": "Many"}', name = 'Changed' where id = pg_temp.uid('9', 1);
select is(pg_temp.get(5, (select id from d)) #>> '{draft,in_view}', '3', 'a view changed later does not change the campaign');
update app.saved_views set filters = '{"city": "Few"}', name = 'Few' where id = pg_temp.uid('9', 1);
select is(pg_temp.save(5, '   ', 1, 1) ->> 'code', 'bad_name', 'a name is asked');
select is(pg_temp.save(5, repeat('x', 81), 1, 1) ->> 'code', 'bad_name', 'of at most 80 characters');
select is(pg_temp.save(5, 'a' || chr(9) || 'b', 1, 1) ->> 'code', 'bad_name', 'with no control character');
select is(pg_temp.save(5, 'X', 4, 1) ->> 'code', 'view_gone', 'a view the caller cannot read is gone');
select is(pg_temp.save(5, 'X', null, 1) ->> 'code', 'view_gone', 'a new campaign needs a view');
select ok((pg_temp.save(5, 'Renamed', null, 1, (select id from d), pg_temp.seen((select id from d))) ->> 'saved')::boolean, 'an existing draft keeps its copy when no view is picked');
select is(pg_temp.get(5, (select id from d)) #>> '{campaign,filters}', '{"city": "Few"}', 'and it is unchanged');
select is(pg_temp.save(5, 'X', null, 1, (select id from d), '2020-01-01T00:00:00+00:00') ->> 'code', 'changed', 'a draft changed since it was read is not overwritten');
select is(
  (select string_agg(pg_temp.save(5, 'X', 1, n) ->> 'code', ',' order by n) from generate_series(3, 7) n),
  'template_unregistered,template_unavailable,template_unavailable,not_marketing,has_blanks',
  'an SMS without a DLT id, one not approved, one switched off, a utility text and a text with a blank are refused when saved');
-- The draft holds a usable template at save; each unusable one is then put under it, as a later change would.
create function pg_temp.with_template(p_template int) returns text language plpgsql as $fn$
begin
  update app.campaigns set template_id = pg_temp.uid('b', p_template) where id = (select id from d);
  return pg_temp.send(5, (select id from d)) ->> 'code';
end
$fn$;
select is(
  (select string_agg(pg_temp.with_template(n), ',' order by n) from generate_series(3, 7) n),
  'template_unregistered,template_unavailable,template_unavailable,not_marketing,has_blanks', 'and each is refused again at send');
select is(pg_temp.get(5, (select id from d)) #>> '{template,code}', 'has_blanks', 'the page says why the text cannot be used');
select is(pg_temp.get(5, (select id from d)) -> 'draft', 'null'::jsonb, 'and counts no audience');
update app.campaigns set template_id = pg_temp.uid('b', 1) where id = (select id from d);

-- ---- testing ------------------------------------------------------------------------------------------------------------
select is(pg_temp.try(5, (select id from d), 'NA-27-XX9999') ->> 'code', 'no_profile', 'an unknown reference');
update app.leads set dob_declared = ((now() at time zone 'Asia/Kolkata')::date - interval '12 years')::date where id = pg_temp.lid(2);
select is(pg_temp.try(5, (select id from d), ' na-27-cs0002 ') ->> 'code', 'minor_marketing', 'a test goes through the same check; the reference is trimmed and upper-cased');
update app.leads set dob_declared = '2000-01-01' where id = pg_temp.lid(2);
select ok((pg_temp.try(5, (select id from d), 'NA-27-CS0001') ->> 'tested')::boolean, 'a test to one profile is queued');
select is(pg_temp.try(5, (select id from d), 'NA-27-CS0001') ->> 'code', 'test_waiting', 'one at a time');
select is((select campaign_test::text || ' ' || status || ' ' || queued_by::text from app.message_sends where campaign_id = (select id from d)),
  'true queued ' || pg_temp.uid('4', 5)::text, 'the row is marked a test');
select is(pg_temp.get(5, (select id from d)) #>> '{tests,waiting}', '1', 'the page counts it');
select is(pg_temp.get(5, (select id from d)) #>> '{draft,audience}', '3', 'and the test does not change the audience');

-- ---- sending ------------------------------------------------------------------------------------------------------------
select is(pg_temp.send(5, (select id from d), now() - interval '10 minutes') ->> 'code', 'bad_time', 'not in the past');
select is(pg_temp.send(5, (select id from d), now() + interval '91 days') ->> 'code', 'bad_time', 'nor more than 90 days ahead');
create temp table nobody as select pg_temp.draft(3) as id;
select is(pg_temp.send(5, (select id from nobody)) ->> 'code', 'nobody', 'an audience of 0 is not sent');
create or replace function app.campaign_queue_limit() returns integer language sql immutable set search_path = '' as $$ select 2 $$;
select is(pg_temp.send(5, (select id from d)) ->> 'code', 'too_many', 'more than may wait at once');
select is(pg_temp.get(5, (select id from d)) #>> '{draft,audience}', '3', 'the page still counts them');
-- More than twice the limit is not judged at all.
create or replace function app.campaign_queue_limit() returns integer language sql immutable set search_path = '' as $$ select 1 $$;
select is(pg_temp.get(5, (select id from d)) -> 'draft', '{"in_view": 3, "audience": null, "left_out": []}'::jsonb, 'far too many: the page gives no number for the audience');
select is(pg_temp.send(5, (select id from d)) ->> 'code', 'too_many', 'and nothing is sent');
create or replace function app.campaign_queue_limit() returns integer language sql immutable set search_path = '' as $$ select 10000 $$;
select is(pg_temp.send(5, (select id from d)) ->> 'audience', '3', 'sent: the audience is queued');
select is(pg_temp.send(5, (select id from d)) ->> 'code', 'not_draft', 'a second press queues nothing');
select is(pg_temp.rows((select id from d)), 4::bigint, 'three messages and the test');
select is(
  (select count(*) from app.message_sends s where s.campaign_id = (select id from d) and not s.campaign_test and s.channel = 'whatsapp' and s.template_id = pg_temp.uid('b', 1)
     and s.purpose = 'marketing_whatsapp' and s.dest_bidx = (select phone_bidx from app.leads l where l.id = s.lead_id) and s.queued_by = pg_temp.uid('4', 5) and s.created_by = pg_temp.uid('4', 5)),
  3::bigint, 'queued as the staff send queue writes them');
select is((select concat_ws(' ', state, text, audience, sent_by::text = pg_temp.uid('4', 5)::text) from app.campaigns where id = (select id from d)),
  'sent Visit us. {{ref}} {{withdraw}} 3 t', 'the campaign keeps the text, the audience and who sent it');
select is(pg_temp.save(5, 'X', null, 1, (select id from d), pg_temp.seen((select id from d))) ->> 'code', 'not_draft', 'and is no longer editable');
select is(pg_temp.try(5, (select id from d), 'NA-27-CS0001') ->> 'code', 'not_draft', 'or testable');
select is(pg_temp.save(5, 'X', 1, 1, pg_temp.uid('f', 9), null) ->> 'code', 'not_found', 'an unknown id');
select is(pg_temp.get(5, pg_temp.uid('f', 9)) - 'may_send', '{"granted": true, "code": "not_found"}'::jsonb, 'answers only that it is not there');

-- ---- when it leaves -------------------------------------------------------------------------------------------------------
delete from app.message_sends where campaign_test;
create function pg_temp.claim(p_at timestamptz, p_limit int default 1) returns text language sql as $fn$
  select coalesce(string_agg(case when exists (select 1 from app.message_sends s where s.id = (x ->> 'id')::uuid and s.campaign_id is not null) then 'campaign' else 'other' end, ','), 'none')
  from jsonb_array_elements(app.claim_sends_impl(p_limit, p_at)) x
$fn$;
create temp table many as select pg_temp.draft(2) as id;
select is(pg_temp.send(5, (select id from many)) ->> 'audience', '32', 'thirty-two more wait');
-- An ordinary staff message, queued after all of them.
select is(pg_temp.val(pg_temp.uid('4', 1), format('select api.queue_message(%L, %L, %L, 0)::text', pg_temp.lid(1), pg_temp.uid('b', 6), null))::jsonb ->> 'queued', 'true', 'then a counsellor''s message is queued');
update app.message_sends set scheduled_at = now() + interval '1 second' where campaign_id is null;
select is(pg_temp.claim(pg_temp.ist(1, '12:00')), 'other', 'it leaves before the campaign queued ahead of it');
insert into app.message_sends (id, tenant_id, lead_id, channel, template_id, purpose, dest_bidx, scheduled_at, campaign_id, campaign_test)
values (pg_temp.uid('f', 3), pg_temp.uid('1', 1), pg_temp.lid(1), 'whatsapp', pg_temp.uid('b', 1), 'marketing_whatsapp', 'p-1', now() + interval '1 second', (select id from many), true);
select is(app.claim_sends_impl(1, pg_temp.ist(1, '12:00')) #>> '{0,id}', pg_temp.uid('f', 3)::text, 'a test does not wait behind a campaign either');
select is(pg_temp.claim(pg_temp.ist(1, '20:59')), 'campaign', '20:59: campaign messages still leave');
select is(pg_temp.claim(pg_temp.ist(1, '21:00')), 'none', '21:00: nothing of a campaign leaves');
select is(pg_temp.claim(pg_temp.ist(2, '08:59')), 'none', '08:59: still nothing');
select is(pg_temp.claim(pg_temp.ist(2, '09:00')), 'campaign', '09:00: they leave again');
insert into app.message_sends (tenant_id, lead_id, channel, template_id, purpose, dest_bidx, scheduled_at)
values (pg_temp.uid('1', 1), pg_temp.lid(2), 'whatsapp', pg_temp.uid('b', 6), 'counselling_contact', 'p-2', now() + interval '1 second');
select is(pg_temp.claim(pg_temp.ist(1, '22:00'), 5), 'other', 'at night the ordinary message still goes, as before');

-- A later time.
create temp table later as select pg_temp.draft(1) as id;
select is(pg_temp.send(5, (select id from later), now() + interval '10 days') ->> 'audience', '3', 'a campaign can be set for later');
update app.message_sends set status = 'cancelled', cancel_code = 'campaign_stopped' where campaign_id in (select id from many union select id from d) and status = 'queued';
select is(pg_temp.claim(pg_temp.ist(2, '12:00'), 40), 'none', 'before its time nothing is claimed');
select is((select count(*) from app.message_sends where campaign_id = (select id from later) and status = 'queued'), 3::bigint, 'and it waits');

-- Three days after its time it does not go any more.
select is((app.cancel_blocked_sends_impl(now() + interval '13 days 1 minute') ->> 'cancelled')::int, 3, 'three days after its time the rest is cancelled');
select is((select distinct cancel_code from app.message_sends where campaign_id = (select id from later)), 'too_late', 'as too late');
select is(app.queued_send_block_reason((select m from app.message_sends m where m.campaign_id = (select id from d) limit 1), now() + interval '2 days 23 hours'), null,
  'within three days it may still go');

-- ---- what it changes on the profile ---------------------------------------------------------------------------------------
update app.leads set last_activity_at = null, updated_at = '2026-01-01' where id in (pg_temp.lid(1), pg_temp.lid(2));
create function pg_temp.mark(p_send uuid, p_ref text) returns text language sql as $fn$
  select app.mark_sent_impl(p_send, 'fake', p_ref, decode('00', 'hex'), now()) ->> 'status'
$fn$;
insert into app.message_sends (id, tenant_id, lead_id, channel, template_id, purpose, dest_bidx, status, queued_by, claimed_at)
values (pg_temp.uid('f', 1), pg_temp.uid('1', 1), pg_temp.lid(2), 'whatsapp', pg_temp.uid('b', 6), 'counselling_contact', 'p-2', 'sending', pg_temp.uid('4', 1), now());
insert into app.message_sends (id, tenant_id, lead_id, channel, template_id, purpose, dest_bidx, status, queued_by, claimed_at, campaign_id)
values (pg_temp.uid('f', 2), pg_temp.uid('1', 1), pg_temp.lid(1), 'whatsapp', pg_temp.uid('b', 1), 'marketing_whatsapp', 'p-1', 'sending', pg_temp.uid('4', 5), now(), (select id from nobody));
select is(pg_temp.mark(pg_temp.uid('f', 2), 'ref-c'), 'sent', 'a campaign message is marked sent');
select is((select concat_ws(' ', i.actor_kind, coalesce(i.actor_id::text, 'nobody'), app.counts_as_contact(i.kind, i.direction, i.delivery_status, i.actor_kind)::text,
    app.counts_as_response(i.kind, i.direction, i.delivery_status, i.actor_kind)::text)
  from app.interactions i join app.message_sends s on s.interaction_id = i.id where s.id = pg_temp.uid('f', 2)),
  'system nobody false false', 'its line is the system''s: not a contact, not a first response');
select is((select concat_ws(' ', coalesce(last_activity_at::text, 'untouched'), (updated_at > '2026-02-01')::text) from app.leads where id = pg_temp.lid(1)),
  'untouched true', 'the profile stays untouched and is marked changed');
select is(pg_temp.mark(pg_temp.uid('f', 1), 'ref-o'), 'sent', 'an ordinary message');
select is((select concat_ws(' ', i.actor_kind, i.actor_id::text = pg_temp.uid('4', 1)::text) from app.interactions i join app.message_sends s on s.interaction_id = i.id where s.id = pg_temp.uid('f', 1)),
  'staff t', 'is still the person''s');
select ok((select last_activity_at is not null from app.leads where id = pg_temp.lid(2)), 'and touches the profile as before');

-- ---- stop, and a text changed under a sent campaign -----------------------------------------------------------------------
delete from app.message_sends;
create temp table s1 as select pg_temp.draft(1) as id;
select is(pg_temp.stop(5, (select id from s1)) ->> 'code', 'bad_state', 'a draft is not stopped');
select is(pg_temp.send(5, (select id from s1)) ->> 'audience', '3', 'sent');
update app.message_sends set status = 'sending', claimed_at = now() where campaign_id = (select id from s1) and lead_id = pg_temp.lid(1);
select is(pg_temp.stop(5, (select id from s1)) ->> 'n', '2', 'stop cancels what waits');
select is((select string_agg(status || coalesce(':' || cancel_code, ''), ',' order by status) from app.message_sends where campaign_id = (select id from s1)),
  'cancelled:campaign_stopped,cancelled:campaign_stopped,sending', 'and leaves what a worker holds');
update app.message_sends set status = 'queued' where campaign_id = (select id from s1) and lead_id = pg_temp.lid(1);
select is((app.cancel_blocked_sends_impl(now()) ->> 'cancelled')::int, 1, 'if that one comes back to the queue it is cancelled too');
select is(pg_temp.stop(5, (select id from s1)) ->> 'code', 'bad_state', 'a stopped campaign is not stopped twice');

-- Approved, then reopened after queueing, and then reopened, edited and approved again inside one cycle.
create temp table s2 as select pg_temp.draft(1) as id;
select is(pg_temp.send(5, (select id from s2)) ->> 'audience', '3', 'sent');
select is(pg_temp.val(pg_temp.uid('4', 2), format('select api.move_template(%L, ''reopen'', %L, null)::text', pg_temp.uid('b', 1), (select updated_at from app.templates where id = pg_temp.uid('b', 1))))::jsonb ->> 'moved', 'true', 'the text is reopened');
select is((select distinct app.queued_send_block_reason(m, now()) from app.message_sends m where campaign_id = (select id from s2)), 'template_unavailable', 'a reopened text does not go');
update app.templates set body = 'Come and see us. {{ref}} {{withdraw}}' where id = pg_temp.uid('b', 1);
select is(pg_temp.val(pg_temp.uid('4', 2), format('select api.move_template(%L, ''approve'', %L, null)::text', pg_temp.uid('b', 1), (select updated_at from app.templates where id = pg_temp.uid('b', 1))))::jsonb ->> 'moved', 'true', 'edited and approved again');
select is((app.cancel_blocked_sends_impl(now()) ->> 'cancelled')::int, 3, 'and what was queued with the old text is cancelled');
select is((select distinct cancel_code from app.message_sends where campaign_id = (select id from s2)), 'template_changed', 'as a changed text');

-- ---- the figures ----------------------------------------------------------------------------------------------------------
delete from app.message_sends;
update app.templates set body = 'Visit us. {{ref}} {{withdraw}}' where id = pg_temp.uid('b', 1);
create temp table fig as select pg_temp.draft(2) as id;
select ok((pg_temp.send(5, (select id from fig)) ->> 'sent')::boolean, 'a campaign for the figures');
-- Eight rows by hand, on 10 June 2026, for leads 4 to 11. The rest of the audience is taken out.
delete from app.message_sends where lead_id not in (select pg_temp.lid(n) from generate_series(4, 11) n);
create function pg_temp.set_row(p_n int, p_end text) returns void language plpgsql as $fn$
declare
  v_status text := case when split_part(p_end, ':', 1) in ('failed', 'cancelled', 'queued') then split_part(p_end, ':', 1) else 'sent' end;
  v_code text := nullif(split_part(p_end, ':', 2), '');
  v_line uuid;
  v_at timestamptz := '2026-06-10 12:00+05:30';
begin
  if v_status = 'sent' then
    insert into app.interactions (tenant_id, lead_id, kind, direction, delivery_status, failure_code, actor_kind, occurred_at)
    values (pg_temp.uid('1', 1), pg_temp.lid(p_n), 'whatsapp', 'outbound', case when p_end like 'bounced:%' then 'failed' else split_part(p_end, ':', 1) end,
      case when p_end like 'bounced:%' then v_code end, 'system', v_at) returning id into v_line;
    v_code := null;
  end if;
  update app.message_sends set status = v_status, cancel_code = v_code, sent_at = case when v_status = 'sent' then v_at end,
    claimed_at = case when v_status in ('sent', 'failed') then v_at end, interaction_id = v_line where lead_id = pg_temp.lid(p_n);
end
$fn$;
select pg_temp.set_row(4, 'delivered');
select pg_temp.set_row(5, 'read');
select pg_temp.set_row(6, 'sent');
select pg_temp.set_row(7, 'bounced:meta_131026');
select pg_temp.set_row(8, 'failed:lease_expired');
select pg_temp.set_row(9, 'failed:dnd');
select pg_temp.set_row(10, 'cancelled:withdrawn');
select pg_temp.set_row(11, 'queued');
-- Replies: lead 4 answers a day later, lead 6 four days later (too late).
create function pg_temp.reply(p_n int, p_at timestamptz) returns void language sql as $fn$
  insert into app.conversations (id, tenant_id, channel, phone_bidx, phone_masked, phone_enc, first_inbound_at, last_inbound_at)
  values (pg_temp.uid('c', p_n), pg_temp.uid('1', 1), 'whatsapp', 'p-' || p_n, '98xxxxxx99', decode('00', 'hex'), p_at, p_at);
  insert into app.interactions (tenant_id, lead_id, conversation_id, kind, direction, actor_kind, occurred_at)
  values (pg_temp.uid('1', 1), pg_temp.lid(p_n), pg_temp.uid('c', p_n), 'whatsapp', 'inbound', 'system', p_at);
$fn$;
select pg_temp.reply(4, '2026-06-11 12:00+05:30');
select pg_temp.reply(6, '2026-06-14 12:00+05:30');
create temp table fg as select pg_temp.get(5, (select id from fig)) -> 'figures' as f;
select is((select concat_ws(' ', f ->> 'waiting', f ->> 'sent', f ->> 'delivered', f ->> 'failed', f ->> 'replied') from fg), '1 5 2 2 1',
  'one waits; five were handed to a provider, two delivered, two failed; one replied within 72 hours');
select is((select f -> 'not_sent' from fg), '[{"n": 1, "code": "dnd"}, {"n": 1, "code": "withdrawn"}]'::jsonb, 'why the others did not go, our own refusals among them');
select is((select f -> 'failed_codes' from fg), '[{"n": 1, "code": "lease_expired"}, {"n": 1, "code": "meta_131026"}]'::jsonb, 'why the failed failed');
select is((select jsonb_build_array(f -> 'leads_created', f -> 'applications') from fg), '[null, null]'::jsonb, 'what is not measured is null, never 0');
select is(
  (select concat_ws(' ', x ->> 'sent', x ->> 'delivered', x ->> 'failed', x ->> 'replied')
   from (select (pg_temp.val(pg_temp.uid('4', 5), 'select api.communications(''2026-06-10'', ''2026-06-10'')::text'))::jsonb as c) q, jsonb_array_elements(q.c -> 'channels') ch, lateral (select ch -> 'current' as x) y
   where ch ->> 'channel' = 'whatsapp'), '5 2 2 1', 'the Communications page says the same of these rows');
select is((select concat_ws(' ', x ->> 'sent', x ->> 'delivered', x ->> 'waiting', x ->> 'audience') from jsonb_array_elements(pg_temp.call(5, 'api.list_campaigns()') -> 'campaigns') x where x ->> 'id' = (select id from fig)::text),
  '5 2 1 32', 'the list shows them, with the audience kept from the sending');
update app.leads set restricted_at = now(), erasure_state = 'restricted' where id = pg_temp.lid(4);
update app.leads set frozen_at = now() where id = pg_temp.lid(5);
update app.leads set deleted_at = now() where id = pg_temp.lid(6);
update app.leads set duplicate_of = pg_temp.lid(4), merged_at = now() where id = pg_temp.lid(7);
select is((select concat_ws(' ', f ->> 'sent', f ->> 'delivered', f ->> 'failed', f ->> 'replied') from (select pg_temp.get(5, (select id from fig)) -> 'figures' as f) q),
  '1 0 1 0', 'restricted, frozen, deleted and merged-into-restricted profiles are left out of the figures');
-- The codes our own sender refuses with are kept in one place, and the Communications page holds the same list.
select is(
  (select array_agg(m[1] order by m[1]) from regexp_matches(substring(pg_get_functiondef('app.communications_impl(date, date)'::regprocedure) from 'cancel_code in \(([^)]*)\)'), '''([a-z0-9_]+)''', 'g') m),
  (select array_agg(c order by c) from unnest(app.campaign_own_refusals()) c), 'the same list as api.communications');

-- ---- the list: who sent, and the newest by the day that counts -------------------------------------------------------------
-- Made by the executive before the draft below, and sent by the manager after it.
create temp table sent_last as select (pg_temp.save(6, 'Made early, sent last', 4, 1) ->> 'id')::uuid as id;
select is(pg_temp.send(5, (select id from sent_last)) ->> 'sent', 'true', 'sent');
create temp table made_between as select pg_temp.draft(1) as id;
-- now() is one instant for the whole test: the three times are set apart from it.
update app.campaigns set created_at = now() - interval '2 hours' where id = (select id from sent_last);
update app.campaigns set created_at = now() - interval '1 hour' where id = (select id from made_between);
create temp table listed as select x.v, x.n from jsonb_array_elements(pg_temp.call(5, 'api.list_campaigns()') -> 'campaigns') with ordinality x(v, n);
select is((select concat_ws(', ', l.v ->> 'created_by_name', l.v ->> 'sent_by_name') from listed l where l.v ->> 'id' = (select id from sent_last)::text),
  'Staff 6, Staff 5', 'the list says who drafted and who sent');
select is((select string_agg(l.v ->> 'id', ',' order by l.n) from listed l where l.v ->> 'id' in ((select id from sent_last)::text, (select id from made_between)::text)),
  (select id from sent_last)::text || ',' || (select id from made_between)::text, 'a draft made before a campaign was sent comes after it');

-- ---- who waits for whom -----------------------------------------------------------------------------------------------------
-- One session cannot show two sessions waiting on each other, so the order of the locks is read from the functions, as
-- assignment_run_gives_way.test.sql does. Both faults were shown with parallel connections before they were mended.
select is((select position('for key share' in p.prosrc) between 1 and position('insert into app.message_sends' in p.prosrc) from pg_proc p where p.oid = 'app.campaign_send_impl(uuid, uuid[], jsonb, timestamptz)'::regprocedure),
  true, 'a send takes every profile of its audience before its first audited write, so it never waits for a save that waits for it');
select is((select p.proconfig @> array['lock_timeout=200ms'] from pg_proc p where p.oid = 'app.campaign_send_impl(uuid, uuid[], jsonb, timestamptz)'::regprocedure),
  true, 'and where a save of many profiles still crosses it, the send is the one that gives way');
select is((select position('for update skip locked' in p.prosrc) > position('update app.message_sends' in p.prosrc) from pg_proc p where p.oid = 'app.campaign_stop_impl(uuid)'::regprocedure),
  true, 'Stop passes over what a worker holds, and never waits for it');

-- ---- nothing names a person -------------------------------------------------------------------------------------------------
select is(
  (select count(*) from answers a cross join (select first_name, phone_bidx, phone_masked, enquiry_ref, id::text as id from app.leads) l
   where position(l.first_name in a.body) > 0 or position(l.enquiry_ref in a.body) > 0 or position(l.phone_masked in a.body) > 0 or position(l.id in a.body) > 0 or a.body ~ ('"' || l.phone_bidx || '"')),
  0::bigint, 'no answer of a campaign function holds a name, a number, a reference or a profile id');

-- ---- the tables are closed --------------------------------------------------------------------------------------------------
select is(pg_temp.val(pg_temp.uid('4', 6), 'update app.campaigns set state = ''sent''', 'aal2'), 'error:42501', 'an executive cannot move a campaign to sent');

select * from finish();
rollback;
