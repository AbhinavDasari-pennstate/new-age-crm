-- R1-M10 acceptance (send_guards): no opt-in, no send; a marketing template to a minor's profile is refused. The guard
-- (app.send_block_reason) is the one decision every path reads: the staff queue (api.queue_message), the cancel step of the
-- job cycle, and the check just before a send leaves. Here it is run directly, and through the staff function as each role.
--   A. the guard, case by case (opt-in, per number, withdrawal, minors, registration, contact, the profile itself)
--   B. api.queue_message: who may queue, and what a refusal leaves behind (an audit row, never a send)
begin;
select plan(58);

-- Call a statement that returns one value as an authenticated user or as the anon role.
create function pg_temp.val(p_sub uuid, p_aal text, p_stmt text, p_role text default 'authenticated') returns text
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
    perform set_config('request.jwt.claims', '', true);
    return 'error:' || v_state;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v;
end
$fn$;

-- One college. Staff: 01 director, 02 counsellor of team A (owns the leads), 03 counsellor of team B, 04 tele-caller of team A
-- (queue: stage new, programme 1), 05 leadership viewer, 06 administrator.
insert into auth.users (id, email) values
  ('44444444-4444-4444-8444-000000000001', 'dir@sg.invalid'), ('44444444-4444-4444-8444-000000000002', 'cnsa@sg.invalid'),
  ('44444444-4444-4444-8444-000000000003', 'cnsb@sg.invalid'), ('44444444-4444-4444-8444-000000000004', 'tc@sg.invalid'),
  ('44444444-4444-4444-8444-000000000005', 'ldr@sg.invalid'), ('44444444-4444-4444-8444-000000000006', 'adm@sg.invalid');
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
insert into app.programmes (id, tenant_id, name, level) values ('33333333-3333-4333-8333-000000000001', '11111111-1111-4111-8111-000000000001', 'BSc', 'UG');
insert into app.teams (id, tenant_id, name) values
  ('22222222-2222-4222-8222-000000000001', '11111111-1111-4111-8111-000000000001', 'Team A'),
  ('22222222-2222-4222-8222-000000000002', '11111111-1111-4111-8111-000000000001', 'Team B');
insert into app.staff_users (id, tenant_id, name) values
  ('44444444-4444-4444-8444-000000000001', '11111111-1111-4111-8111-000000000001', 'Dir'), ('44444444-4444-4444-8444-000000000002', '11111111-1111-4111-8111-000000000001', 'Cns A'),
  ('44444444-4444-4444-8444-000000000003', '11111111-1111-4111-8111-000000000001', 'Cns B'), ('44444444-4444-4444-8444-000000000004', '11111111-1111-4111-8111-000000000001', 'Tc'),
  ('44444444-4444-4444-8444-000000000005', '11111111-1111-4111-8111-000000000001', 'Ldr'), ('44444444-4444-4444-8444-000000000006', '11111111-1111-4111-8111-000000000001', 'Adm');
insert into app.memberships (tenant_id, staff_user_id, role_id, team_id, programme_ids, queue_stages)
select '11111111-1111-4111-8111-000000000001', v.sid::uuid, (select id from app.roles where code = v.role), v.team::uuid, v.progs, v.stages
from (values
  ('44444444-4444-4444-8444-000000000001', 'DIR', null, '{}'::uuid[], '{}'::text[]),
  ('44444444-4444-4444-8444-000000000002', 'CNS', '22222222-2222-4222-8222-000000000001', '{}', '{}'),
  ('44444444-4444-4444-8444-000000000003', 'CNS', '22222222-2222-4222-8222-000000000002', '{}', '{}'),
  ('44444444-4444-4444-8444-000000000004', 'TC', '22222222-2222-4222-8222-000000000001', array['33333333-3333-4333-8333-000000000001']::uuid[], array['new']),
  ('44444444-4444-4444-8444-000000000005', 'LDR', null, '{}', '{}'),
  ('44444444-4444-4444-8444-000000000006', 'ADM', null, '{}', '{}')
) as v(sid, role, team, progs, stages);

-- Leads: 1 an adult with a number and an address, 2 a minor, 3 an adult with an address only, 4 an adult whose marketing is
-- blocked, 5 an adult nobody has asked for anything.
insert into app.leads (id, tenant_id, enquiry_ref, first_name, phone_bidx, phone_masked, email_bidx, email_masked, owner_id, team_id, stage, interested_programme_ids, dob_declared, marketing_blocked) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'NA-27-SG0001', 'Asha', 'p-1', '98xxxxxx01', 'e-1', 'a***@g***.com', '44444444-4444-4444-8444-000000000002', '22222222-2222-4222-8222-000000000001', 'new', array['33333333-3333-4333-8333-000000000001']::uuid[], '2000-01-01', false),
  ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000001', 'NA-27-SG0002', 'Bala', 'p-2', '98xxxxxx02', null, null, '44444444-4444-4444-8444-000000000002', '22222222-2222-4222-8222-000000000001', 'new', '{}', '2012-05-05', false),
  ('77777777-7777-4777-8777-000000000003', '11111111-1111-4111-8111-000000000001', 'NA-27-SG0003', 'Chitra', null, null, 'e-3', 'c***@g***.com', '44444444-4444-4444-8444-000000000002', '22222222-2222-4222-8222-000000000001', 'new', '{}', '2000-03-03', false),
  ('77777777-7777-4777-8777-000000000004', '11111111-1111-4111-8111-000000000001', 'NA-27-SG0004', 'Dev', 'p-4', '98xxxxxx04', null, null, '44444444-4444-4444-8444-000000000002', '22222222-2222-4222-8222-000000000001', 'new', '{}', '2000-04-04', true),
  ('77777777-7777-4777-8777-000000000005', '11111111-1111-4111-8111-000000000001', 'NA-27-SG0005', 'Esha', 'p-5', '98xxxxxx05', 'e-5', 'e***@g***.com', '44444444-4444-4444-8444-000000000002', '22222222-2222-4222-8222-000000000001', 'new', '{}', '2000-05-05', false);
insert into app.consent_notices (id, tenant_id, version, language, body) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000001', '11111111-1111-4111-8111-000000000001', 1, 'en',
   '{"title":"t","intro":"i","withdrawal":"w","fields":[{"key":"name","label":"Name"}],"purposes":[{"purpose":"counselling_contact","label":"l","detail":"d","required":true},{"purpose":"application_processing","label":"l","detail":"d","required":false},{"purpose":"marketing_whatsapp","label":"l","detail":"d","required":false},{"purpose":"marketing_sms","label":"l","detail":"d","required":false},{"purpose":"marketing_email","label":"l","detail":"d","required":false}]}');
create function pg_temp.grant_consent(p_lead uuid, p_purpose text) returns void language sql as $fn$
  insert into app.consents (tenant_id, lead_id, purpose, given_at, notice_id, channel) values ('11111111-1111-4111-8111-000000000001', p_lead, p_purpose, now(), 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'staff')
$fn$;
create function pg_temp.withdraw_consent(p_lead uuid, p_purpose text) returns void language sql as $fn$
  insert into app.consents (tenant_id, lead_id, purpose, withdrawn_at, notice_id, channel) values ('11111111-1111-4111-8111-000000000001', p_lead, p_purpose, now(), 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'staff')
$fn$;
select pg_temp.grant_consent('77777777-7777-4777-8777-000000000001', p) from unnest(array['counselling_contact', 'marketing_whatsapp', 'marketing_sms', 'marketing_email']) p;
-- The minor's parent consented to counselling and to WhatsApp marketing: the marketing consent does not make a marketing message lawful.
select pg_temp.grant_consent('77777777-7777-4777-8777-000000000002', p) from unnest(array['counselling_contact', 'marketing_whatsapp']) p;
select pg_temp.grant_consent('77777777-7777-4777-8777-000000000003', 'counselling_contact');
select pg_temp.grant_consent('77777777-7777-4777-8777-000000000004', 'marketing_whatsapp');

insert into app.templates (id, tenant_id, code, name, channel, language, category, subject, body, variable_count, consent_purpose, dlt_template_id, dlt_header, dlt_category, wa_template_name, wa_approval_status, active) values
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000001', '11111111-1111-4111-8111-000000000001', 'wa_update', 'Update', 'whatsapp', 'en', 'utility', null, 'Hi {{1}}, an update.', 1, 'counselling_contact', null, null, null, 'wa_update', 'approved', true),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000002', '11111111-1111-4111-8111-000000000001', 'wa_offer', 'Offer', 'whatsapp', 'en', 'marketing', null, 'Hi {{1}}, an offer.', 1, 'marketing_whatsapp', null, null, null, 'wa_offer', 'approved', true),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000003', '11111111-1111-4111-8111-000000000001', 'wa_draft', 'Draft', 'whatsapp', 'en', 'utility', null, 'Hi', 0, 'counselling_contact', null, null, null, 'wa_draft', 'submitted', true),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000004', '11111111-1111-4111-8111-000000000001', 'sms_promo', 'Promo', 'sms', 'en', 'marketing', null, 'Open day {#var#}', 1, 'marketing_sms', '1107170000000000001', 'NEWAGE', 'promotional', null, null, true),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000005', '11111111-1111-4111-8111-000000000001', 'sms_unreg', 'Unregistered', 'sms', 'en', 'utility', null, 'Dear {#var#}', 1, 'counselling_contact', null, null, null, null, null, true),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000006', '11111111-1111-4111-8111-000000000001', 'email_update', 'Mail', 'email', 'en', 'utility', 'Your application', 'Dear {{1}}', 1, 'counselling_contact', null, null, null, null, null, true),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000007', '11111111-1111-4111-8111-000000000001', 'wa_off', 'Switched off', 'whatsapp', 'en', 'utility', null, 'Hi', 0, 'counselling_contact', null, null, null, 'wa_off', 'approved', false),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000008', '11111111-1111-4111-8111-000000000001', 'sms_service', 'Service', 'sms', 'en', 'utility', null, 'Dear {#var#}', 1, 'counselling_contact', '1107170000000000002', 'NEWAGE', 'service_implicit', null, null, true);

create function pg_temp.guard(p_lead text, p_template text) returns text language sql as $fn$
  select coalesce(app.send_block_reason(('77777777-7777-4777-8777-00000000000' || p_lead)::uuid, ('bbbbbbbb-bbbb-4bbb-8bbb-00000000000' || p_template)::uuid), 'allowed')
$fn$;

-- ---- A. the guard -------------------------------------------------------------------------------------------------------

select is(pg_temp.guard('1', '1'), 'allowed', 'an opted-in adult gets a registered WhatsApp utility template');
select is(pg_temp.guard('5', '1'), 'no_opt_in', 'no opt-in, no send: an adult nobody asked has no consent row');
select is(pg_temp.guard('5', '6'), 'no_opt_in', 'not on email either');
select is(pg_temp.guard('5', '8'), 'no_opt_in', 'nor by a registered service SMS');
select is(pg_temp.guard('1', '2'), 'allowed', 'a WhatsApp marketing template needs and finds the marketing WhatsApp consent');
select is(pg_temp.guard('3', '2'), 'no_contact', 'a profile with no number cannot be messaged on WhatsApp');
select is(pg_temp.guard('1', '4'), 'allowed', 'marketing SMS needs the marketing SMS consent, which this profile gave');
select is(pg_temp.guard('4', '2'), 'marketing_blocked', 'a profile whose marketing is blocked (an import without consent) gets no marketing');
select is(pg_temp.guard('2', '2'), 'minor_marketing', 'a marketing template to a minor''s profile is refused, even with a marketing consent on the ledger');
select is(pg_temp.guard('2', '4'), 'minor_marketing', 'also on SMS');
select is(pg_temp.guard('2', '1'), 'allowed', 'a utility template to a minor''s profile is lawful: it is about the enquiry and the parent consented to contact');
select is(pg_temp.guard('1', '3'), 'template_unregistered', 'a WhatsApp template Meta has not approved is refused');
select is(pg_temp.guard('1', '5'), 'template_unregistered', 'an SMS template with no DLT registration is refused');
select is(pg_temp.guard('1', '7'), 'template_unavailable', 'a switched off template is refused');
select is(app.send_block_reason('77777777-7777-4777-8777-000000000001', gen_random_uuid()), 'template_unavailable', 'an unknown template is refused');
select is(app.send_block_reason(gen_random_uuid(), 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001'), 'lead_unavailable', 'an unknown profile is refused');
select is(pg_temp.guard('3', '6'), 'allowed', 'an email-only profile gets the email template: its consent is bound to its address');
select is(pg_temp.guard('1', '6'), 'allowed', 'a profile with both gets either');

-- The opt-in belongs to the number it was given for.
update app.leads set phone_bidx = 'p-1-new' where id = '77777777-7777-4777-8777-000000000001';
select is(pg_temp.guard('1', '2'), 'no_opt_in_for_number', 'a number staff change later has no marketing opt-in yet');
select is(pg_temp.guard('1', '1'), 'no_opt_in_for_number', 'nor does it have the contact consent: the person has not agreed to be contacted on it');
select is(pg_temp.guard('1', '6'), 'allowed', 'the address is unchanged, so email still goes');
update app.leads set phone_bidx = 'p-1' where id = '77777777-7777-4777-8777-000000000001';
select is(pg_temp.guard('1', '2'), 'allowed', 'and the old number is covered again');
select pg_temp.grant_consent('77777777-7777-4777-8777-000000000001', 'marketing_whatsapp');
update app.leads set phone_bidx = 'p-1-newer' where id = '77777777-7777-4777-8777-000000000001';
select pg_temp.grant_consent('77777777-7777-4777-8777-000000000001', 'marketing_whatsapp');
select is(pg_temp.guard('1', '2'), 'allowed', 'a fresh consent given for the new number covers it');
update app.leads set phone_bidx = 'p-1' where id = '77777777-7777-4777-8777-000000000001';
select is(pg_temp.guard('1', '2'), 'no_opt_in_for_number', 'the latest consent is the one that counts: it was given for the other number');
select pg_temp.grant_consent('77777777-7777-4777-8777-000000000001', 'marketing_whatsapp');

-- Withdrawal: the latest row is the state.
select pg_temp.withdraw_consent('77777777-7777-4777-8777-000000000001', 'marketing_whatsapp');
select is(pg_temp.guard('1', '2'), 'withdrawn', 'a withdrawn marketing consent stops marketing WhatsApp');
select is(pg_temp.guard('1', '1'), 'allowed', 'and leaves the contact consent alone');
select is(pg_temp.guard('1', '4'), 'allowed', 'and the other channels');
select pg_temp.grant_consent('77777777-7777-4777-8777-000000000001', 'marketing_whatsapp');
select is(pg_temp.guard('1', '2'), 'allowed', 'giving it again opens it again');
select pg_temp.withdraw_consent('77777777-7777-4777-8777-000000000001', 'counselling_contact');
select is(pg_temp.guard('1', '1'), 'withdrawn', 'withdrawing the contact consent stops the utility template');
select is(pg_temp.guard('1', '8'), 'withdrawn', 'and the registered service SMS');
select pg_temp.grant_consent('77777777-7777-4777-8777-000000000001', 'counselling_contact');

-- The profile itself.
update app.leads set erasure_state = 'restricted', restricted_at = now() where id = '77777777-7777-4777-8777-000000000001';
select is(pg_temp.guard('1', '1'), 'lead_unavailable', 'a profile pending erasure is not messaged');
update app.leads set erasure_state = 'none', restricted_at = null, deleted_at = now() where id = '77777777-7777-4777-8777-000000000001';
select is(pg_temp.guard('1', '1'), 'lead_unavailable', 'nor a deleted one');
update app.leads set deleted_at = null, duplicate_of = '77777777-7777-4777-8777-000000000005' where id = '77777777-7777-4777-8777-000000000001';
select is(pg_temp.guard('1', '1'), 'lead_unavailable', 'nor one merged into another (its survivor is the one to message)');
update app.leads set duplicate_of = null where id = '77777777-7777-4777-8777-000000000001';
select is(pg_temp.guard('1', '1'), 'allowed', 'and back to normal when none of that holds');

-- The age is read on the day asked, so a profile that turns 18 is a different case the next day.
update app.leads set dob_declared = '2008-06-15' where id = '77777777-7777-4777-8777-000000000001';
select is(app.send_block_reason('77777777-7777-4777-8777-000000000001', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000002', timestamptz '2026-06-14 12:00+00'), 'minor_marketing', 'the day before the 18th birthday it is a minor');
select is(app.send_block_reason('77777777-7777-4777-8777-000000000001', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000002', timestamptz '2026-06-15 12:00+00'), null, 'and on the birthday it is not');
update app.leads set dob_declared = '2000-01-01' where id = '77777777-7777-4777-8777-000000000001';

-- ---- B. api.queue_message ------------------------------------------------------------------------------------------------

create function pg_temp.queue(p_sub text, p_aal text, p_lead text, p_template text, p_vars int default 1) returns text language sql as $fn$
  select pg_temp.val(p_sub::uuid, p_aal, format($$select (api.queue_message(%L::uuid, %L::uuid, decode('0a0b', 'hex'), %s))::text$$, '77777777-7777-4777-8777-00000000000' || p_lead, 'bbbbbbbb-bbbb-4bbb-8bbb-00000000000' || p_template, p_vars))
$fn$;

select is(pg_temp.queue('44444444-4444-4444-8444-000000000002', 'aal2', '1', '1')::jsonb ->> 'queued', 'true', 'the owner counsellor queues a template to an opted-in adult');
select is((select status || '|' || dest_bidx || '|' || purpose || '|' || channel || '|' || queued_by::text from app.message_sends where lead_id = '77777777-7777-4777-8777-000000000001'),
  'queued|p-1|counselling_contact|whatsapp|44444444-4444-4444-8444-000000000002', 'the send waits, for the number the profile has now, under the consent it relies on, and says who queued it');
select is((select encode(vars_enc, 'hex') from app.message_sends where lead_id = '77777777-7777-4777-8777-000000000001'), '0a0b', 'the values are stored as the ciphertext the application sent');
select is((select count(*) from app.audit_log where table_name = 'message_sends' and action = 'insert'), 1::bigint, 'the queue write is audited');
select is((select count(*) from app.audit_log a where (a.detail::text || a.fields::text) ~* '(0a0b|p-1)'), 0::bigint, 'and no audit row carries the ciphertext or the index');
select is(pg_temp.queue('44444444-4444-4444-8444-000000000001', 'aal2', '1', '2')::jsonb ->> 'queued', 'true', 'the director queues a marketing template to a profile that opted in');
select is(pg_temp.queue('44444444-4444-4444-8444-000000000004', 'aal2', '1', '6')::jsonb ->> 'queued', 'true', 'a tele-caller whose queue holds the lead may queue (comm.send is queue-scoped for them)');

select is(pg_temp.queue('44444444-4444-4444-8444-000000000003', 'aal2', '1', '1')::jsonb ->> 'code', 'no_access', 'a counsellor of another team may not send to this lead');
select is(pg_temp.queue('44444444-4444-4444-8444-000000000005', 'aal2', '1', '1')::jsonb ->> 'code', 'no_access', 'a leadership viewer holds no right to send');
select is(pg_temp.queue('44444444-4444-4444-8444-000000000006', 'aal2', '1', '1')::jsonb ->> 'code', 'no_access', 'nor does the administrator');
select is(pg_temp.queue('44444444-4444-4444-8444-000000000002', 'aal1', '1', '1')::jsonb ->> 'code', 'mfa_required', 'a staff session without the second factor is refused');
select is((select count(*) from app.audit_log where action = 'access_denied' and table_name = 'message_sends' and detail ->> 'kind' = 'send'), 4::bigint, 'each of those four refusals left an access_denied row');
select is(pg_temp.queue('44444444-4444-4444-8444-000000000002', 'aal2', '1', '1', 2)::jsonb ->> 'code', 'bad_variables', 'a count of values that is not the template''s is refused');

create temp table before_refusals as select (select count(*) from app.message_sends) as sends, (select count(*) from app.audit_log where detail ->> 'kind' = 'send_refused') as refused;
select is(pg_temp.queue('44444444-4444-4444-8444-000000000002', 'aal2', '5', '1')::jsonb ->> 'code', 'no_opt_in', 'no opt-in, no send: the queue refuses a profile with no consent');
select is(pg_temp.queue('44444444-4444-4444-8444-000000000002', 'aal2', '2', '2')::jsonb ->> 'code', 'minor_marketing', 'a marketing template to a minor''s profile is refused at the queue');
select is(pg_temp.queue('44444444-4444-4444-8444-000000000002', 'aal2', '1', '5')::jsonb ->> 'code', 'template_unregistered', 'an unregistered SMS template is refused at the queue');
select is(pg_temp.queue('44444444-4444-4444-8444-000000000002', 'aal2', '3', '1')::jsonb ->> 'code', 'no_contact', 'a profile with no number is refused for a number channel');
select is((select count(*) from app.message_sends) - (select sends from before_refusals), 0::bigint, 'four refusals queued nothing');
select is((select count(*) from app.audit_log where detail ->> 'kind' = 'send_refused') - (select refused from before_refusals), 4::bigint, 'and each left a refusal row');
select is((select string_agg(detail ->> 'code', ',' order by detail ->> 'code') from app.audit_log where detail ->> 'kind' = 'send_refused'), 'minor_marketing,no_contact,no_opt_in,template_unregistered', 'naming the code and nothing of the person');
select is(pg_temp.val(null, null, $$select (api.queue_message('77777777-7777-4777-8777-000000000001', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001', decode('0a', 'hex'), 1))::text$$, 'anon'), 'error:42501', 'a visitor cannot call it');
select is(pg_temp.val(null, null, $$select (api.queue_message('77777777-7777-4777-8777-000000000001', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001', decode('0a', 'hex'), 1))::text$$, 'service_role'), 'error:42501', 'nor the service role: queueing is a person''s act');

select * from finish();
rollback;
