-- R2-M3 T1: a draft left alone for 48 hours gets one counsellor task and one service reminder, once, ever. api.svc_abandonment_run
-- takes a fake clock. Nothing goes to a person who opted out or whose profile is restricted, and the reminder is checked again
-- as it leaves.
--   A. the reminder: at 48 hours, not before; task, timeline, send; a second leaving adds nothing
--   B. quiet hours (21:00 to 09:00 IST)
--   C. who gets neither, who is not counted, which template
--   D. the send is checked again as it leaves
--   E. a sent application, an unowned lead, the template rules, the limits of the service role
--   F. R2-M6: a sent application whose fee is unpaid
begin;
select plan(116);

create function pg_temp.val(p_stmt text, p_role text default 'service_role', p_sub uuid default null) returns text
language plpgsql as $fn$
declare v text; v_state text;
begin
  perform set_config('request.jwt.claims', jsonb_strip_nulls(jsonb_build_object('role', p_role, 'sub', p_sub, 'aal', 'aal2'))::text, true);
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

create function pg_temp.lead(n integer) returns uuid language sql immutable as $$ select ('77777777-7777-4777-8777-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.app(n integer) returns uuid language sql immutable as $$ select ('abababab-abab-4bab-8bab-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.tpl(n integer) returns uuid language sql immutable as $$ select ('bbbbbbbb-bbbb-4bbb-8bbb-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.at_(p text) returns timestamptz language sql immutable as $$ select p::timestamptz $$;

insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id, parent_path_signoff_ref) values (true, '11111111-1111-4111-8111-000000000001', 'LAW-1');
insert into auth.users (id, email) values ('44444444-4444-4444-8444-000000000001', 'dir@ab.invalid'), ('44444444-4444-4444-8444-000000000002', 'cns@ab.invalid'), ('44444444-4444-4444-8444-000000000003', 'cns2@ab.invalid'), ('55555555-5555-4555-8555-000000000001', 'par@ab.invalid');
insert into app.teams (id, tenant_id, name) values ('22222222-2222-4222-8222-000000000001', '11111111-1111-4111-8111-000000000001', 'Team A');
insert into app.staff_users (id, tenant_id, name)
select ('44444444-4444-4444-8444-00000000000' || n)::uuid, '11111111-1111-4111-8111-000000000001', 'S' || n from generate_series(1, 3) n;
insert into app.memberships (tenant_id, staff_user_id, role_id, team_id)
select '11111111-1111-4111-8111-000000000001', v.s::uuid, (select id from app.roles where code = v.r), v.t::uuid
from (values ('44444444-4444-4444-8444-000000000001', 'DIR', null), ('44444444-4444-4444-8444-000000000002', 'CNS', '22222222-2222-4222-8222-000000000001'), ('44444444-4444-4444-8444-000000000003', 'CNS', '22222222-2222-4222-8222-000000000001')) v(s, r, t);
insert into app.account_holders (id, tenant_id, kind) values ('55555555-5555-4555-8555-000000000001', '11111111-1111-4111-8111-000000000001', 'parent');
insert into app.stages (tenant_id, code, name_en, name_hi, position, kind) values
  ('11111111-1111-4111-8111-000000000001', 'new', 'New', 'नया', 1, 'open'), ('11111111-1111-4111-8111-000000000001', 'lost', 'Lost', 'खोया', 2, 'closed');
insert into app.programmes (id, tenant_id, name, level) values ('33333333-3333-4333-8333-000000000001', '11111111-1111-4111-8111-000000000001', 'BSc', 'UG');
insert into app.intakes (id, tenant_id, academic_year, opens_on, closes_on) values
  ('eeeeeeee-eeee-4eee-8eee-000000000001', '11111111-1111-4111-8111-000000000001', '2027-28', '2027-01-01', '2027-12-31'),
  ('eeeeeeee-eeee-4eee-8eee-000000000002', '11111111-1111-4111-8111-000000000001', '2026-27', '2026-01-01', '2027-03-09');
insert into app.consent_notices (id, tenant_id, version, language, body) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000001', '11111111-1111-4111-8111-000000000001', 1, 'en',
   '{"title":"t","intro":"i","withdrawal":"w","fields":[{"key":"name","label":"Name"}],"purposes":[{"purpose":"counselling_contact","label":"l","detail":"d","required":true},{"purpose":"application_processing","label":"l","detail":"d","required":false}]}'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000002', '11111111-1111-4111-8111-000000000001', 1, 'hi',
   '{"title":"t","intro":"i","withdrawal":"w","fields":[{"key":"name","label":"Name"}],"purposes":[{"purpose":"counselling_contact","label":"l","detail":"d","required":true},{"purpose":"application_processing","label":"l","detail":"d","required":false}]}');

create function pg_temp.consent(n integer, p_purpose text, p_given boolean default true, p_lang text default 'en') returns void language sql as $fn$
  insert into app.consents (tenant_id, lead_id, purpose, given_at, withdrawn_at, notice_id, channel)
  values ('11111111-1111-4111-8111-000000000001', pg_temp.lead(n), p_purpose, case when p_given then now() end, case when not p_given then now() end,
    ('aaaaaaaa-aaaa-4aaa-8aaa-00000000000' || case when p_lang = 'hi' then 2 else 1 end)::uuid, 'staff')
$fn$;

-- One adult lead with a draft last touched at p_touched, with the consents the reminder rests on.
create function pg_temp.draft(n integer, p_touched timestamptz, p_lang text default 'en', p_owner uuid default '44444444-4444-4444-8444-000000000002', p_intake integer default 1, p_app_consent boolean default true) returns void language plpgsql as $fn$
begin
  insert into app.leads (id, tenant_id, enquiry_ref, first_name, phone_bidx, phone_masked, email_bidx, email_masked, owner_id, team_id, stage, dob_declared)
  values (pg_temp.lead(n), '11111111-1111-4111-8111-000000000001', 'NA-27-AB' || lpad(n::text, 4, '0'), 'L' || n, 'p-' || n, '98xxxxxx01', 'e-' || n, 'a***@g***.com', p_owner, '22222222-2222-4222-8222-000000000001', 'new', '2000-01-01');
  insert into app.lead_contact (lead_id, tenant_id, phone_enc, email_enc) values (pg_temp.lead(n), '11111111-1111-4111-8111-000000000001', decode('aa01', 'hex'), decode('ee01', 'hex'));
  perform pg_temp.consent(n, 'counselling_contact', true, p_lang);
  if p_app_consent then
    perform pg_temp.consent(n, 'application_processing', true, p_lang);
  end if;
  insert into app.applications (id, tenant_id, lead_id, intake_id, programme_ids, status, created_at, updated_at)
  values (pg_temp.app(n), '11111111-1111-4111-8111-000000000001', pg_temp.lead(n), ('eeeeeeee-eeee-4eee-8eee-00000000000' || p_intake)::uuid,
    array['33333333-3333-4333-8333-000000000001']::uuid[], 'draft', p_touched, p_touched);
end
$fn$;

create function pg_temp.template(n integer, p_channel text, p_lang text, p_registered boolean default true) returns void language sql as $fn$
  insert into app.templates (id, tenant_id, code, name, channel, language, category, subject, body, variable_count, consent_purpose, system_use, dlt_template_id, dlt_header, dlt_category, wa_template_name, wa_approval_status)
  values (pg_temp.tpl(n), '11111111-1111-4111-8111-000000000001', 'draft_' || n, 'Draft ' || n, p_channel, p_lang, 'utility', case when p_channel = 'email' then 'Your application' end,
    'Your application is waiting: {{resume}}', 0, 'application_processing', 'draft_reminder',
    case when p_channel = 'sms' and p_registered then '1107170000000000001' end, case when p_channel = 'sms' and p_registered then 'NEWAGE' end, case when p_channel = 'sms' and p_registered then 'service_implicit' end,
    case when p_channel = 'whatsapp' then 'draft_' || n end, case when p_channel = 'whatsapp' then case when p_registered then 'approved' else 'submitted' end end)
$fn$;

create function pg_temp.run(p_now timestamptz, p_limit integer default 50) returns jsonb language sql as $fn$
  select pg_temp.val(format('select api.svc_abandonment_run(%L, %s)::text', p_now, p_limit))::jsonb
$fn$;
create function pg_temp.d(n integer) returns app.abandoned_drafts language sql as $fn$ select * from app.abandoned_drafts where application_id = pg_temp.app(n) $fn$;
create function pg_temp.sends(n integer) returns bigint language sql as $fn$ select count(*) from app.message_sends where lead_id = pg_temp.lead(n) $fn$;
create function pg_temp.tasks(n integer) returns bigint language sql as $fn$ select count(*) from app.tasks where lead_id = pg_temp.lead(n) and kind = 'application_draft' $fn$;
create function pg_temp.st(n integer) returns text language sql as $fn$ select status || coalesce(':' || cancel_code, '') from app.message_sends where id = (pg_temp.d(n)).send_id $fn$;
create function pg_temp.cancel(p_now timestamptz) returns integer language sql as $fn$ select (pg_temp.val(format('select api.svc_cancel_blocked_sends(%L)::text', p_now))::jsonb ->> 'cancelled')::integer $fn$;

-- ---- A. one reminder at 48 hours, and only one -------------------------------------------------------------------------------

select pg_temp.template(1, 'whatsapp', 'en');
select pg_temp.draft(1, '2027-03-10 06:00+00');
select is(pg_temp.run('2027-03-12 05:00+00'), '{"abandoned": 0, "tasks": 0, "reminders": 0}'::jsonb, '47 hours after the last change nothing happens');
select is(pg_temp.run('2027-03-12 06:00+00'), '{"abandoned": 1, "tasks": 1, "reminders": 1}'::jsonb, 'at 48 hours the draft gets a task and a reminder');
select is((pg_temp.d(1)).abandoned_at, pg_temp.at_('2027-03-12 06:00+00'), 'the row says when it was left');
select is((pg_temp.d(1)).skip_code, null, 'with no skip code');
select is((select kind || '|' || status || '|' || assignee_id::text || '|' || (note_enc is null)::text from app.tasks where id = (pg_temp.d(1)).task_id), 'application_draft|open|44444444-4444-4444-8444-000000000002|true', 'the task is the owner''s, open, with no note');
select is((select due_at from app.tasks where id = (pg_temp.d(1)).task_id), pg_temp.at_('2027-03-13 06:00+00'), 'due a day after the reminder');
select is((select lead_id::text || '|' || kind || '|' || actor_kind || '|' || (actor_id is null)::text || '|' || (detail ->> 'state') || '|' || (detail ->> 'reason') || '|' || (detail ->> 'task_id' = (pg_temp.d(1)).task_id::text)::text
           from app.interactions where detail ->> 'reason' = 'draft_left'), pg_temp.lead(1)::text || '|follow_up|system|true|scheduled|draft_left|true', 'and one system line on the timeline');
select is((select purpose || '|' || status || '|' || channel || '|' || template_id::text || '|' || var_count || '|' || (queued_by is null)::text from app.message_sends where id = (pg_temp.d(1)).send_id),
  'application_processing|queued|whatsapp|' || pg_temp.tpl(1)::text || '|0|true', 'one queued reminder, resting on the application consent');
select is((select scheduled_at from app.message_sends where id = (pg_temp.d(1)).send_id), pg_temp.at_('2027-03-12 06:00+00'), 'to go at once, on the clock it was given');
select is(pg_temp.run('2027-03-12 18:00+00'), '{"abandoned": 0, "tasks": 0, "reminders": 0}'::jsonb, 'a second run adds nothing');
-- The person comes back, saves, and leaves again: a week later there is still only the one.
update app.applications set updated_at = '2027-03-13 06:00+00' where id = pg_temp.app(1);
select is(pg_temp.run('2027-03-20 06:00+00'), '{"abandoned": 0, "tasks": 0, "reminders": 0}'::jsonb, 'a second leaving never reminds again');
select is(pg_temp.tasks(1) || '|' || pg_temp.sends(1), '1|1', 'one task, one reminder, ever');
select is((select count(*) from app.abandoned_drafts), 1::bigint, 'and one row');
select throws_ok(format($$ insert into app.abandoned_drafts (application_id, tenant_id, lead_id, abandoned_at) values (%L, '11111111-1111-4111-8111-000000000001', %L, now()) $$, pg_temp.app(1), pg_temp.lead(1)), '23505', null, 'the primary key is the guarantee');

-- A document of the draft touched later delays it.
select pg_temp.draft(2, '2027-03-10 06:00+00');
insert into app.documents (tenant_id, application_id, doc_type, s3_key, updated_at) values ('11111111-1111-4111-8111-000000000001', pg_temp.app(2), 'photo', 'k', '2027-03-11 06:00+00');
select is(pg_temp.run('2027-03-12 06:00+00') ->> 'abandoned', '0', 'a document added counts as a touch');
select is(pg_temp.run('2027-03-13 06:00+00') ->> 'abandoned', '1', '48 hours after it, the draft is left');
select is((pg_temp.d(2)).abandoned_at, pg_temp.at_('2027-03-13 06:00+00'), 'dated from the document');
select is(pg_temp.run(null) ->> 'abandoned', '0', 'no clock given means now');

-- ---- B. quiet hours -----------------------------------------------------------------------------------------------------------
-- 20:59 IST goes at once; 21:00 and 08:59 wait for 09:00.
select pg_temp.draft(3, '2027-03-12 15:29+00');
select pg_temp.run('2027-03-14 15:29+00');
select is((select scheduled_at from app.message_sends where id = (pg_temp.d(3)).send_id), pg_temp.at_('2027-03-14 15:29+00'), '20:59 IST is not quiet');
select pg_temp.draft(4, '2027-03-12 15:30+00');
select pg_temp.run('2027-03-14 15:30+00');
select is((select scheduled_at from app.message_sends where id = (pg_temp.d(4)).send_id), pg_temp.at_('2027-03-15 03:30+00'), '21:00 IST waits for 09:00 the next morning');
select is((select due_at from app.tasks where id = (pg_temp.d(4)).task_id), pg_temp.at_('2027-03-16 03:30+00'), 'and the task is due a day after the message, not the run');
select pg_temp.draft(5, '2027-03-13 03:29+00');
select pg_temp.run('2027-03-15 03:29+00');
select is((select scheduled_at from app.message_sends where id = (pg_temp.d(5)).send_id), pg_temp.at_('2027-03-15 03:30+00'), '08:59 IST waits for 09:00 the same morning');
select pg_temp.draft(6, '2027-03-13 03:30+00');
select pg_temp.run('2027-03-15 03:30+00');
select is((select scheduled_at from app.message_sends where id = (pg_temp.d(6)).send_id), pg_temp.at_('2027-03-15 03:30+00'), '09:00 IST goes at once');

-- ---- C. neither, not counted, which template ----------------------------------------------------------------------------------
select pg_temp.draft(n, '2027-03-15 06:00+00') from generate_series(10, 13) n;
select pg_temp.draft(14, '2027-03-15 06:00+00', 'en', '44444444-4444-4444-8444-000000000002', 1, false);
select pg_temp.consent(10, 'application_processing', false);
select pg_temp.consent(11, 'counselling_contact', false);
insert into app.handover_cases (tenant_id, lead_id, parent_account_id, opened_on, window_ends_on) values ('11111111-1111-4111-8111-000000000001', pg_temp.lead(12), '55555555-5555-4555-8555-000000000001', '2027-03-01', '2027-03-31');
update app.leads set stage = 'lost' where id = pg_temp.lead(13);
-- 14 has given no application consent at all.
select is(pg_temp.run('2027-03-17 06:00+00'), '{"abandoned": 5, "tasks": 0, "reminders": 0}'::jsonb, 'five drafts are counted and none gets a task or a message');
select is((select string_agg(skip_code, ',' order by application_id) from app.abandoned_drafts where application_id >= pg_temp.app(10) and application_id <= pg_temp.app(14)),
  'no_consent,contact_withdrawn,handover_open,closed,no_consent', 'each says why');
select is((select count(*) from app.tasks where lead_id in (select pg_temp.lead(n) from generate_series(10, 14) n)) + (select count(*) from app.message_sends where lead_id in (select pg_temp.lead(n) from generate_series(10, 14) n)), 0::bigint, 'nothing was made for them');

-- Not counted at all: restricted, frozen, merged, deleted, submitted, deleted draft, intake closed.
select pg_temp.draft(n, '2027-03-17 06:00+00') from generate_series(20, 25) n;
select pg_temp.draft(26, '2027-03-07 06:00+00', 'en', '44444444-4444-4444-8444-000000000002', 2);
select set_config('app.erasure', 'on', true);
update app.leads set erasure_state = 'restricted', restricted_at = now() where id = pg_temp.lead(20);
update app.leads set frozen_at = now(), erasure_state = 'restricted' where id = pg_temp.lead(21);
select set_config('app.erasure', 'off', true);
update app.leads set duplicate_of = pg_temp.lead(1) where id = pg_temp.lead(22);
update app.leads set deleted_at = now() where id = pg_temp.lead(23);
update app.applications set status = 'submitted' where id = pg_temp.app(24);
update app.applications set deleted_at = now() where id = pg_temp.app(25);
select is(pg_temp.run('2027-03-19 06:00+00') ->> 'abandoned', '0', 'restricted, frozen, merged, deleted, sent, removed or closed-intake drafts are not counted');
select is((select count(*) from app.abandoned_drafts where application_id >= pg_temp.app(20) and application_id <= pg_temp.app(26)), 0::bigint, 'and have no row');
update app.intakes set closes_on = '2027-03-09' where id = 'eeeeeeee-eeee-4eee-8eee-000000000002';
select is(pg_temp.run('2027-03-09 12:00+00') ->> 'abandoned', '1', 'the intake is judged on the day of p_now: the last day it was open');

-- Which template: the person's language before the channel, and WhatsApp before SMS before email.
select pg_temp.template(2, 'sms', 'en');
select pg_temp.template(3, 'email', 'en');
select pg_temp.template(4, 'sms', 'hi');
select pg_temp.draft(30, '2027-03-20 06:00+00');
select pg_temp.run('2027-03-22 06:00+00');
select is((select template_id from app.message_sends where id = (pg_temp.d(30)).send_id), pg_temp.tpl(1), 'WhatsApp comes first');
select pg_temp.draft(47, '2027-03-20 06:30+00', 'hi');
select pg_temp.run('2027-03-22 06:30+00');
select is((select channel || '|' || template_id::text from app.message_sends where id = (pg_temp.d(47)).send_id), 'sms|' || pg_temp.tpl(4)::text,
  'a Hindi reader gets the Hindi SMS, not the WhatsApp that is in English only');
update app.templates set active = false where id = pg_temp.tpl(1);
select pg_temp.draft(31, '2027-03-20 07:00+00');
select pg_temp.draft(32, '2027-03-20 07:00+00', 'hi');
select pg_temp.run('2027-03-22 07:00+00');
select is((select template_id from app.message_sends where id = (pg_temp.d(31)).send_id), pg_temp.tpl(2), 'then SMS, in English for an English notice');
select is((select template_id from app.message_sends where id = (pg_temp.d(32)).send_id), pg_temp.tpl(4), 'and in Hindi for a Hindi one');
update app.templates set active = false where id = pg_temp.tpl(4);
select pg_temp.draft(33, '2027-03-20 08:00+00', 'hi');
select pg_temp.run('2027-03-22 08:00+00');
select is((select template_id from app.message_sends where id = (pg_temp.d(33)).send_id), pg_temp.tpl(2), 'English when there is no text in the person''s language');
update app.templates set dlt_template_id = null where id = pg_temp.tpl(2);
select pg_temp.draft(34, '2027-03-20 09:00+00');
select pg_temp.run('2027-03-22 09:00+00');
select is((select template_id from app.message_sends where id = (pg_temp.d(34)).send_id), pg_temp.tpl(3), 'a template the provider would refuse is passed over for the next');
update app.templates set active = false where id in (pg_temp.tpl(3));
select pg_temp.draft(35, '2027-03-20 10:00+00');
select pg_temp.run('2027-03-22 10:00+00');
select is((pg_temp.d(35)).skip_code || '|' || pg_temp.tasks(35) || '|' || pg_temp.sends(35), 'template_unregistered|1|0', 'no template passes: the last reason, a task and no message');
update app.templates set active = false where id = pg_temp.tpl(2);
select pg_temp.draft(36, '2027-03-20 11:00+00');
select pg_temp.run('2027-03-22 11:00+00');
select is((pg_temp.d(36)).skip_code || '|' || pg_temp.tasks(36), 'no_template|1', 'no template at all: the task is still made');
update app.templates set active = true where id = pg_temp.tpl(4);
select pg_temp.draft(48, '2027-03-20 12:00+00');
select pg_temp.run('2027-03-22 12:00+00');
select is((select template_id from app.message_sends where id = (pg_temp.d(48)).send_id), pg_temp.tpl(4), 'the other language works both ways: Hindi for an English reader when nothing else is there');
update app.templates set active = false where id = pg_temp.tpl(4);
update app.templates set active = true where id = pg_temp.tpl(1);
update app.templates set active = true, dlt_template_id = '1107170000000000001' where id = pg_temp.tpl(2);

-- The batch is limited and taken in id order.
select pg_temp.draft(n, '2027-03-23 06:00+00') from generate_series(40, 42) n;
select is(pg_temp.run('2027-03-25 06:00+00', 2) ->> 'abandoned', '2', 'a batch takes what it was asked for');
select is((select count(*) from app.abandoned_drafts where application_id in (pg_temp.app(40), pg_temp.app(41))), 2::bigint, 'the first by id');
select is(pg_temp.run('2027-03-25 06:00+00', 2) ->> 'abandoned', '1', 'and the next one takes the rest');

-- ---- D. checked again as it leaves ---------------------------------------------------------------------------------------------
select pg_temp.run('2027-03-28 06:00+00'); -- settle anything left
update app.message_sends set status = 'cancelled', cancel_code = 'test' where status = 'queued';
select pg_temp.draft(n, '2027-04-01 06:00+00') from generate_series(50, 57) n;
select pg_temp.run('2027-04-03 06:00+00');
select is((select count(*) from app.message_sends where status = 'queued'), 8::bigint, 'eight reminders are queued');
select is(pg_temp.cancel('2027-04-03 06:01+00'), 0, 'nothing is wrong with them yet');
update app.applications set updated_at = '2027-04-03 06:02+00' where id = pg_temp.app(50);
update app.applications set deleted_at = now() where id = pg_temp.app(51);
select set_config('app.erasure', 'on', true);
update app.leads set erasure_state = 'restricted', restricted_at = now() where id = pg_temp.lead(52);
update app.leads set frozen_at = now() where id = pg_temp.lead(53);
select set_config('app.erasure', 'off', true);
select pg_temp.consent(54, 'counselling_contact', false);
insert into app.handover_cases (tenant_id, lead_id, parent_account_id, opened_on, window_ends_on) values ('11111111-1111-4111-8111-000000000001', pg_temp.lead(55), '55555555-5555-4555-8555-000000000001', '2027-04-01', '2027-05-01');
select pg_temp.consent(56, 'application_processing', false);
select is(pg_temp.cancel('2027-04-03 06:03+00'), 7, 'the cancel step stops the seven that no longer may go');
select is(pg_temp.st(50) || ',' || pg_temp.st(51), 'cancelled:draft_moved,cancelled:draft_moved', 'a draft touched or removed');
select is(pg_temp.st(52) || ',' || pg_temp.st(53), 'cancelled:lead_unavailable,cancelled:lead_unavailable', 'a restricted or frozen profile');
select is(pg_temp.st(54) || ',' || pg_temp.st(55) || ',' || pg_temp.st(56), 'cancelled:contact_withdrawn,cancelled:handover_open,cancelled:withdrawn', 'a withdrawal or a handover');
select is(pg_temp.st(57), 'queued', 'and the one with nothing against it stays');
select is(pg_temp.cancel('2027-04-06 06:00+00'), 0, 'three days after its time it may still leave');
select is(pg_temp.cancel('2027-04-06 06:00:01+00'), 1, 'a second later it does not');
select is(pg_temp.st(57), 'cancelled:too_late', 'because it is too late');

-- The claim asks the same, just before it leaves, and names the application for the link.
select pg_temp.draft(n, '2027-04-10 06:00+00') from generate_series(60, 61) n;
select pg_temp.run('2027-04-12 06:00+00');
update app.applications set updated_at = '2027-04-12 06:01+00' where id = pg_temp.app(61);
create temp table claimed as select pg_temp.val('select api.svc_claim_sends(20, ''2027-04-12 06:05+00'')::text')::jsonb as r;
select is((select jsonb_array_length(r) from claimed), 1, 'only the draft that was not touched is claimed');
select is((select r -> 0 ->> 'resume_application_id' from claimed), pg_temp.app(60)::text, 'the claim names the application for the link');
select is(pg_temp.st(61), 'cancelled:draft_moved', 'the other was cancelled as it was about to leave');

-- A reminder waits out the night in the queue, however it got there: queued at 20:55 IST and asked for at 21:00, it stays.
select pg_temp.draft(62, '2027-04-13 15:25+00');
select pg_temp.run('2027-04-15 15:25+00');
-- Another send of this database, not a reminder, behind it in the queue.
insert into app.message_sends select (jsonb_populate_record(null::app.message_sends, to_jsonb(s) || jsonb_build_object('id', 'cccccccc-cccc-4ccc-8ccc-000000000001', 'scheduled_at', '2027-04-15 15:28+00'))).*
from app.message_sends s where s.id = (pg_temp.d(62)).send_id;
select is(pg_temp.val('select api.svc_claim_sends(1, ''2027-04-15 15:30+00'')::text')::jsonb -> 0 ->> 'id', 'cccccccc-cccc-4ccc-8ccc-000000000001', 'at 21:00 the other send goes, though the reminder is ahead of it and the batch is one');
select is(jsonb_array_length(pg_temp.val('select api.svc_claim_sends(20, ''2027-04-15 15:30+00'')::text')::jsonb), 0, 'and the reminder is not handed out');
select is(pg_temp.st(62), 'queued', 'it is still queued, not cancelled');
select is(jsonb_array_length(pg_temp.val('select api.svc_claim_sends(20, ''2027-04-16 03:29+00'')::text')::jsonb), 0, 'nothing at 08:59 IST');
select is(pg_temp.val('select api.svc_claim_sends(20, ''2027-04-16 03:30+00'')::text')::jsonb -> 0 ->> 'resume_application_id', pg_temp.app(62)::text, 'the first claim at 09:00 takes it');

-- What changed overnight counts in the morning: queued at 21:00 IST for 09:00, a lead closed since and an intake whose last day has passed.
update app.intakes set closes_on = '2027-04-17' where id = 'eeeeeeee-eeee-4eee-8eee-000000000002';
select pg_temp.draft(n, '2027-04-15 15:30+00') from generate_series(63, 64) n;
select pg_temp.draft(65, '2027-04-15 15:30+00', 'en', '44444444-4444-4444-8444-000000000002', 2);
select pg_temp.run('2027-04-17 15:30+00');
update app.leads set stage = 'lost' where id = pg_temp.lead(63);
select is(pg_temp.st(63) || ',' || pg_temp.st(64) || ',' || pg_temp.st(65), 'queued,queued,queued', 'three reminders wait for the morning');
select is((select string_agg(r ->> 'resume_application_id', ',') || '|' || pg_temp.st(63) || ',' || pg_temp.st(65) from jsonb_array_elements(pg_temp.val('select api.svc_claim_sends(20, ''2027-04-18 03:30+00'')::text')::jsonb) r),
  pg_temp.app(64)::text || '|cancelled:draft_moved,cancelled:draft_moved', 'at 09:00 only the draft that can still be finished is reminded');

-- ---- E. a sent application, an unowned lead, the template rules, the service role ----------------------------------------------
select pg_temp.draft(n, '2027-04-20 06:00+00') from generate_series(70, 71) n;
select pg_temp.run('2027-04-22 06:00+00');
update app.applications set status = 'submitted' where id = pg_temp.app(70);
select is((select status from app.tasks where id = (pg_temp.d(70)).task_id), 'cancelled', 'sending the application cancels the open task');
select is(pg_temp.st(70), 'cancelled:draft_sent', 'and stops the queued reminder');
select is((select status from app.tasks where id = (pg_temp.d(71)).task_id) || '|' || pg_temp.st(71), 'open|queued', 'another draft''s are untouched');

select pg_temp.draft(72, '2027-04-23 06:00+00', 'en', null);
select pg_temp.run('2027-04-25 06:00+00');
select is((select assignee_id from app.tasks where id = (pg_temp.d(72)).task_id), null, 'nobody owns the lead, nobody has the task');
update app.leads set owner_id = '44444444-4444-4444-8444-000000000002' where id = pg_temp.lead(72);
select is((select assignee_id from app.tasks where id = (pg_temp.d(72)).task_id), '44444444-4444-4444-8444-000000000002'::uuid, 'the first owner gets it');
update app.leads set owner_id = '44444444-4444-4444-8444-000000000003' where id = pg_temp.lead(72);
select is((select assignee_id from app.tasks where id = (pg_temp.d(72)).task_id), '44444444-4444-4444-8444-000000000002'::uuid, 'a later change of owner leaves it');

select is(app.template_var_count('sms', 'Go on: {{resume}} {#var#}'), 1, 'the link slot is not a variable of an SMS');
select is(app.template_var_count('whatsapp', 'Go on {{1}}: {{resume}}'), 1, 'nor of a WhatsApp text');
select throws_ok(format($$ update app.templates set category = 'marketing', consent_purpose = 'marketing_whatsapp' where id = %L $$, pg_temp.tpl(1)), '23514', null, 'the database refuses a marketing reminder');
select throws_ok(format($$ update app.templates set consent_purpose = 'counselling_contact' where id = %L $$, pg_temp.tpl(1)), '23514', null, 'it rests on the application consent');
select throws_ok(format($$ update app.templates set body = 'Come back' where id = %L $$, pg_temp.tpl(1)), '23514', null, 'and carries the link slot');
select throws_ok($$ insert into app.templates (tenant_id, code, name, channel, language, category, body, consent_purpose, wa_template_name, wa_approval_status) values ('11111111-1111-4111-8111-000000000001', 'x', 'x', 'whatsapp', 'en', 'utility', 'See {{resume}}', 'application_processing', 'x', 'approved') $$, '23514', null, 'no other template may carry the slot');
insert into auth.users (id, email) values ('44444444-4444-4444-8444-000000000009', 'adm@ab.invalid');
insert into app.staff_users (id, tenant_id, name) values ('44444444-4444-4444-8444-000000000009', '11111111-1111-4111-8111-000000000001', 'Adm');
insert into app.memberships (tenant_id, staff_user_id, role_id) select '11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000009', id from app.roles where code = 'ADM';
select is(pg_temp.val($$ select api.save_template(null, '{"code":"hi_left","name":"Left","channel":"whatsapp","language":"hi","category":"utility","body":"{{resume}}","system_use":"draft_reminder","wa_template_name":"hi_left","wa_approval_status":"approved"}')::text $$, 'authenticated', '44444444-4444-4444-8444-000000000009')::jsonb ->> 'saved', 'true', 'the administrator enters one without choosing the consent');
select is((select consent_purpose from app.templates where code = 'hi_left'), 'application_processing', 'it takes the application consent');

select is(pg_temp.val('select api.svc_abandonment_run()::text', 'authenticated', '44444444-4444-4444-8444-000000000001'), 'error:42501', 'a signed-in person cannot run the job');
select is(pg_temp.val('select api.svc_abandonment_run()::text', 'anon'), 'error:42501', 'nor can a visitor');
select is(pg_temp.val('select count(*)::text from app.abandoned_drafts'), 'error:42501', 'and the service role cannot read the table');
select is((select p.proconfig @> array['lock_timeout=200ms'] from pg_proc p where p.oid = 'api.svc_abandonment_run(timestamptz, integer)'::regprocedure), true, 'a run that would wait gives way, as assignment does');
select is((select count(*) from app.audit_log where table_name = 'abandoned_drafts' and (coalesce(detail::text, '') || fields::text) ~* 'aa01|NA-27|98xxxxxx'), 0::bigint, 'the audit log holds no contact or reference');

-- ---- F. R2-M6: a sent application whose fee is unpaid (blueprint 7.34) --------------------------------------------------------------
-- One task and one reminder, ever, and only while it can be paid on: online payment on, the fee due, no payment waiting.
update app.message_sends set status = 'cancelled', cancel_code = 'test' where status = 'queued';
select pg_temp.run('2027-05-01 06:00+00');
insert into app.fee_schedules (id, tenant_id, name) values ('f5f5f5f5-0000-4000-8000-000000000001', '11111111-1111-4111-8111-000000000001', 'Fees');
insert into app.fee_items (tenant_id, fee_schedule_id, kind, amount_paise) values ('11111111-1111-4111-8111-000000000001', 'f5f5f5f5-0000-4000-8000-000000000001', 'application_fee', 50000);
insert into app.intakes (id, tenant_id, academic_year, opens_on, closes_on, fee_schedule_id) values
  ('eeeeeeee-eeee-4eee-8eee-000000000003', '11111111-1111-4111-8111-000000000001', '2028-29', '2027-01-01', '2027-12-31', 'f5f5f5f5-0000-4000-8000-000000000001');

-- A draft sent with a fee to pay. Sent at p_at.
create function pg_temp.sent(n integer, p_at timestamptz, p_owner uuid default '44444444-4444-4444-8444-000000000002', p_app_consent boolean default true, p_intake integer default 3) returns void language sql as $fn$
  select pg_temp.draft(n, p_at, 'en', p_owner, p_intake, p_app_consent);
  update app.applications set status = 'submitted', submitted_at = p_at where id = pg_temp.app(n);
$fn$;
create function pg_temp.fee(n integer) returns app.abandoned_drafts language sql as $fn$ select * from app.abandoned_drafts where application_id = pg_temp.app(n) and kind = 'fee' $fn$;
create function pg_temp.fee_state(n integer) returns text language sql as $fn$
  select coalesce((select status from app.tasks where id = (pg_temp.fee(n)).task_id), 'no_task') || '|'
    || coalesce((select status || coalesce(':' || cancel_code, '') from app.message_sends where id = (pg_temp.fee(n)).send_id), 'no_send')
$fn$;
create function pg_temp.fees(n integer) returns text language sql as $fn$
  select (select count(*) from app.tasks where lead_id = pg_temp.lead(n) and kind = 'application_fee') || '|' || (select count(*) from app.message_sends where lead_id = pg_temp.lead(n))
$fn$;
create function pg_temp.pay(n integer, p_channel text, p_status text) returns void language sql as $fn$
  insert into app.payments (tenant_id, application_id, payer, purpose, channel, method, amount_paise, status, reference, recorded_by)
  values ('11111111-1111-4111-8111-000000000001', pg_temp.app(n), 'applicant', 'application_fee', p_channel, case when p_channel = 'office' then 'bank_transfer' else 'upi' end, 50000, p_status,
    case when p_channel = 'office' then 'UTR' || n end, case when p_channel = 'office' then '44444444-4444-4444-8444-000000000001'::uuid end)
$fn$;

select pg_temp.sent(80, '2027-05-02 06:00+00');
select is(pg_temp.run('2027-05-04 06:00+00') ->> 'abandoned', '0', 'while online payment is off nobody is reminded of a fee: there is nothing to pay on');
update app.settings set payments_ready_ref = 'OWNER-1';
select is(pg_temp.run('2027-05-03 05:59+00') ->> 'abandoned', '0', 'nothing before 24 hours unpaid');
select is(pg_temp.run('2027-05-03 06:00+00'), '{"abandoned": 1, "tasks": 1, "reminders": 0}'::jsonb, 'at 24 hours the unpaid fee gets a task');
select is((pg_temp.fee(80)).skip_code, 'no_template', 'and no message while there is no fee reminder template');

select throws_ok($$ insert into app.templates (tenant_id, code, name, channel, language, category, body, consent_purpose, wa_template_name, wa_approval_status, system_use)
  values ('11111111-1111-4111-8111-000000000001', 'fee_x', 'x', 'whatsapp', 'en', 'utility', 'Your fee is waiting', 'application_processing', 'fee_x', 'approved', 'fee_reminder') $$, '23514', null, 'a fee reminder carries the link');
select throws_ok($$ insert into app.templates (tenant_id, code, name, channel, language, category, body, consent_purpose, wa_template_name, wa_approval_status, system_use)
  values ('11111111-1111-4111-8111-000000000001', 'fee_y', 'y', 'whatsapp', 'en', 'utility', 'Your fee is waiting: {{resume}}', 'counselling_contact', 'fee_y', 'approved', 'fee_reminder') $$, '23514', null, 'and rests on the application consent');
insert into app.templates (id, tenant_id, code, name, channel, language, category, body, variable_count, consent_purpose, system_use, wa_template_name, wa_approval_status)
values (pg_temp.tpl(9), '11111111-1111-4111-8111-000000000001', 'fee_wa', 'Fee', 'whatsapp', 'en', 'utility', 'Your application fee is waiting: {{resume}}', 0, 'application_processing', 'fee_reminder', 'fee_wa', 'approved');

select pg_temp.sent(81, '2027-05-05 06:00+00');
select is(pg_temp.run('2027-05-06 06:00+00'), '{"abandoned": 1, "tasks": 1, "reminders": 1}'::jsonb, 'with a template the reminder is queued');
select is((select kind || '|' || status || '|' || assignee_id::text || '|' || (note_enc is null)::text from app.tasks where id = (pg_temp.fee(81)).task_id), 'application_fee|open|44444444-4444-4444-8444-000000000002|true', 'the task is the owner''s, of its own kind');
select is((select due_at from app.tasks where id = (pg_temp.fee(81)).task_id), pg_temp.at_('2027-05-07 06:00+00'), 'due a day after the reminder');
select is((select detail ->> 'reason' from app.interactions where lead_id = pg_temp.lead(81) and kind = 'follow_up'), 'fee_unpaid', 'the timeline says why');
select is((select purpose || '|' || channel || '|' || template_id::text || '|' || var_count from app.message_sends where id = (pg_temp.fee(81)).send_id),
  'application_processing|whatsapp|' || pg_temp.tpl(9)::text || '|0', 'the fee text, on the application consent, with no value in it: no amount and no reason');
select is((pg_temp.fee(81)).abandoned_at, pg_temp.at_('2027-05-06 06:00+00'), 'counted as unpaid at 24 hours');
select is(pg_temp.run('2027-05-09 06:00+00') ->> 'abandoned' || pg_temp.fees(81), '01|1', 'one task and one reminder, ever');
select is(pg_temp.val('select api.svc_claim_sends(20, ''2027-05-09 06:00+00'')::text')::jsonb -> 0 ->> 'resume_application_id', pg_temp.app(81)::text, 'the claim names the application, for the link to the account');

-- Reminded while it was a draft, then sent and not paid: the fee has its own one reminder.
select pg_temp.draft(82, '2027-05-09 06:00+00', 'en', '44444444-4444-4444-8444-000000000002', 3);
select pg_temp.run('2027-05-11 06:00+00');
update app.applications set status = 'submitted', submitted_at = '2027-05-12 06:00+00' where id = pg_temp.app(82);
select is(pg_temp.run('2027-05-13 06:00+00') ->> 'reminders', '1', 'a draft once reminded still hears about its unpaid fee');
select is((select string_agg(kind, ',' order by kind) from app.abandoned_drafts where application_id = pg_temp.app(82)), 'draft,fee', 'one row for each');

-- Not while a payment waits, not when it is paid or free, not without consent or for a profile that is not there.
select pg_temp.sent(n, '2027-05-14 06:00+00') from generate_series(83, 85) n;
select pg_temp.sent(86, '2027-05-14 06:00+00', '44444444-4444-4444-8444-000000000002', false);
select pg_temp.sent(87, '2027-05-14 06:00+00');
select pg_temp.sent(88, '2027-05-14 06:00+00', '44444444-4444-4444-8444-000000000002', true, 1);
select pg_temp.pay(83, 'office', 'created');
select pg_temp.pay(84, 'online', 'authorized');
select pg_temp.pay(85, 'online', 'captured');
select set_config('app.erasure', 'on', true);
update app.leads set erasure_state = 'restricted', restricted_at = now() where id = pg_temp.lead(87);
select set_config('app.erasure', 'off', true);
select is(pg_temp.run('2027-05-16 06:00+00'), '{"abandoned": 1, "tasks": 0, "reminders": 0}'::jsonb, 'nothing while a payment waits, once paid, with no fee or for a restricted profile');
select is((pg_temp.fee(86)).skip_code, 'no_consent', 'and without the application consent it is only counted');
update app.payments set status = 'failed' where application_id = pg_temp.app(83);
select is(pg_temp.run('2027-05-16 07:00+00') ->> 'reminders', '1', 'a refused office payment leaves the fee unpaid, and it is reminded');

-- Quiet hours, and what is checked again as it leaves.
update app.message_sends set status = 'cancelled', cancel_code = 'test' where status = 'queued';
select pg_temp.sent(n, '2027-05-19 15:30+00') from generate_series(90, 93) n;
select pg_temp.run('2027-05-20 15:30+00');
select is((select scheduled_at from app.message_sends where id = (pg_temp.fee(90)).send_id), pg_temp.at_('2027-05-21 03:30+00'), 'a fee reminder at 21:00 IST waits for 09:00');
select is(jsonb_array_length(pg_temp.val('select api.svc_claim_sends(20, ''2027-05-20 16:00+00'')::text')::jsonb), 0, 'and is not handed out in the night');
select is(pg_temp.cancel('2027-05-20 16:00+00'), 0, 'nothing is wrong with them');
select pg_temp.pay(91, 'office', 'created');
update app.applications set status = 'fee_paid' where id = pg_temp.app(92);
update app.applications set status = 'withdrawn' where id = pg_temp.app(93);
select is(pg_temp.fee_state(92), 'cancelled|cancelled:fee_not_due', 'paying the fee closes the task and stops the reminder');
select is(pg_temp.fee_state(93), 'cancelled|cancelled:fee_not_due', 'and so does withdrawing');
select is(pg_temp.cancel('2027-05-21 03:30+00'), 1, 'a payment that now waits stops its reminder');
select is(pg_temp.fee_state(91), 'open|cancelled:fee_not_due', 'the task stays: the fee is not yet taken');
update app.settings set payments_ready_ref = null;
select is(pg_temp.cancel('2027-05-21 03:30+00'), 1, 'and with online payment off again nothing is left to pay on');
select is(pg_temp.fee_state(90), 'open|cancelled:fee_not_due', 'so that reminder is stopped too');
update app.settings set payments_ready_ref = 'OWNER-1';

-- An unowned lead's fee task goes to its first owner.
select pg_temp.sent(94, '2027-05-25 06:00+00', null);
select pg_temp.run('2027-05-26 06:00+00');
update app.leads set owner_id = '44444444-4444-4444-8444-000000000002' where id = pg_temp.lead(94);
select is((select assignee_id from app.tasks where id = (pg_temp.fee(94)).task_id), '44444444-4444-4444-8444-000000000002'::uuid, 'the first owner gets the fee task');

-- Only an approved text leaves (R3-M3). Put back to draft after the reminder was queued, it stops it; a later fee gets the task and no message.
select pg_temp.sent(95, '2027-05-27 06:00+00');
select is(pg_temp.run('2027-05-28 06:00+00') ->> 'reminders', '1', 'queued with an approved text');
select is(pg_temp.val(format($$ select api.move_template(%L, 'reopen', %L, '{}') ->> 'moved' $$, pg_temp.tpl(9), (select updated_at from app.templates where id = pg_temp.tpl(9))), 'authenticated', '44444444-4444-4444-8444-000000000009'), 'true', 'the text goes back to draft');
select is(pg_temp.val('select api.svc_claim_sends(20, ''2027-05-28 06:00+00'')::text')::jsonb::text || ' ' || pg_temp.fee_state(95), '[] open|cancelled:template_unavailable',
  'the waiting reminder is stopped as it would leave, and the task stays');
select pg_temp.sent(96, '2027-05-28 06:00+00');
select is(pg_temp.run('2027-05-29 06:00+00') ->> 'reminders' || ' ' || (pg_temp.fee(96)).skip_code || ' ' || pg_temp.fees(96), '0 no_template 1|0', 'a draft text is no text: the task, and no message');
update app.templates set wa_approval_status = 'submitted', active = true where id = pg_temp.tpl(9);
select pg_temp.sent(97, '2027-05-29 06:00+00');
select is(pg_temp.run('2027-05-30 06:00+00') ->> 'reminders' || ' ' || (pg_temp.fee(97)).skip_code || ' ' || pg_temp.fees(97), '0 template_unregistered 1|0', 'nor does one that waits for its approval go');

-- The Overview counts drafts only.
select is(pg_temp.val($$ select app.draft_recovery('2027-05-01', '2027-05-31') ->> 'abandoned' $$, 'postgres', '44444444-4444-4444-8444-000000000001'), '1',
  'recovered drafts are drafts: the fee rows are not counted');
select is(pg_temp.val($$ select api.save_template(null, '{"code":"fee_hi","name":"Fee","channel":"whatsapp","language":"hi","category":"utility","body":"{{resume}} {{ref}}","system_use":"fee_reminder","consent_purpose":"application_processing","wa_template_name":"fee_hi","wa_approval_status":"approved"}')::jsonb ->> 'saved' $$, 'authenticated', '44444444-4444-4444-8444-000000000009'), 'true', 'an administrator can write the fee reminder');

select * from finish();
rollback;
