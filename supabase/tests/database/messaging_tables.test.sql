-- R1-M10: what the messaging tables refuse on their own (the policies are in the generated matrix, the guards in send_guards).
--   A. templates: a body's variables match its count, a promotional SMS is marketing, a template carries only its channel's
--      fields, the consent it needs fits its category, registered means what the provider needs.
--   B. interactions: a message may have no profile only when it has a conversation; delivery status only on a message; a
--      provider message id is unique per channel.
--   C. conversations: an unknown sender has a hold date, a thread that belongs to an account holder has none.
--   D. message_sends: a template or free text, never both, never free text outside WhatsApp; a cancelled send says why.
--   E. the consent ledger remembers the number and address a consent was given for, and a caller cannot choose them.
begin;
select plan(53);

insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
insert into app.leads (id, tenant_id, enquiry_ref, phone_bidx, phone_masked, email_bidx, email_masked, dob_declared) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'NA-27-MT0001', 'phone-bidx-1', '98xxxxxx01', 'email-bidx-1', 'a***@g***.com', '2000-01-01');

-- ---- A. templates -----------------------------------------------------------------------------------------------------

select is(app.template_var_count('sms', 'Dear {#var#}, your code is {#var#}.'), 2, 'an SMS body counts its {#var#} placeholders');
select is(app.template_var_count('sms', 'No variables here'), 0, 'an SMS body with none counts zero');
select is(app.template_var_count('sms', 'Hi {{1}}'), null, 'an SMS body may not use WhatsApp style placeholders');
select is(app.template_var_count('whatsapp', 'Hi {{1}}, see {{2}}. Again {{1}}.'), 2, 'a WhatsApp body counts its numbered placeholders once each');
select is(app.template_var_count('whatsapp', 'Hi {{1}} and {{3}}'), null, 'a body that skips {{2}} is refused');
select is(app.template_var_count('whatsapp', 'Hi {#var#}'), null, 'a WhatsApp body may not use DLT placeholders');
select is(app.template_var_count('email', 'Plain text'), 0, 'an email body with no placeholder counts zero');

create function pg_temp.tpl(p_cols jsonb) returns text language plpgsql as $fn$
declare v jsonb := jsonb_build_object(
    'id', gen_random_uuid(), 'active', true, 'created_at', now(), 'updated_at', now(),
    'tenant_id', '11111111-1111-4111-8111-000000000001', 'code', 'tpl_' || replace(gen_random_uuid()::text, '-', ''), 'name', 'T', 'channel', 'whatsapp', 'language', 'en',
    'category', 'utility', 'body', 'Hi {{1}}', 'variable_count', 1, 'consent_purpose', 'counselling_contact', 'wa_template_name', 'hello', 'wa_approval_status', 'approved') || p_cols;
begin
  insert into app.templates select * from jsonb_populate_record(null::app.templates, v);
  return 'ok';
exception when others then
  return 'error:' || sqlstate;
end $fn$;

select is(pg_temp.tpl('{}'), 'ok', 'a valid WhatsApp utility template is accepted');
select is(pg_temp.tpl('{"variable_count": 2}'), 'error:23514', 'a variable count that is not the body''s is refused');
select is(pg_temp.tpl('{"body": "Hi {{1}} {{3}}", "variable_count": 3}'), 'error:23514', 'a body with a gap in its placeholders is refused');
select is(pg_temp.tpl('{"channel": "sms", "category": "utility", "body": "Dear {#var#}", "dlt_template_id": "1107170000000000001", "dlt_header": "NEWAGE", "dlt_category": "service_implicit", "wa_template_name": null, "wa_approval_status": null, "variable_count": 1}'), 'ok', 'a registered SMS service template is accepted');
select is(pg_temp.tpl('{"channel": "sms", "category": "marketing", "consent_purpose": "marketing_sms", "body": "Offer", "variable_count": 0, "dlt_template_id": "1107170000000000002", "dlt_header": "NEWAGE", "dlt_category": "service_implicit", "wa_template_name": null, "wa_approval_status": null}'), 'error:23514', 'a marketing SMS cannot be registered as a service SMS');
select is(pg_temp.tpl('{"channel": "sms", "category": "utility", "body": "Dear {#var#}", "dlt_template_id": "1107170000000000003", "dlt_header": "NEWAGE", "dlt_category": "promotional", "wa_template_name": null, "wa_approval_status": null, "variable_count": 1}'), 'error:23514', 'nor a service SMS as a promotional one');
select is(pg_temp.tpl('{"channel": "sms", "category": "utility", "body": "Dear {#var#}", "variable_count": 1, "wa_template_name": null, "wa_approval_status": null}'), 'ok', 'an SMS template with no DLT fields yet is saved as a draft');
select is(pg_temp.tpl('{"channel": "sms", "category": "utility", "body": "Dear {#var#}", "variable_count": 1}'), 'error:23514', 'an SMS template cannot carry a WhatsApp template name');
select is(pg_temp.tpl('{"dlt_header": "NEWAGE"}'), 'error:23514', 'a WhatsApp template cannot carry DLT fields');
select is(pg_temp.tpl('{"wa_approval_status": null}'), 'error:23514', 'a WhatsApp template always has an approval status');
select is(pg_temp.tpl('{"channel": "email", "wa_template_name": null, "wa_approval_status": null}'), 'error:23514', 'an email template needs a subject');
select is(pg_temp.tpl('{"channel": "email", "subject": "Hello", "wa_template_name": null, "wa_approval_status": null}'), 'ok', 'an email template with a subject is accepted');
select is(pg_temp.tpl('{"category": "marketing", "consent_purpose": "counselling_contact"}'), 'error:23514', 'a marketing template needs its channel''s marketing consent');
select is(pg_temp.tpl('{"category": "marketing", "consent_purpose": "marketing_email"}'), 'error:23514', 'and not another channel''s');
select is(pg_temp.tpl('{"category": "marketing", "consent_purpose": "marketing_whatsapp"}'), 'ok', 'a marketing WhatsApp template with the WhatsApp marketing consent is accepted');
select is(pg_temp.tpl('{"consent_purpose": "marketing_whatsapp"}'), 'error:23514', 'a utility template cannot be sent under a marketing consent');
select is(pg_temp.tpl('{"consent_purpose": "sharing_with_partner"}'), 'error:23514', 'a template cannot rely on a consent that has nothing to do with messaging');
select is(pg_temp.tpl('{"dlt_template_id": null, "channel": "sms", "category": "utility", "body": "Hi", "variable_count": 0, "wa_template_name": null, "wa_approval_status": null, "dlt_category": "transactional", "dlt_header": "NEWAGE", "code": "dup_a"}'), 'ok', 'a registered-looking SMS missing its template id is saved');
select is(
  (select app.template_registered(t) from app.templates t where t.code = 'dup_a'),
  false, 'but it is not registered: the DLT template id is missing'
);
select is(
  (select bool_and(app.template_registered(t)) from app.templates t where t.channel = 'sms' and t.dlt_template_id is not null and t.dlt_header is not null and t.dlt_category is not null),
  true, 'an SMS template with the id, the header and the class is registered'
);
select is(pg_temp.tpl('{"wa_approval_status": "submitted", "code": "wa_pending"}'), 'ok', 'a WhatsApp template waiting for approval is saved');
select is(
  (select app.template_registered(t) from app.templates t where t.code = 'wa_pending'),
  false, 'and is not registered until Meta approves it'
);
select is((select app.template_registered(t) from app.templates t where t.channel = 'email' limit 1), true, 'an email template needs no registration');
select is(pg_temp.tpl('{"code": "sys_one", "system_use": "unknown_sender_reply", "body": "Hello", "variable_count": 0}'), 'ok', 'a template can be marked as the unknown sender reply');
select is(pg_temp.tpl('{"code": "sys_two", "system_use": "unknown_sender_reply", "body": "Hello", "variable_count": 0}'), 'error:23505', 'but only one active template per channel and language holds that use');
select is(pg_temp.tpl('{"code": "sys_var", "system_use": "unknown_sender_reply", "language": "hi"}'), 'error:23514', 'the reply to an unknown sender takes no variable');
select is(pg_temp.tpl('{"code": "sys_otp", "category": "authentication", "system_use": "otp_fallback"}'), 'ok', 'the code fallback is an authentication template with one variable');
select is(pg_temp.tpl('{"code": "sys_otp2", "category": "authentication", "system_use": "otp_fallback", "body": "Code", "variable_count": 0, "language": "hi"}'), 'error:23514', 'and without the variable it is refused');
select is(pg_temp.tpl('{"code": "sys_mkt", "category": "marketing", "consent_purpose": "marketing_whatsapp", "system_use": "otp_fallback"}'), 'error:23514', 'a marketing template cannot be a system template');

-- ---- B. interactions ----------------------------------------------------------------------------------------------------

insert into app.conversations (id, tenant_id, channel, phone_bidx, phone_masked, phone_enc, first_inbound_at, last_inbound_at, hold_until) values
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000071', '11111111-1111-4111-8111-000000000001', 'whatsapp', 'conv-bidx-1', '98xxxxxx51', decode('0506', 'hex'), now(), now(), now() + interval '7 days');
select throws_ok($$ insert into app.interactions (tenant_id, kind) values ('11111111-1111-4111-8111-000000000001', 'note') $$, '23514', null, 'a timeline line with no profile and no conversation is refused');
select throws_ok($$ insert into app.interactions (tenant_id, conversation_id, kind) values ('11111111-1111-4111-8111-000000000001', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000071', 'note') $$, '23514', null, 'a note cannot hang off a conversation alone');
select lives_ok($$ insert into app.interactions (tenant_id, conversation_id, kind, direction, provider_message_id, delivery_status) values ('11111111-1111-4111-8111-000000000001', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000071', 'whatsapp', 'inbound', 'wamid-1', 'read') $$, 'a WhatsApp message from a number with no profile belongs to its conversation');
select throws_ok($$ insert into app.interactions (tenant_id, lead_id, kind, direction, provider_message_id) values ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'whatsapp', 'inbound', 'wamid-1') $$, '23505', null, 'a provider message id is unique per channel');
select lives_ok($$ insert into app.interactions (tenant_id, lead_id, kind, direction, provider_message_id) values ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'sms', 'inbound', 'wamid-1') $$, 'the same id on another channel is another message');
select throws_ok($$ insert into app.interactions (tenant_id, lead_id, kind, delivery_status) values ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'call', 'sent') $$, '23514', null, 'a call has no delivery status');

-- ---- C. conversations -------------------------------------------------------------------------------------------------

insert into auth.users (id, email) values ('55555555-5555-4555-8555-000000000001', 'holder@mt.invalid');
insert into app.account_holders (id, tenant_id, kind) values ('55555555-5555-4555-8555-000000000001', '11111111-1111-4111-8111-000000000001', 'self');
select throws_ok($$ insert into app.conversations (tenant_id, channel, phone_bidx, phone_masked, phone_enc, first_inbound_at, last_inbound_at, hold_until, account_holder_id) values ('11111111-1111-4111-8111-000000000001', 'sms', 'x1', '98xxxxxx52', decode('01', 'hex'), now(), now(), now(), '55555555-5555-4555-8555-000000000001') $$, '23514', null, 'a held conversation has no account holder: the hold ends when one exists');
select throws_ok($$ insert into app.conversations (tenant_id, channel, phone_bidx, phone_masked, phone_enc, first_inbound_at, last_inbound_at, hold_until) values ('11111111-1111-4111-8111-000000000001', 'sms', 'x2', '9812345652', decode('01', 'hex'), now(), now(), now()) $$, '23514', null, 'a conversation holds only the masked number');
select throws_ok($$ insert into app.conversations (tenant_id, channel, phone_bidx, phone_masked, phone_enc, first_inbound_at, last_inbound_at, hold_until) values ('11111111-1111-4111-8111-000000000001', 'whatsapp', 'conv-bidx-1', '98xxxxxx51', decode('01', 'hex'), now(), now(), now()) $$, '23505', null, 'one thread per number and channel');

-- ---- D. message_sends -------------------------------------------------------------------------------------------------

select throws_ok($$ insert into app.message_sends (tenant_id, lead_id, channel, purpose, dest_bidx) values ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'whatsapp', 'counselling_contact', 'd') $$, '23514', null, 'a send names a template or free text');
select throws_ok($$ insert into app.message_sends (tenant_id, lead_id, channel, free_text_enc, template_id, purpose, dest_bidx) select tenant_id, '77777777-7777-4777-8777-000000000001', 'whatsapp', decode('01', 'hex'), id, 'service_reply', 'd' from app.templates limit 1 $$, '23514', null, 'but not both');
select throws_ok($$ insert into app.message_sends (tenant_id, lead_id, channel, free_text_enc, purpose, dest_bidx) values ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'sms', decode('01', 'hex'), 'service_reply', 'd') $$, '23514', null, 'free text is for WhatsApp only');
select throws_ok($$ insert into app.message_sends (tenant_id, lead_id, channel, free_text_enc, purpose, dest_bidx, status) values ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'whatsapp', decode('01', 'hex'), 'service_reply', 'd', 'cancelled') $$, '23514', null, 'a cancelled send says why');

-- ---- E. the consent ledger remembers the contact -----------------------------------------------------------------------

insert into app.consent_notices (id, tenant_id, version, language, body) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000001', '11111111-1111-4111-8111-000000000001', 1, 'en',
   '{"title":"t","intro":"i","withdrawal":"w","fields":[{"key":"name","label":"Name"}],"purposes":[{"purpose":"counselling_contact","label":"l","detail":"d","required":true},{"purpose":"marketing_whatsapp","label":"l","detail":"d","required":false},{"purpose":"marketing_email","label":"l","detail":"d","required":false}]}');
insert into app.consents (tenant_id, lead_id, purpose, given_at, notice_id, channel, phone_bidx, email_bidx) values
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'counselling_contact', now(), 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'staff', 'forged-phone', 'forged-email'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'marketing_whatsapp', now(), 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'staff', null, null),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'marketing_email', now(), 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'staff', null, null);
select is((select phone_bidx || '|' || email_bidx from app.consents where purpose = 'counselling_contact'), 'phone-bidx-1|email-bidx-1', 'a consent for the contact records the number and the address the profile holds, whatever the caller wrote');
select is((select phone_bidx || '|' || coalesce(email_bidx, 'none') from app.consents where purpose = 'marketing_whatsapp'), 'phone-bidx-1|none', 'a WhatsApp marketing consent binds the number only');
select is((select coalesce(phone_bidx, 'none') || '|' || email_bidx from app.consents where purpose = 'marketing_email'), 'none|email-bidx-1', 'an email marketing consent binds the address only');
update app.leads set phone_bidx = 'phone-bidx-2' where id = '77777777-7777-4777-8777-000000000001';
select is((select phone_bidx from app.consents where purpose = 'marketing_whatsapp'), 'phone-bidx-1', 'a number changed later does not move the consent to the new number');

select * from finish();
rollback;
