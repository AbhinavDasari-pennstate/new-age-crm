-- R1-M10 acceptance (the database half of withdrawal-stops and the send path): a withdrawal cancels every queued send for that
-- purpose in one job cycle, a send is checked again just before it leaves, a message goes out at most once, a delivery report only
-- moves a message forward, and free text goes only inside the 24 hour window. A fake clock is a p_now argument.
--   A. withdrawal: api.svc_cancel_blocked_sends; the claim re-check as the second lock
--   B. claim: the destination ciphertext, an audit row for it, the lease, the schedule
--   C. mark sent, mark failed, retry and the lease
--   D. delivery reports
--   E. replies inside a conversation: the window
--   F. api.lead_sends and who may call what
begin;
select plan(80);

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

insert into auth.users (id, email) values
  ('44444444-4444-4444-8444-000000000001', 'dir@ms.invalid'), ('44444444-4444-4444-8444-000000000002', 'cnsa@ms.invalid'), ('44444444-4444-4444-8444-000000000003', 'cnsb@ms.invalid');
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
insert into app.teams (id, tenant_id, name) values
  ('22222222-2222-4222-8222-000000000001', '11111111-1111-4111-8111-000000000001', 'Team A'),
  ('22222222-2222-4222-8222-000000000002', '11111111-1111-4111-8111-000000000001', 'Team B');
insert into app.staff_users (id, tenant_id, name) values
  ('44444444-4444-4444-8444-000000000001', '11111111-1111-4111-8111-000000000001', 'Dir'),
  ('44444444-4444-4444-8444-000000000002', '11111111-1111-4111-8111-000000000001', 'Cns A'),
  ('44444444-4444-4444-8444-000000000003', '11111111-1111-4111-8111-000000000001', 'Cns B');
insert into app.memberships (tenant_id, staff_user_id, role_id, team_id)
select '11111111-1111-4111-8111-000000000001', v.sid::uuid, (select id from app.roles where code = v.role), v.team::uuid
from (values
  ('44444444-4444-4444-8444-000000000001', 'DIR', null),
  ('44444444-4444-4444-8444-000000000002', 'CNS', '22222222-2222-4222-8222-000000000001'),
  ('44444444-4444-4444-8444-000000000003', 'CNS', '22222222-2222-4222-8222-000000000002')
) as v(sid, role, team);
insert into app.leads (id, tenant_id, enquiry_ref, first_name, phone_bidx, phone_masked, email_bidx, email_masked, owner_id, team_id, stage, dob_declared) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'NA-27-MS0001', 'Asha', 'p-1', '98xxxxxx01', 'e-1', 'a***@g***.com', '44444444-4444-4444-8444-000000000002', '22222222-2222-4222-8222-000000000001', 'new', '2000-01-01'),
  ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000001', 'NA-27-MS0002', 'Bala', 'p-2', '98xxxxxx02', null, null, '44444444-4444-4444-8444-000000000003', '22222222-2222-4222-8222-000000000002', 'new', '2000-02-02');
insert into app.lead_contact (lead_id, tenant_id, phone_enc, email_enc) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', decode('aa01', 'hex'), decode('ee01', 'hex')),
  ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000001', decode('aa02', 'hex'), null);
insert into app.consent_notices (id, tenant_id, version, language, body) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000001', '11111111-1111-4111-8111-000000000001', 1, 'en',
   '{"title":"t","intro":"i","withdrawal":"w","fields":[{"key":"name","label":"Name"}],"purposes":[{"purpose":"counselling_contact","label":"l","detail":"d","required":true},{"purpose":"marketing_whatsapp","label":"l","detail":"d","required":false},{"purpose":"marketing_sms","label":"l","detail":"d","required":false}]}');
create function pg_temp.consent(p_lead int, p_purpose text, p_given boolean) returns void language sql as $fn$
  insert into app.consents (tenant_id, lead_id, purpose, given_at, withdrawn_at, notice_id, channel)
  values ('11111111-1111-4111-8111-000000000001', ('77777777-7777-4777-8777-00000000000' || p_lead)::uuid, p_purpose, case when p_given then now() end, case when not p_given then now() end, 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'staff')
$fn$;
select pg_temp.consent(1, p, true) from unnest(array['counselling_contact', 'marketing_whatsapp', 'marketing_sms']) p;
select pg_temp.consent(2, 'counselling_contact', true);
insert into app.templates (id, tenant_id, code, name, channel, language, category, body, variable_count, consent_purpose, dlt_template_id, dlt_header, dlt_category, wa_template_name, wa_approval_status) values
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000001', '11111111-1111-4111-8111-000000000001', 'wa_update', 'Update', 'whatsapp', 'en', 'utility', 'Hi {{1}}', 1, 'counselling_contact', null, null, null, 'wa_update', 'approved'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000002', '11111111-1111-4111-8111-000000000001', 'wa_offer', 'Offer', 'whatsapp', 'en', 'marketing', 'Hi {{1}}, offer', 1, 'marketing_whatsapp', null, null, null, 'wa_offer', 'approved'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000003', '11111111-1111-4111-8111-000000000001', 'sms_promo', 'Promo', 'sms', 'en', 'marketing', 'Open day {#var#}', 1, 'marketing_sms', '1107170000000000001', 'NEWAGE', 'promotional', null, null);

create function pg_temp.queue(p_lead int, p_tpl int, p_at timestamptz default timestamptz '2027-02-01 10:00+00') returns uuid language sql as $fn$
  select app.queue_send_impl(('77777777-7777-4777-8777-00000000000' || p_lead)::uuid, ('bbbbbbbb-bbbb-4bbb-8bbb-00000000000' || p_tpl)::uuid, decode('0a0b', 'hex'), 1, p_at)
$fn$;
create function pg_temp.st(p_id uuid) returns text language sql as $fn$ select status || coalesce(':' || cancel_code, '') from app.message_sends where id = p_id $fn$;
create temp table ids (name text primary key, id uuid);

-- ---- A. withdrawal ---------------------------------------------------------------------------------------------------------

insert into ids values ('offer1', pg_temp.queue(1, 2)), ('offer2', pg_temp.queue(1, 2, timestamptz '2027-03-01 10:00+00')), ('promo', pg_temp.queue(1, 3)), ('update', pg_temp.queue(1, 1));
select is((select count(*) from app.message_sends where status = 'queued'), 4::bigint, 'four sends are queued: two marketing WhatsApp (one scheduled for later), one marketing SMS, one update');
select is(app.send_block_reason('77777777-7777-4777-8777-000000000001', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000002'), null, 'each is lawful to send at this point');
select is((api.svc_cancel_blocked_sends(timestamptz '2027-02-01 10:00+00')::jsonb ->> 'cancelled'), '0', 'a cycle with nothing withdrawn cancels nothing');
select pg_temp.consent(1, 'marketing_whatsapp', false);
create temp table cycle as select api.svc_cancel_blocked_sends(timestamptz '2027-02-01 10:05+00')::jsonb as r;
select is((select r ->> 'cancelled' from cycle), '2', 'a withdrawal of the WhatsApp marketing consent cancels every queued send for it in one job cycle, the scheduled one too');
select is(pg_temp.st((select id from ids where name = 'offer1')), 'cancelled:withdrawn', 'the immediate one says why');
select is(pg_temp.st((select id from ids where name = 'offer2')), 'cancelled:withdrawn', 'and the scheduled one');
select is(pg_temp.st((select id from ids where name = 'promo')), 'queued', 'the SMS marketing send is another consent and stays queued');
select is(pg_temp.st((select id from ids where name = 'update')), 'queued', 'and so does the update');
select is((api.svc_cancel_blocked_sends(timestamptz '2027-02-01 10:06+00')::jsonb ->> 'cancelled'), '0', 'a second run cancels nothing more');
-- The second lock: a send queued, then the consent withdrawn, then a claim with no cancel step in between.
insert into ids values ('offer3', pg_temp.queue(2, 1));
select pg_temp.consent(2, 'counselling_contact', false);
select is(jsonb_array_length(api.svc_claim_sends(10, timestamptz '2027-02-01 10:10+00')::jsonb), 2, 'the claim returns the two sends still lawful: the SMS marketing one and the update');
select is(pg_temp.st((select id from ids where name = 'offer3')), 'cancelled:withdrawn', 'and the claim itself refused the one whose consent was withdrawn, without the cancel step');
select pg_temp.consent(2, 'counselling_contact', true);

-- ---- B. the claim ------------------------------------------------------------------------------------------------------------

select is(pg_temp.st((select id from ids where name = 'promo')), 'sending', 'a claimed send is marked sending');
select is((select attempts from app.message_sends where id = (select id from ids where name = 'promo')), 1, 'and counts the attempt');
select is((select r ->> 'channel' || '|' || (r ->> 'purpose') || '|' || (r ->> 'dest_enc') || '|' || (r ->> 'subject_id') || '|' || (r ->> 'vars_enc') || '|' || (r -> 'template' ->> 'dlt_template_id')
           from jsonb_array_elements(api.svc_claim_sends(0)::jsonb) r limit 1), null, 'a claim of nothing returns nothing');
select is(jsonb_array_length(api.svc_claim_sends(10, timestamptz '2027-02-01 10:11+00')::jsonb), 0, 'a claimed send is not claimed twice');
create temp table sends_before as select count(*) as n from app.message_sends;
insert into ids values ('later', pg_temp.queue(1, 1, timestamptz '2027-02-02 10:00+00'));
select is(jsonb_array_length(api.svc_claim_sends(10, timestamptz '2027-02-01 12:00+00')::jsonb), 0, 'a send scheduled for tomorrow waits');
create temp table payload as select (api.svc_claim_sends(10, timestamptz '2027-02-02 10:00+00')::jsonb) -> 0 as r;
select is((select r ->> 'channel' || '|' || (r ->> 'purpose') || '|' || (r ->> 'dest_enc') || '|' || (r ->> 'subject_id') || '|' || (r ->> 'vars_enc') || '|' || (r -> 'template' ->> 'body') from payload),
  'whatsapp|counselling_contact|aa01|77777777-7777-4777-8777-000000000001|0a0b|Hi {{1}}', 'it carries the channel, the consent it relied on, the number as ciphertext, the id it is bound to, the values and the template');
select is((select r ->> 'enquiry_ref' from payload), 'NA-27-MS0001', 'it carries the profile''s enquiry reference, for the footer');
select is((select count(*) from app.audit_log where action = 'privileged_read' and table_name = 'lead_contact' and detail ->> 'kind' = 'send_destination'), 3::bigint, 'each number read for a send is a privileged_read row');
select is((select count(*) from app.audit_log where action = 'privileged_read' and (detail::text || fields::text) ~* 'aa01'), 0::bigint, 'and no audit row holds it');
-- A number changed after the send was queued is a different number: the consent was for the old one.
insert into ids values ('moved', pg_temp.queue(1, 1));
update app.leads set phone_bidx = 'p-1-new' where id = '77777777-7777-4777-8777-000000000001';
select is(jsonb_array_length(api.svc_claim_sends(10, timestamptz '2027-02-02 10:01+00')::jsonb), 0, 'a send for a number the profile no longer holds is not claimed');
select is(pg_temp.st((select id from ids where name = 'moved')), 'cancelled:no_opt_in_for_number', 'it is cancelled, for want of a consent for the new number');
select pg_temp.consent(1, 'counselling_contact', true);
insert into ids values ('moved2', pg_temp.queue(1, 1));
update app.leads set phone_bidx = 'p-1' where id = '77777777-7777-4777-8777-000000000001';
select pg_temp.consent(1, 'counselling_contact', true);
select is(jsonb_array_length(api.svc_claim_sends(10, timestamptz '2027-02-02 10:02+00')::jsonb), 0, 'a consent for the number it was queued for does not cover a send queued for another');
select is(pg_temp.st((select id from ids where name = 'moved2')), 'cancelled:contact_changed', 'the send says the contact changed');

-- ---- C. sent, failed, the lease -------------------------------------------------------------------------------------------------

select is((api.svc_mark_sent((select id from ids where name = 'later'), 'fake', 'prov-1', decode('c0de', 'hex'), timestamptz '2027-02-02 10:00:03+00')::jsonb ->> 'status'), 'sent', 'a sent message is recorded');
select is((select kind || '|' || direction || '|' || delivery_status || '|' || provider_message_id || '|' || (template_id is not null)::text || '|' || lead_id::text || '|' || actor_kind from app.interactions where provider_message_id = 'prov-1'),
  'whatsapp|outbound|sent|prov-1|true|77777777-7777-4777-8777-000000000001|system', 'as an outbound interaction on the profile, naming the template and the provider id');
select is(pg_temp.st((select id from ids where name = 'later')), 'sent', 'the send is sent');
select is((select sent_at from app.message_sends where id = (select id from ids where name = 'later')), timestamptz '2027-02-02 10:00:03+00', 'on the clock it was given');
select is((api.svc_mark_sent((select id from ids where name = 'later'), 'fake', 'prov-1', decode('c0de', 'hex'), timestamptz '2027-02-02 10:00:04+00')::jsonb ->> 'status'), 'already_sent', 'marking it again changes nothing');
select is((select count(*) from app.interactions where provider_message_id = 'prov-1'), 1::bigint, 'one interaction');
-- Failure: retry twice, then fail.
insert into ids values ('flaky', pg_temp.queue(1, 1));
select is(jsonb_array_length(api.svc_claim_sends(10, timestamptz '2027-02-03 10:00+00')::jsonb), 1, 'a send is claimed');
select is((api.svc_mark_failed((select id from ids where name = 'flaky'), 'provider_busy', 60, timestamptz '2027-02-03 10:00:01+00')::jsonb ->> 'status'), 'queued', 'a failure the provider calls temporary puts it back in the queue');
select is((select scheduled_at from app.message_sends where id = (select id from ids where name = 'flaky')), timestamptz '2027-02-03 10:01:01+00', 'a minute later');
select is(jsonb_array_length(api.svc_claim_sends(10, timestamptz '2027-02-03 10:00:30+00')::jsonb), 0, 'and not before');
select is(jsonb_array_length(api.svc_claim_sends(10, timestamptz '2027-02-03 10:02+00')::jsonb), 1, 'then it is claimed again');
select is((api.svc_mark_failed((select id from ids where name = 'flaky'), 'provider_busy', 60, timestamptz '2027-02-03 10:02:01+00')::jsonb ->> 'status'), 'queued', 'and again');
select is(jsonb_array_length(api.svc_claim_sends(10, timestamptz '2027-02-03 10:04+00')::jsonb), 1, 'a third attempt');
select is((api.svc_mark_failed((select id from ids where name = 'flaky'), 'provider_busy', 60, timestamptz '2027-02-03 10:04:01+00')::jsonb ->> 'status'), 'failed', 'a third failure is final');
select is(pg_temp.st((select id from ids where name = 'flaky')), 'failed:provider_busy', 'with its code');
insert into ids values ('refused', pg_temp.queue(1, 1));
select is(jsonb_array_length(api.svc_claim_sends(10, timestamptz '2027-02-03 11:00+00')::jsonb), 1, 'it is claimed');
select is((api.svc_mark_failed((select id from ids where name = 'refused'), 'Invalid Number!', null, timestamptz '2027-02-03 11:00:01+00')::jsonb ->> 'status'), 'failed', 'a permanent refusal fails at once');
select is(pg_temp.st((select id from ids where name = 'refused')), 'failed:invalid_number_', 'and its code is stored as a plain code');
-- The lease: a worker that died after the provider call but before it wrote back must not send twice.
insert into ids values ('crashed', pg_temp.queue(1, 1));
select is(jsonb_array_length(api.svc_claim_sends(10, timestamptz '2027-02-04 10:00+00')::jsonb), 1, 'a send is claimed and its worker dies');
select is(pg_temp.st((select id from ids where name = 'crashed')), 'sending', 'a send whose worker never answered is still sending');
select is(jsonb_array_length(api.svc_claim_sends(10, timestamptz '2027-02-04 10:09+00')::jsonb), 0, 'nine minutes later it is not claimed again');
select is(jsonb_array_length(api.svc_claim_sends(10, timestamptz '2027-02-04 10:11+00')::jsonb), 0, 'nor after the lease runs out: it may have gone, and a message goes at most once');
select is(pg_temp.st((select id from ids where name = 'crashed')), 'failed:lease_expired', 'it is marked failed for staff to look at');

-- ---- D. delivery reports ------------------------------------------------------------------------------------------------------

insert into app.inbound_events (id, tenant_id, provider, event_id, kind, payload_enc) values
  ('eeeeeeee-eeee-4eee-8eee-000000000001', '11111111-1111-4111-8111-000000000001', 'whatsapp', 'st-1', 'status', decode('00', 'hex')),
  ('eeeeeeee-eeee-4eee-8eee-000000000002', '11111111-1111-4111-8111-000000000001', 'whatsapp', 'st-2', 'status', decode('00', 'hex')),
  ('eeeeeeee-eeee-4eee-8eee-000000000003', '11111111-1111-4111-8111-000000000001', 'whatsapp', 'st-3', 'status', decode('00', 'hex')),
  ('eeeeeeee-eeee-4eee-8eee-000000000004', '11111111-1111-4111-8111-000000000001', 'whatsapp', 'st-4', 'status', decode('00', 'hex'));
create function pg_temp.status(p_event int, p_msg text, p_status text, p_code text default null) returns text language sql as $fn$
  select api.svc_apply_status(('eeeeeeee-eeee-4eee-8eee-00000000000' || p_event)::uuid, 'whatsapp', p_msg, p_status, p_code, timestamptz '2027-02-02 10:05+00')::jsonb ->> 'status'
$fn$;
select is(pg_temp.status(1, 'prov-1', 'read'), 'applied', 'a read report is applied');
select is((select delivery_status from app.interactions where provider_message_id = 'prov-1'), 'read', 'the message is read');
select is(pg_temp.status(2, 'prov-1', 'delivered'), 'applied', 'a delivered report that arrives late is accepted as an event');
select is((select delivery_status from app.interactions where provider_message_id = 'prov-1'), 'read', 'but does not move the message back');
select is(pg_temp.status(3, 'prov-1', 'failed', 'x'), 'applied', 'a failed report after a read is accepted as an event');
select is((select delivery_status from app.interactions where provider_message_id = 'prov-1'), 'read', 'and ignored');
select is((select count(*) from app.inbound_events where kind = 'status' and processed_at is not null), 3::bigint, 'all three are closed');
select is(pg_temp.status(4, 'prov-unknown', 'delivered'), 'pending', 'a report for a message we have not recorded yet waits');
select is((select processed_at from app.inbound_events where id = 'eeeeeeee-eeee-4eee-8eee-000000000004'), null, 'its event stays open for the next cycle');

-- ---- E. replies inside a conversation ---------------------------------------------------------------------------------------------

insert into app.conversations (id, tenant_id, channel, phone_bidx, phone_masked, phone_enc, first_inbound_at, last_inbound_at) values
  ('cccccccc-cccc-4ccc-8ccc-000000000001', '11111111-1111-4111-8111-000000000001', 'whatsapp', 'p-1', '98xxxxxx01', decode('aa01', 'hex'), now() - interval '2 hours', now() - interval '1 hour'),
  ('cccccccc-cccc-4ccc-8ccc-000000000002', '11111111-1111-4111-8111-000000000001', 'whatsapp', 'p-2', '98xxxxxx02', decode('aa02', 'hex'), now() - interval '3 days', now() - interval '25 hours'),
  ('cccccccc-cccc-4ccc-8ccc-000000000003', '11111111-1111-4111-8111-000000000001', 'sms', 'p-1', '98xxxxxx01', decode('aa01', 'hex'), now() - interval '2 hours', now() - interval '1 hour');
select is(app.reply_block_reason('cccccccc-cccc-4ccc-8ccc-000000000001', null, now()), null, 'one hour after the last message, free text is allowed');
select is(app.reply_block_reason('cccccccc-cccc-4ccc-8ccc-000000000002', null, now()), 'window_closed', 'after 25 hours it is not');
select is(app.reply_block_reason('cccccccc-cccc-4ccc-8ccc-000000000003', null, now()), 'text_not_allowed', 'free text is for WhatsApp only');
select is(app.reply_block_reason('cccccccc-cccc-4ccc-8ccc-000000000001', null, timestamptz '2999-01-01'), 'window_closed', 'far later it is closed');
create temp table win as select last_inbound_at as t from app.conversations where id = 'cccccccc-cccc-4ccc-8ccc-000000000001';
select is(app.reply_block_reason('cccccccc-cccc-4ccc-8ccc-000000000001', null, (select t from win) + interval '23 hours 59 minutes 59 seconds'), null, 'one second before 24 hours it is open');
select is(app.reply_block_reason('cccccccc-cccc-4ccc-8ccc-000000000001', null, (select t from win) + interval '24 hours'), 'window_closed', 'at 24 hours it is closed');
select is(app.reply_block_reason('cccccccc-cccc-4ccc-8ccc-000000000001', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000002', now()), 'marketing_to_conversation', 'a marketing template is never a reply');
select is(app.reply_block_reason('cccccccc-cccc-4ccc-8ccc-000000000002', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001', now()), null, 'a utility template to a thread outside the window goes out: the window is about free text');

select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.queue_reply('cccccccc-cccc-4ccc-8ccc-000000000001', decode('beef', 'hex')))::text$$)::jsonb ->> 'queued', 'true', 'the counsellor who owns the profile replies inside the window');
select is((select status || '|' || (free_text_enc is not null)::text || '|' || (template_id is null)::text || '|' || purpose || '|' || dest_bidx from app.message_sends where conversation_id = 'cccccccc-cccc-4ccc-8ccc-000000000001'), 'queued|true|true|service_reply|p-1', 'as a send with free text and no template, for the number of the thread');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.queue_reply('cccccccc-cccc-4ccc-8ccc-000000000002', decode('beef', 'hex')))::text$$)::jsonb ->> 'code', 'no_access', 'a counsellor of another profile cannot reply to its thread');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (api.queue_reply('cccccccc-cccc-4ccc-8ccc-000000000002', decode('beef', 'hex')))::text$$)::jsonb ->> 'code', 'window_closed', 'the owner of the other profile is told the window has closed');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal1', $$select (api.queue_reply('cccccccc-cccc-4ccc-8ccc-000000000001', decode('beef', 'hex')))::text$$)::jsonb ->> 'code', 'mfa_required', 'a session without the second factor cannot');
select is((select count(*) from app.message_sends where conversation_id = 'cccccccc-cccc-4ccc-8ccc-000000000002'), 0::bigint, 'nothing was queued into the closed window');
-- The window is read again when the send leaves: a reply queued at 23 hours that leaves at 25 hours does not go.
select is(jsonb_array_length(api.svc_claim_sends(10, now() + interval '25 hours')::jsonb), 0, 'a reply that would leave after the window has closed is not claimed');
select is((select status || ':' || cancel_code from app.message_sends where conversation_id = 'cccccccc-cccc-4ccc-8ccc-000000000001'), 'cancelled:window_closed', 'it is cancelled');

-- ---- F. staff reads, who may call ----------------------------------------------------------------------------------------------------

select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select count(*)::text from api.lead_sends('77777777-7777-4777-8777-000000000001')$$), '11', 'the owner reads the sends of their own profile, a reply into a conversation too since R1-M11 names the profile on it');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select count(*)::text from api.lead_sends('77777777-7777-4777-8777-000000000001')$$), '0', 'another team''s counsellor sees none');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (select string_agg(distinct status, ',' order by status) from api.lead_sends('77777777-7777-4777-8777-000000000001'))$$), 'cancelled,failed,sent', 'with the state each ended in');
select is(pg_temp.val(null, null, $$select (api.svc_claim_sends(1))::text$$, 'anon'), 'error:42501', 'a visitor cannot claim');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.svc_claim_sends(1))::text$$), 'error:42501', 'nor can a director: sending is the worker''s');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.svc_cancel_blocked_sends())::text$$), 'error:42501', 'nor cancel');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.svc_mark_sent('cccccccc-cccc-4ccc-8ccc-000000000001', 'fake', 'x', null))::text$$), 'error:42501', 'nor mark a send sent');
select is((select count(*) from pg_proc p where p.pronamespace = 'app'::regnamespace and p.proname in ('send_destination', 'apply_inbound_message_impl', 'claim_sends_impl', 'queue_send_impl', 'store_inbound_events_impl') and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('service_role', p.oid, 'execute'))), 0::bigint, 'no client role can execute the app functions behind them');

select * from finish();
rollback;
