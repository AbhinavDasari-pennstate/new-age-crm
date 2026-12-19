-- R1-M10 acceptance (the database half of webhook-idempotency and unknown-sender): inbound events are stored once without an
-- audited write, a message is applied once, an unknown sender gets one reply and a seven day hold, and the hold ends in an
-- adoption (the person enquired) or a purge (nothing came). A fake clock is a p_now argument.
--   A. api.svc_store_inbound_events: once per provider event id; no audit row, no chain lock
--   B. api.svc_apply_inbound_message: idempotent by event and by provider message id; unread counted once
--   C. an unknown sender: one reply, ever; the text held seven days
--   D. api.svc_purge_unknown_senders: adoption before purge; text, raw event and number dropped at seven days
--   E. who may call
begin;
select plan(69);

create function pg_temp.val(p_role text, p_stmt text) returns text language plpgsql as $fn$
declare v text; v_state text;
begin
  perform set_config('request.jwt.claims', jsonb_build_object('role', p_role)::text, true);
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

insert into auth.users (id, email) values ('55555555-5555-4555-8555-000000000001', 'holder@mi.invalid');
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
insert into app.account_holders (id, tenant_id, kind) values ('55555555-5555-4555-8555-000000000001', '11111111-1111-4111-8111-000000000001', 'self');
-- Lead 1 holds the number known-1 and belongs to an account. Lead 2 and 3 share the number shared-1 (a parent with two children).
insert into app.leads (id, tenant_id, enquiry_ref, first_name, phone_bidx, phone_masked, dob_declared) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'NA-27-MI0001', 'Asha', 'known-1', '98xxxxxx01', '2000-01-01'),
  ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000001', 'NA-27-MI0002', 'Bala', 'shared-1', '98xxxxxx02', '2000-01-01'),
  ('77777777-7777-4777-8777-000000000003', '11111111-1111-4111-8111-000000000001', 'NA-27-MI0003', 'Chitra', 'shared-1', '98xxxxxx02', '2000-01-01');
insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view) values
  ('11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000001', '77777777-7777-4777-8777-000000000001', 'self', true, true);
-- The reply to an unknown sender, registered; the same on SMS is not configured.
insert into app.templates (id, tenant_id, code, name, channel, language, category, body, variable_count, consent_purpose, wa_template_name, wa_approval_status, system_use) values
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000001', '11111111-1111-4111-8111-000000000001', 'unknown_reply', 'Unknown sender', 'whatsapp', 'en', 'utility', 'Thank you for writing. Enquire at the link.', 0, 'counselling_contact', 'unknown_reply', 'approved', 'unknown_sender_reply');

create function pg_temp.ev(p_n int, p_provider text, p_event text, p_kind text, p_bidx text) returns jsonb language sql as $fn$
  select jsonb_build_object('id', ('eeeeeeee-eeee-4eee-8eee-0000000000' || lpad(p_n::text, 2, '0')), 'provider', p_provider, 'event_id', p_event, 'kind', p_kind, 'phone_bidx', p_bidx, 'payload_enc', '0a0b0c')
$fn$;
create function pg_temp.apply(p_event int, p_conv int, p_channel text, p_msg text, p_bidx text, p_at timestamptz, p_now timestamptz) returns jsonb language sql as $fn$
  select app.apply_inbound_message_impl(('eeeeeeee-eeee-4eee-8eee-0000000000' || lpad(p_event::text, 2, '0'))::uuid, ('cccccccc-cccc-4ccc-8ccc-0000000000' || lpad(p_conv::text, 2, '0'))::uuid, p_channel, p_msg, p_bidx, '98xxxxxx99', decode('0506', 'hex'), decode('0708', 'hex'), p_at, p_now)
$fn$;

-- ---- A. storing ---------------------------------------------------------------------------------------------------------

create temp table audit_before as select count(*) as n from app.audit_log;
select is(
  (api.svc_store_inbound_events(jsonb_build_array(pg_temp.ev(1, 'whatsapp', 'wamid.AAA', 'message', 'known-1'), pg_temp.ev(2, 'whatsapp', 'wamid.BBB', 'message', 'unknown-1'), pg_temp.ev(3, 'whatsapp', 'wamid.AAA', 'message', 'known-1')))::jsonb ->> 'stored'),
  '2', 'a batch with the same provider event twice stores it once');
select is((select count(*) from app.inbound_events), 2::bigint, 'two raw events are on file');
select is(
  (api.svc_store_inbound_events(jsonb_build_array(pg_temp.ev(4, 'whatsapp', 'wamid.AAA', 'message', 'known-1'), pg_temp.ev(5, 'whatsapp', 'wamid.BBB', 'message', 'unknown-1')))::jsonb ->> 'duplicates'),
  '2', 'the same events delivered again are all duplicates');
select is((select count(*) from app.inbound_events), 2::bigint, 'and nothing was added');
select is((select count(*) from app.audit_log) - (select n from audit_before), 0::bigint, 'storing a raw event writes no audit row, so the acknowledgement never waits on the audit chain lock');
select is((api.svc_store_inbound_events(jsonb_build_array(pg_temp.ev(6, 'sms', 'wamid.AAA', 'message', 'known-1')))::jsonb ->> 'stored'), '1', 'the same id on another provider is another event');
select is((select count(*) from app.inbound_events where payload_enc = decode('0a0b0c', 'hex')), 3::bigint, 'the payload is kept as the ciphertext the application sent');
select is(pg_temp.val('service_role', $$select (api.svc_store_inbound_events('[{"id":"eeeeeeee-eeee-4eee-8eee-000000000077","provider":"whatsapp","event_id":"","kind":"message","payload_enc":"00"}]'::jsonb))::text$$), 'error:23514', 'an event with no id is refused');
select is(jsonb_array_length(api.svc_claim_inbound(10)::jsonb), 3, 'all three pending events come back');
select is((select max(attempts) from app.inbound_events), 1, 'a claim counts an attempt');
select is(jsonb_array_length(api.svc_claim_inbound(2)::jsonb), 2, 'a claim of two returns two');
select is((select max(attempts) from app.inbound_events), 2, 'and the next claim counts another');

-- ---- B. applying a message ---------------------------------------------------------------------------------------------

select is((pg_temp.apply(1, 1, 'whatsapp', 'wamid.AAA', 'known-1', timestamptz '2027-01-10 10:00+00', timestamptz '2027-01-10 10:00:05+00') ->> 'status'), 'applied', 'a message from a number one profile holds is applied');
select is((select account_holder_id from app.conversations where phone_bidx = 'known-1'), '55555555-5555-4555-8555-000000000001'::uuid, 'its thread belongs to the account holder');
select is((select hold_until from app.conversations where phone_bidx = 'known-1'), null, 'and has no hold');
select is((select lead_id::text || '|' || direction || '|' || kind || '|' || (conversation_id is not null)::text from app.interactions where provider_message_id = 'wamid.AAA'), '77777777-7777-4777-8777-000000000001|inbound|whatsapp|true', 'one interaction, on the profile that holds the number');
select is((select unread_count from app.conversations where phone_bidx = 'known-1'), 1, 'one unread');
select is((select processed_at from app.inbound_events where id = 'eeeeeeee-eeee-4eee-8eee-000000000001'), timestamptz '2027-01-10 10:00:05+00', 'the event is marked processed on the clock it was given');
select is((pg_temp.apply(1, 1, 'whatsapp', 'wamid.AAA', 'known-1', timestamptz '2027-01-10 10:00+00', timestamptz '2027-01-10 10:01+00') ->> 'status'), 'duplicate', 'the same event applied again is a duplicate');
select is((select count(*) from app.interactions where provider_message_id = 'wamid.AAA'), 1::bigint, 'still one interaction');
select is((select unread_count from app.conversations where phone_bidx = 'known-1'), 1, 'and still one unread');
insert into app.inbound_events (id, tenant_id, provider, event_id, kind, phone_bidx, payload_enc) values ('eeeeeeee-eeee-4eee-8eee-000000000004', '11111111-1111-4111-8111-000000000001', 'whatsapp', 'redelivery-1', 'message', 'known-1', decode('00', 'hex'));
select is((pg_temp.apply(4, 1, 'whatsapp', 'wamid.AAA', 'known-1', timestamptz '2027-01-10 10:00+00', timestamptz '2027-01-10 10:02+00') ->> 'status'), 'duplicate', 'the provider''s own message id is the second lock: a redelivery under a new event id is a duplicate');
select is((select count(*) from app.interactions where provider_message_id = 'wamid.AAA'), 1::bigint, 'and still one interaction');
select is((select unread_count from app.conversations where phone_bidx = 'known-1'), 1, 'and still one unread');
select is((select processed_at from app.inbound_events where id = 'eeeeeeee-eeee-4eee-8eee-000000000004') is not null, true, 'the redelivered event is closed as processed');
select is((select last_inbound_at from app.conversations where phone_bidx = 'known-1'), timestamptz '2027-01-10 10:00+00', 'the service window runs from the message time');
-- A thread that exists under another id than the caller guessed: nothing is written, the caller is told the id to bind to.
insert into app.inbound_events (id, tenant_id, provider, event_id, kind, phone_bidx, payload_enc) values ('eeeeeeee-eeee-4eee-8eee-000000000008', '11111111-1111-4111-8111-000000000001', 'whatsapp', 'wamid.EEE', 'message', 'known-1', decode('00', 'hex'));
select is((pg_temp.apply(8, 9, 'whatsapp', 'wamid.EEE', 'known-1', timestamptz '2027-01-10 10:30+00', timestamptz '2027-01-10 10:30:05+00') ->> 'conversation_id'), 'cccccccc-cccc-4ccc-8ccc-000000000001', 'a message for a thread that exists under another id is answered with that id');
select is((select count(*) from app.interactions where provider_message_id = 'wamid.EEE'), 0::bigint, 'and nothing was written');
select is((select processed_at from app.inbound_events where id = 'eeeeeeee-eeee-4eee-8eee-000000000008'), null, 'the event stays open');
select is((pg_temp.apply(8, 1, 'whatsapp', 'wamid.EEE', 'known-1', timestamptz '2027-01-10 10:30+00', timestamptz '2027-01-10 10:30:05+00') ->> 'status'), 'applied', 'sent again with the right id it is applied');
select is((select unread_count from app.conversations where phone_bidx = 'known-1'), 2, 'and counted');

-- A number two profiles hold is not attached to either.
insert into app.inbound_events (id, tenant_id, provider, event_id, kind, phone_bidx, payload_enc) values ('eeeeeeee-eeee-4eee-8eee-000000000007', '11111111-1111-4111-8111-000000000001', 'whatsapp', 'wamid.CCC', 'message', 'shared-1', decode('00', 'hex'));
select is((pg_temp.apply(7, 3, 'whatsapp', 'wamid.CCC', 'shared-1', timestamptz '2027-01-10 11:00+00', timestamptz '2027-01-10 11:00:05+00') ->> 'status'), 'applied', 'a message from a number two profiles hold is applied');
select is((select lead_id from app.interactions where provider_message_id = 'wamid.CCC'), null, 'but not attached to either profile: staff pick one');
select is((select hold_until from app.conversations where phone_bidx = 'shared-1'), null, 'and it is not an unknown sender');
select is((select count(*) from app.message_sends), 0::bigint, 'no reply goes to a number we know');

-- ---- C. an unknown sender ------------------------------------------------------------------------------------------------

select is((pg_temp.apply(2, 2, 'whatsapp', 'wamid.BBB', 'unknown-1', timestamptz '2027-01-10 12:00+00', timestamptz '2027-01-10 12:00:05+00') ->> 'unknown'), 'true', 'a message from a number no profile holds is from an unknown sender');
select is((select (hold_until - first_inbound_at)::text from app.conversations where phone_bidx = 'unknown-1'), '7 days', 'its text is held for seven days');
select is((select account_holder_id from app.conversations where phone_bidx = 'unknown-1'), null, 'and it belongs to no account holder');
select is((select lead_id from app.interactions where provider_message_id = 'wamid.BBB'), null, 'the interaction belongs to the conversation alone');
select is((select count(*) || '|' || min(status) || '|' || min(purpose) from app.message_sends where conversation_id = 'cccccccc-cccc-4ccc-8ccc-000000000002'), '1|queued|service_reply', 'one reply is queued, as a service reply');
select is((select auto_reply_at from app.conversations where phone_bidx = 'unknown-1'), timestamptz '2027-01-10 12:00:05+00', 'and the conversation remembers it');
insert into app.inbound_events (id, tenant_id, provider, event_id, kind, phone_bidx, payload_enc) values ('eeeeeeee-eeee-4eee-8eee-000000000010', '11111111-1111-4111-8111-000000000001', 'whatsapp', 'wamid.DDD', 'message', 'unknown-1', decode('00', 'hex'));
select is((pg_temp.apply(10, 2, 'whatsapp', 'wamid.DDD', 'unknown-1', timestamptz '2027-01-10 12:30+00', timestamptz '2027-01-10 12:30:05+00') ->> 'reply_queued'), 'false', 'a second message from the same number gets no second reply');
select is((select count(*) from app.message_sends where conversation_id = 'cccccccc-cccc-4ccc-8ccc-000000000002'), 1::bigint, 'one reply, ever');
select is((select unread_count from app.conversations where phone_bidx = 'unknown-1'), 2, 'both messages are kept and unread');

-- No reply template configured for SMS: nothing is queued and the reply stays possible.
insert into app.inbound_events (id, tenant_id, provider, event_id, kind, phone_bidx, payload_enc) values ('eeeeeeee-eeee-4eee-8eee-000000000011', '11111111-1111-4111-8111-000000000001', 'sms', 'sms-1', 'message', 'unknown-2', decode('00', 'hex'));
select is((pg_temp.apply(11, 5, 'sms', 'sms-1', 'unknown-2', timestamptz '2027-01-10 13:00+00', timestamptz '2027-01-10 13:00:05+00') ->> 'reply_queued'), 'false', 'with no reply template for the channel, nothing is queued');
select is((select auto_reply_at from app.conversations where phone_bidx = 'unknown-2'), null, 'and the one reply is still owed');

-- ---- D. the hold ends -----------------------------------------------------------------------------------------------------

-- One of the two unknown senders completes an enquiry on day 3: their number now belongs to a profile.
insert into app.leads (id, tenant_id, enquiry_ref, first_name, phone_bidx, phone_masked, dob_declared) values
  ('77777777-7777-4777-8777-000000000009', '11111111-1111-4111-8111-000000000001', 'NA-27-MI0009', 'Esha', 'unknown-2', '98xxxxxx09', '2000-01-01');
select is((api.svc_purge_unknown_senders(timestamptz '2027-01-13 09:00+00')::jsonb ->> 'adopted'), '1', 'a conversation whose number a profile now holds is adopted, even before the seven days');
select is((select hold_until from app.conversations where phone_bidx = 'unknown-2'), null, 'its hold ends');
select is((select lead_id from app.interactions where provider_message_id = 'sms-1'), '77777777-7777-4777-8777-000000000009'::uuid, 'and its text moves to the profile');
select is((api.svc_purge_unknown_senders(timestamptz '2027-01-17 11:59+00')::jsonb ->> 'purged'), '0', 'six days and 23 hours in, nothing is purged');
select is((select body_enc is not null from app.interactions where provider_message_id = 'wamid.BBB'), true, 'the text is still there');
select is((api.svc_purge_unknown_senders(timestamptz '2027-01-17 12:00+00')::jsonb ->> 'purged'), '1', 'seven days after the first message, the other conversation is purged');
select is((select count(*) from app.interactions where conversation_id = 'cccccccc-cccc-4ccc-8ccc-000000000002' and body_enc is not null), 0::bigint, 'the held text is gone');
select is((select count(*) from app.interactions where conversation_id = 'cccccccc-cccc-4ccc-8ccc-000000000002'), 2::bigint, 'the lines stay as a record that a message came');
select is((select count(*) from app.inbound_events where phone_bidx = 'unknown-1' and octet_length(payload_enc) > 0), 0::bigint, 'and so is the raw event');
select is((select text_purged_at is not null and octet_length(phone_enc) = 0 and unread_count = 0 from app.conversations where phone_bidx = 'unknown-1'), true, 'the number is dropped with it: no one can contact them');
select is((select body_enc is not null from app.interactions where provider_message_id = 'sms-1'), true, 'the adopted conversation keeps its text');
select is((api.svc_purge_unknown_senders(timestamptz '2027-01-17 12:05+00')::jsonb ->> 'purged'), '0', 'a second run purges nothing more');

-- An event the worker closes with a code (a number that is not an Indian mobile) or never manages to apply keeps no payload past the
-- seven days: the payload holds a number and a text, and no profile or conversation points at it to purge it with.
insert into app.inbound_events (id, tenant_id, provider, event_id, kind, phone_bidx, payload_enc) values
  ('eeeeeeee-eeee-4eee-8eee-000000000020', '11111111-1111-4111-8111-000000000001', 'whatsapp', 'landline-1', 'message', null, decode('0a0b', 'hex')),
  ('eeeeeeee-eeee-4eee-8eee-000000000021', '11111111-1111-4111-8111-000000000001', 'whatsapp', 'applied-1', 'message', 'known-1', decode('0a0b', 'hex'));
insert into app.inbound_events (id, tenant_id, provider, event_id, kind, phone_bidx, payload_enc, received_at) values
  ('eeeeeeee-eeee-4eee-8eee-000000000022', '11111111-1111-4111-8111-000000000001', 'whatsapp', 'stale-1', 'message', null, decode('0a0b', 'hex'), timestamptz '2027-01-01 00:00+00'),
  ('eeeeeeee-eeee-4eee-8eee-000000000023', '11111111-1111-4111-8111-000000000001', 'whatsapp', 'recent-1', 'message', null, decode('0a0b', 'hex'), timestamptz '2027-01-16 00:00+00');
select is((api.svc_finish_event('eeeeeeee-eeee-4eee-8eee-000000000020', 'bad_number', timestamptz '2027-01-17 12:06+00')::jsonb ->> 'finished'), 'true', 'an event is closed with a code');
select is((select octet_length(payload_enc) from app.inbound_events where id = 'eeeeeeee-eeee-4eee-8eee-000000000020'), 0, 'and keeps no payload');
select is((api.svc_finish_event('eeeeeeee-eeee-4eee-8eee-000000000021', null, timestamptz '2027-01-17 12:06+00')::jsonb ->> 'finished'), 'true', 'an event applied without trouble is closed with no code');
select is((select octet_length(payload_enc) from app.inbound_events where id = 'eeeeeeee-eeee-4eee-8eee-000000000021'), 2, 'and keeps its payload, as it did');
select is((api.svc_purge_unknown_senders(timestamptz '2027-01-17 12:10+00')::jsonb ->> 'purged'), '0', 'the purge has no conversation left to drop');
select is((select octet_length(payload_enc) from app.inbound_events where id = 'eeeeeeee-eeee-4eee-8eee-000000000022'), 0, 'an event still unprocessed after seven days loses its payload');
select is((select octet_length(payload_enc) from app.inbound_events where id = 'eeeeeeee-eeee-4eee-8eee-000000000023'), 2, 'one received a day ago keeps it, so it can still be applied');

-- ---- E. who may call --------------------------------------------------------------------------------------------------------

select is(pg_temp.val('anon', $$select (api.svc_store_inbound_events('[]'::jsonb))::text$$), 'error:42501', 'a visitor cannot store events');
select is(pg_temp.val('authenticated', $$select (api.svc_store_inbound_events('[]'::jsonb))::text$$), 'error:42501', 'nor can a signed-in user');
select is(pg_temp.val('authenticated', $$select (api.svc_purge_unknown_senders())::text$$), 'error:42501', 'nor purge');
select is(pg_temp.val('service_role', $$select (api.svc_store_inbound_events('[]'::jsonb))::text$$), '{"stored": 0, "duplicates": 0}', 'the service role can');

select * from finish();
rollback;
