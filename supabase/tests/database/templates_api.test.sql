-- R1-M10: the templates a CRM administrator enters (the Templates and DLT manager is R3-M3), and what staff read of them.
--   A. api.save_template: who may, what is derived (variable count, consent purpose), what is refused and why
--   B. api.list_templates: every staff member reads, a visitor does not
--   C. the timeline carries a message's delivery state and the template it came from
begin;
select plan(58);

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
  ('44444444-4444-4444-8444-000000000002', 'adm@ta.invalid'), ('44444444-4444-4444-8444-000000000003', 'cns@ta.invalid'), ('44444444-4444-4444-8444-000000000004', 'cnsb@ta.invalid');
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
insert into app.teams (id, tenant_id, name) values
  ('22222222-2222-4222-8222-000000000001', '11111111-1111-4111-8111-000000000001', 'Team A'),
  ('22222222-2222-4222-8222-000000000002', '11111111-1111-4111-8111-000000000001', 'Team B');
insert into app.staff_users (id, tenant_id, name) values
  ('44444444-4444-4444-8444-000000000002', '11111111-1111-4111-8111-000000000001', 'Adm'),
  ('44444444-4444-4444-8444-000000000003', '11111111-1111-4111-8111-000000000001', 'Cns'),
  ('44444444-4444-4444-8444-000000000004', '11111111-1111-4111-8111-000000000001', 'Cns B');
insert into app.memberships (tenant_id, staff_user_id, role_id, team_id)
select '11111111-1111-4111-8111-000000000001', v.sid::uuid, (select id from app.roles where code = v.role), v.team::uuid
from (values
  ('44444444-4444-4444-8444-000000000002', 'ADM', null),
  ('44444444-4444-4444-8444-000000000003', 'CNS', '22222222-2222-4222-8222-000000000001'),
  ('44444444-4444-4444-8444-000000000004', 'CNS', '22222222-2222-4222-8222-000000000002')
) as v(sid, role, team);

create function pg_temp.save(p_sub text, p_aal text, p_id text, p_fields jsonb) returns text language sql as $fn$
  select pg_temp.val(p_sub::uuid, p_aal, format($$select (api.save_template(%L::uuid, %L::jsonb))::text$$, p_id, p_fields::text))
$fn$;

-- ---- A. save ------------------------------------------------------------------------------------------------------------------

select is(pg_temp.save('44444444-4444-4444-8444-000000000002', 'aal2', null, '{"code":"wa_update","name":"Update","channel":"whatsapp","language":"en","category":"utility","body":"Ref {{ref}} Hi {{1}}, your {{2}} is ready.","wa_template_name":"wa_update","wa_approval_status":"submitted"}')::jsonb ->> 'saved', 'true', 'the administrator saves a WhatsApp utility template');
select is((select variable_count || '|' || consent_purpose || '|' || wa_approval_status || '|' || active::text from app.templates where code = 'wa_update'), '2|counselling_contact|submitted|true', 'the variable count is read from the body and a utility template relies on the contact consent');
select is(pg_temp.save('44444444-4444-4444-8444-000000000002', 'aal2', null, '{"code":"sms_open","name":"Open day","channel":"sms","language":"en","category":"marketing","body":"Ref {{ref}} Open day on {#var#}. Stop these: {{withdraw}}","dlt_template_id":"1107170000000000001","dlt_header":"NEWAGE","dlt_category":"promotional"}')::jsonb ->> 'saved', 'true', 'and a promotional SMS with its DLT registration');
select is((select consent_purpose || '|' || variable_count from app.templates where code = 'sms_open'), 'marketing_sms|1', 'a marketing template relies on the marketing consent of its own channel');
select is(pg_temp.save('44444444-4444-4444-8444-000000000002', 'aal2', null, '{"code":"mail_one","name":"Mail","channel":"email","language":"hi","category":"utility","subject":"Your application","body":"Ref {{ref}} Dear {{1}}"}')::jsonb ->> 'saved', 'true', 'and an email template');
select is((select count(*) from app.audit_log where table_name = 'templates' and action = 'insert'), 7::bigint, 'four seeded templates and three saves are audited');

select is(pg_temp.save('44444444-4444-4444-8444-000000000003', 'aal2', null, '{"code":"x","name":"X","channel":"whatsapp","language":"en","category":"utility","body":"Ref {{ref}} Hi","wa_template_name":"x","wa_approval_status":"draft"}')::jsonb ->> 'code', 'no_access', 'a counsellor cannot save a template');
select is(pg_temp.save('44444444-4444-4444-8444-000000000002', 'aal1', null, '{"code":"x","name":"X","channel":"whatsapp","language":"en","category":"utility","body":"Ref {{ref}} Hi","wa_template_name":"x","wa_approval_status":"draft"}')::jsonb ->> 'code', 'mfa_required', 'nor the administrator without the second factor');
select is((select count(*) from app.audit_log where action = 'access_denied' and table_name = 'templates'), 2::bigint, 'both refusals are audited');
select is(pg_temp.val(null, null, $$select (api.save_template(null, '{}'::jsonb))::text$$, 'anon'), 'error:42501', 'a visitor cannot call it');
select is(pg_temp.save('44444444-4444-4444-8444-000000000002', 'aal2', null, '{"code":"gap","name":"Gap","channel":"whatsapp","language":"en","category":"utility","body":"Ref {{ref}} Hi {{1}} and {{3}}","wa_template_name":"gap","wa_approval_status":"draft"}')::jsonb ->> 'code', 'bad_variables', 'a body that skips a placeholder is refused');
select is(pg_temp.save('44444444-4444-4444-8444-000000000002', 'aal2', null, '{"code":"wa_update","name":"Dup","channel":"whatsapp","language":"en","category":"utility","body":"Ref {{ref}} Hi","wa_template_name":"dup","wa_approval_status":"draft"}')::jsonb ->> 'code', 'duplicate', 'the same code in the same language is refused');
select is(pg_temp.save('44444444-4444-4444-8444-000000000002', 'aal2', null, '{"code":"promo_wrong","name":"Wrong","channel":"sms","language":"en","category":"marketing","body":"Ref {{ref}} Offer {{withdraw}}","dlt_template_id":"1107170000000000002","dlt_header":"NEWAGE","dlt_category":"service_implicit"}')::jsonb ->> 'constraint', 'templates_dlt_class', 'a marketing SMS registered as a service SMS is refused, naming the rule');
select is(pg_temp.save('44444444-4444-4444-8444-000000000002', 'aal2', null, '{"code":"bad code","name":"Bad","channel":"whatsapp","language":"en","category":"utility","body":"Ref {{ref}} Hi","wa_template_name":"x","wa_approval_status":"draft"}')::jsonb ->> 'saved', 'false', 'a code with a space is refused');
select is(pg_temp.save('44444444-4444-4444-8444-000000000002', 'aal2', null, '{"code":"nochan","name":"N","channel":"fax","language":"en","category":"utility","body":"Ref {{ref}} Hi"}')::jsonb ->> 'saved', 'false', 'an unknown channel is refused');
select is(pg_temp.save('44444444-4444-4444-8444-000000000002', 'aal2', null, '[1]')::jsonb ->> 'code', 'bad_request', 'a body that is not an object is refused');
select is((select count(*) from app.templates), 7::bigint, 'none of the refused saves left a row');
-- The withdraw link in the footer (R1-M12, C-1): a slot in the registered text like the reference, required in every marketing text and in no other.
select is(pg_temp.save('44444444-4444-4444-8444-000000000002', 'aal2', null, '{"code":"mail_offer","name":"Offer","channel":"email","language":"en","category":"marketing","subject":"An offer","body":"Ref {{ref}} Offers for {{1}}"}')::jsonb ->> 'code', 'needs_withdraw_link', 'a marketing text with no place for the withdraw link is refused, and says so');
select is(pg_temp.save('44444444-4444-4444-8444-000000000002', 'aal2', null, '{"code":"mail_plain","name":"Plain","channel":"email","language":"en","category":"utility","subject":"Your file","body":"Ref {{ref}} Dear {{1}} {{withdraw}}"}')::jsonb ->> 'code', 'withdraw_link_not_allowed', 'a text that is not marketing may not carry the link: it could not do what it says');
select is(pg_temp.save('44444444-4444-4444-8444-000000000002', 'aal2', null, '{"code":"mail_offer","name":"Offer","channel":"email","language":"en","category":"marketing","subject":"An offer","body":"Ref {{ref}} Offers for {{1}}. Stop these: {{withdraw}}"}')::jsonb ->> 'saved', 'true', 'with the slot a marketing text is saved');
select is((select variable_count || '|' || consent_purpose from app.templates where code = 'mail_offer'), '1|marketing_email', 'and the slot is not counted as a variable, like the reference');
select is((select variable_count from app.templates where code = 'sms_open'), 1, 'in an SMS too: one value, two slots, a count of one');
delete from app.templates where code = 'mail_offer';

-- Edit: the approval arrives, the text is corrected; the identity does not change.
select is(pg_temp.save('44444444-4444-4444-8444-000000000002', 'aal2', (select id::text from app.templates where code = 'wa_update'), '{"code":"wa_update","name":"Update v2","channel":"whatsapp","language":"en","category":"utility","body":"Ref {{ref}} Hi {{1}}, your {{2}} is ready.","wa_template_name":"wa_update","wa_approval_status":"approved"}')::jsonb ->> 'saved', 'true', 'the administrator marks it approved');
select is((select wa_approval_status || '|' || name from app.templates where code = 'wa_update'), 'approved|Update v2', 'the row changed');
select is(app.template_registered((select t from app.templates t where code = 'wa_update')), true, 'and it is registered now');
select is(pg_temp.save('44444444-4444-4444-8444-000000000002', 'aal2', (select id::text from app.templates where code = 'wa_update'), '{"code":"renamed","name":"Update","channel":"whatsapp","language":"en","category":"utility","body":"Ref {{ref}} Hi","wa_template_name":"wa_update","wa_approval_status":"approved"}')::jsonb ->> 'code', 'bad_change', 'a template''s code, channel and language do not change: sends and timelines point at it');
select is(pg_temp.save('44444444-4444-4444-8444-000000000002', 'aal2', (select id::text from app.templates where code = 'wa_update'), '{"code":"wa_update","name":"Update v2","channel":"whatsapp","language":"en","category":"utility","body":"Ref {{ref}} Hi {{1}}, your {{2}} is ready.","wa_template_name":"wa_update","wa_approval_status":"approved","active":false}')::jsonb ->> 'saved', 'true', 'it is switched off, never deleted');
select is((select active from app.templates where code = 'wa_update'), false, 'and it is off');
select is(pg_temp.save('44444444-4444-4444-8444-000000000002', 'aal2', '99999999-9999-4999-8999-999999999999', '{"code":"wa_update","name":"x","channel":"whatsapp","language":"en","category":"utility","body":"Ref {{ref}} Hi","wa_template_name":"x","wa_approval_status":"draft"}')::jsonb ->> 'code', 'not_found', 'a template that does not exist is not found');

-- ---- B. list ---------------------------------------------------------------------------------------------------------------------

select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select count(*)::text from api.list_templates()$$), '7', 'a counsellor reads every template');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select string_agg(code || ':' || registered::text, ',' order by code) from api.list_templates()$$), 'breach_notice_email:true,breach_notice_email:true,breach_notice_sms:false,breach_notice_sms:false,mail_one:true,sms_open:true,wa_update:true', 'with whether each is registered');
select is(pg_temp.val(null, null, $$select count(*)::text from api.list_templates()$$, 'anon'), 'error:42501', 'a visitor does not');

-- ---- C. the timeline ---------------------------------------------------------------------------------------------------------------

insert into app.leads (id, tenant_id, enquiry_ref, first_name, phone_bidx, phone_masked, owner_id, team_id, stage, dob_declared) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'NA-27-TA0001', 'Asha', 'tl-1', '98xxxxxx01', '44444444-4444-4444-8444-000000000003', '22222222-2222-4222-8222-000000000001', 'new', '2000-01-01');
insert into app.inbound_events (id, tenant_id, provider, event_id, kind, phone_bidx, payload_enc) values
  ('eeeeeeee-eeee-4eee-8eee-000000000001', '11111111-1111-4111-8111-000000000001', 'whatsapp', 'tl-event', 'message', 'tl-1', decode('00', 'hex'));
select is((app.apply_inbound_message_impl('eeeeeeee-eeee-4eee-8eee-000000000001', 'cccccccc-cccc-4ccc-8ccc-000000000001', 'whatsapp', 'wamid.TL', 'tl-1', '98xxxxxx01', decode('aa', 'hex'), decode('0506', 'hex'), now(), now()) ->> 'status'), 'applied', 'a reply from the number the profile holds is applied');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (select kind || '|' || direction || '|' || subject_id::text || '|' || coalesce(delivery_status, 'none') from api.lead_timeline('77777777-7777-4777-8777-000000000001') where kind = 'whatsapp')$$),
  'whatsapp|inbound|cccccccc-cccc-4ccc-8ccc-000000000001|none', 'the owner sees the message on the timeline, bound to its conversation for decryption');
select is(pg_temp.val('44444444-4444-4444-8444-000000000004', 'aal2', $$select count(*)::text from api.lead_timeline('77777777-7777-4777-8777-000000000001') where kind = 'whatsapp'$$), '0', 'another team''s counsellor sees nothing of it');
insert into app.interactions (tenant_id, conversation_id, kind, direction, body_enc, provider_message_id) values
  ('11111111-1111-4111-8111-000000000001', 'cccccccc-cccc-4ccc-8ccc-000000000001', 'whatsapp', 'inbound', decode('0708', 'hex'), 'wamid.NOLEAD');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select count(*)::text from api.lead_timeline('77777777-7777-4777-8777-000000000001') where kind = 'whatsapp'$$), '1', 'a line with no profile is on no timeline: staff pick the profile in the inbox (R1-M11)');
select is((select count(*) from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname in ('save_template', 'list_templates') and not (p.prosecdef and pg_get_userbyid(p.proowner) = 'app_owner')), 0::bigint, 'both are security definer functions owned by app_owner');

-- ---- D. the templates the system sends ---------------------------------------------------------------------------------------------

select is(api.svc_system_template('otp_fallback', 'whatsapp')::jsonb, null, 'with none configured, the code fallback has no template');
select is(pg_temp.save('44444444-4444-4444-8444-000000000002', 'aal2', null, '{"code":"otp_wa","name":"Code","channel":"whatsapp","language":"en","category":"authentication","body":"Your code is {{1}}","wa_template_name":"otp_wa","wa_approval_status":"submitted","system_use":"otp_fallback"}')::jsonb ->> 'saved', 'true', 'the administrator enters it');
select is(api.svc_system_template('otp_fallback', 'whatsapp')::jsonb, null, 'a template Meta has not approved is not returned');
select is(pg_temp.save('44444444-4444-4444-8444-000000000002', 'aal2', (select id::text from app.templates where code = 'otp_wa'), '{"code":"otp_wa","name":"Code","channel":"whatsapp","language":"en","category":"authentication","body":"Your code is {{1}}","wa_template_name":"otp_wa","wa_approval_status":"approved","system_use":"otp_fallback"}')::jsonb ->> 'saved', 'true', 'approved');
select is(api.svc_system_template('otp_fallback', 'whatsapp')::jsonb ->> 'wa_template_name', 'otp_wa', 'it is returned for the hook');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (api.svc_system_template('otp_fallback', 'whatsapp'))::text$$), 'error:42501', 'only the service role asks');

-- ---- E. every message carries the person's reference ------------------------------------------------------------------------------

select is(pg_temp.save('44444444-4444-4444-8444-000000000002', 'aal2', null, '{"code":"no_ref","name":"No ref","channel":"whatsapp","language":"en","category":"utility","body":"Hi {{1}}","wa_template_name":"no_ref","wa_approval_status":"draft"}')::jsonb ->> 'code', 'needs_reference', 'a text with no place for the person''s reference is refused');
select is((select count(*) from app.templates where code = 'no_ref'), 0::bigint, 'and leaves no row');
select is(pg_temp.save('44444444-4444-4444-8444-000000000002', 'aal2', null, '{"code":"sys_no_ref","name":"Reply","channel":"whatsapp","language":"en","category":"utility","body":"Thanks for writing","wa_template_name":"sys_no_ref","wa_approval_status":"draft","system_use":"unknown_sender_reply"}')::jsonb ->> 'saved', 'true', 'the text the system sends to a number with no profile has none: there is no reference to show');
select is(pg_temp.save('44444444-4444-4444-8444-000000000002', 'aal2', null, '{"code":"mail_ref","name":"Mail","channel":"email","language":"en","category":"utility","subject":"Your application","body":"Dear {{1}}, your file is open. Ref {{ref}}"}')::jsonb ->> 'saved', 'true', 'a text that ends with the slot is saved');
select is((select variable_count from app.templates where code = 'mail_ref'), 1, 'and the slot is not counted as a value staff fill in');
select is(pg_temp.save('44444444-4444-4444-8444-000000000002', 'aal2', null, '{"code":"sms_ref_bad","name":"S","channel":"sms","language":"en","category":"utility","body":"Hi {{1}} {{ref}}"}')::jsonb ->> 'code', 'bad_variables', 'an SMS takes {#var#} for its values: {{ref}} is the only double brace it allows');

-- ---- F. the two system texts that need the application consent (R2-M3 and R2-M5) -----------------------------------------------------
create function pg_temp.sys(p_code text, p_use text, p_body text, p_purpose text default 'application_processing') returns jsonb language sql as $fn$
  select pg_temp.save('44444444-4444-4444-8444-000000000002', 'aal2', null, jsonb_strip_nulls(jsonb_build_object('code', p_code, 'name', p_code, 'channel', 'email',
    'language', 'en', 'category', 'utility', 'subject', 'Your application', 'body', p_body, 'system_use', p_use, 'consent_purpose', p_purpose)))::jsonb
$fn$;
select is(pg_temp.sys('docs_link', 'document_deficiency', 'Continue here: {{resume}}') ->> 'saved', 'false', 'the documents message may not carry the draft link');
select is(pg_temp.sys('draft_plain', 'draft_reminder', 'Finish your application.') ->> 'saved', 'false', 'the draft reminder must carry it');
select is(pg_temp.sys('docs_ok', 'document_deficiency', 'Open the Documents page of your application.') ->> 'saved', 'true', 'a good documents message is saved');
select is(pg_temp.sys('draft_ok', 'draft_reminder', 'Continue here: {{resume}}') ->> 'saved', 'true', 'and a good draft reminder');
-- Called directly, without the purpose the form sends: the table refuses it.
select is(pg_temp.sys('docs_nopurpose', 'document_deficiency', 'Open the Documents page.', null) ->> 'constraint', 'templates_system_use', 'the documents message without the application consent is refused');
select is(pg_temp.sys('docs_contact', 'document_deficiency', 'Open the Documents page.', 'counselling_contact') ->> 'constraint', 'templates_system_use', 'and with the contact consent');
-- The message about a payment that got no seat (R2-M9): a utility text with no values, for application processing.
select is(pg_temp.sys('seat_ok', 'seat_lost', 'Your admission payment did not get a seat.') ->> 'saved', 'true', 'a good lost seat message is saved');
select is(pg_temp.sys('seat_value', 'seat_lost', 'Your payment of {{1}} did not get a seat.') ->> 'constraint', 'templates_system_use', 'it may name no value');
select is(pg_temp.sys('seat_contact', 'seat_lost', 'Your payment did not get a seat.', 'counselling_contact') ->> 'constraint', 'templates_system_use', 'and it takes the application consent only');

select * from finish();
rollback;
