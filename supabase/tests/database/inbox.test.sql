-- R1-M11 acceptance (the database half of inbox.spec.ts and window.spec.ts): a parent's message from a number two profiles hold is
-- not attached to either; staff pick one; the pick shows on each message and can change; a reply carries the pick; free text goes
-- only inside the 24 hour window and a template goes outside it; a thread is assigned only to someone who can open it; the numbers
-- on the inbox page count what they say. The window is read at now(), which a transaction holds still: a thread whose last message
-- came exactly 24 hours ago is closed, one second less is open.
--   A. a message from a shared number stays with the conversation
--   B. the pick: shown on each message, on the profile's timeline, and changeable (new messages only, or the earlier ones too)
--   C. a message that arrives after a pick follows it; a pick that stops being true is not followed
--   D. a reply: free text inside the window, the profile it is logged on, who may
--   E. a template reply outside the window, and what a template reply may not be
--   F. assign, unassign, read
--   G. the numbers: unread, closing, the median first reply
--   H. a pick never takes another person's lines; the lines of a one-profile thread are not marked as picked; the stranger's automatic
--      reply still goes (a template reply with a profile needs that profile's consent, the automatic one has none)
begin;
select plan(162);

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

-- 01 director, 02 administrator, 04 team A leader, 05 and 06 team A counsellors, 10 team B counsellor.
insert into auth.users (id, email) values
  ('44444444-4444-4444-8444-000000000001', 'dir@ib.invalid'), ('44444444-4444-4444-8444-000000000002', 'adm@ib.invalid'),
  ('44444444-4444-4444-8444-000000000004', 'tla@ib.invalid'), ('44444444-4444-4444-8444-000000000005', 'cns1@ib.invalid'),
  ('44444444-4444-4444-8444-000000000006', 'cns2@ib.invalid'), ('44444444-4444-4444-8444-000000000010', 'cnsb@ib.invalid'),
  ('55555555-5555-4555-8555-000000000001', 'p1@ib.invalid'), ('55555555-5555-4555-8555-000000000002', 'p2@ib.invalid');
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id, parent_path_signoff_ref) values (true, '11111111-1111-4111-8111-000000000001', 'LAW-1');
insert into app.teams (id, tenant_id, name) values
  ('22222222-2222-4222-8222-000000000001', '11111111-1111-4111-8111-000000000001', 'Team A'),
  ('22222222-2222-4222-8222-000000000002', '11111111-1111-4111-8111-000000000001', 'Team B');
insert into app.staff_users (id, tenant_id, name) values
  ('44444444-4444-4444-8444-000000000001', '11111111-1111-4111-8111-000000000001', 'Dir'),
  ('44444444-4444-4444-8444-000000000002', '11111111-1111-4111-8111-000000000001', 'Adm'),
  ('44444444-4444-4444-8444-000000000004', '11111111-1111-4111-8111-000000000001', 'Tl A'),
  ('44444444-4444-4444-8444-000000000005', '11111111-1111-4111-8111-000000000001', 'Cns One'),
  ('44444444-4444-4444-8444-000000000006', '11111111-1111-4111-8111-000000000001', 'Cns Two'),
  ('44444444-4444-4444-8444-000000000010', '11111111-1111-4111-8111-000000000001', 'Cns B');
insert into app.memberships (tenant_id, staff_user_id, role_id, team_id)
select '11111111-1111-4111-8111-000000000001', v.sid::uuid, (select id from app.roles where code = v.role), v.team::uuid
from (values
  ('44444444-4444-4444-8444-000000000001', 'DIR', null),
  ('44444444-4444-4444-8444-000000000002', 'ADM', null),
  ('44444444-4444-4444-8444-000000000004', 'TL', '22222222-2222-4222-8222-000000000001'),
  ('44444444-4444-4444-8444-000000000005', 'CNS', '22222222-2222-4222-8222-000000000001'),
  ('44444444-4444-4444-8444-000000000006', 'CNS', '22222222-2222-4222-8222-000000000001'),
  ('44444444-4444-4444-8444-000000000010', 'CNS', '22222222-2222-4222-8222-000000000002')
) as v(sid, role, team);
insert into app.account_holders (id, tenant_id, kind, interim_ref, interim_verified_at) values
  ('55555555-5555-4555-8555-000000000001', '11111111-1111-4111-8111-000000000001', 'parent', 'INT-1', now()),
  ('55555555-5555-4555-8555-000000000002', '11111111-1111-4111-8111-000000000001', 'parent', 'INT-2', now());

-- Leads 1 and 2 are a parent's two children on one number, both Cns One's. 3 is another family's, on team B. 4 holds the number ph-m
-- alone until 5, its sibling, is added (the thread that started with one profile). 6 is a profile on an SMS number.
insert into app.leads (id, tenant_id, enquiry_ref, first_name, last_name, phone_masked, phone_bidx, owner_id, team_id, stage, interested_programme_ids, dob_declared) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'NA-27-IB0001', 'Gita', 'Menon', '94xxxxxx07', 'ph-sh', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '{}', '2011-01-01'),
  ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000001', 'NA-27-IB0002', 'Hari', 'Menon', '94xxxxxx07', 'ph-sh', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '{}', '2013-02-02'),
  ('77777777-7777-4777-8777-000000000003', '11111111-1111-4111-8111-000000000001', 'NA-27-IB0003', 'Chirag', 'Shah', '99xxxxxx03', 'ph-3', '44444444-4444-4444-8444-000000000010', '22222222-2222-4222-8222-000000000002', 'new', '{}', '2003-03-03'),
  ('77777777-7777-4777-8777-000000000004', '11111111-1111-4111-8111-000000000001', 'NA-27-IB0004', 'Deepa', 'Nair', '93xxxxxx04', 'ph-m', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '{}', '2010-04-04'),
  ('77777777-7777-4777-8777-000000000006', '11111111-1111-4111-8111-000000000001', 'NA-27-IB0006', 'Farhan', 'Khan', '95xxxxxx06', 'ph-sms', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '{}', '2000-06-06');
insert into app.lead_contact (lead_id, tenant_id, phone_enc) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', decode('a001', 'hex')),
  ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000001', decode('a002', 'hex'));
insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view) values
  ('11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000001', '77777777-7777-4777-8777-000000000001', 'parent', true, true),
  ('11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000001', '77777777-7777-4777-8777-000000000002', 'parent', true, true),
  ('11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000002', '77777777-7777-4777-8777-000000000004', 'parent', true, true);
insert into app.templates (id, tenant_id, code, name, channel, language, category, body, variable_count, consent_purpose, dlt_template_id, dlt_header, dlt_category, wa_template_name, wa_approval_status) values
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000001', '11111111-1111-4111-8111-000000000001', 'wa_update', 'Update', 'whatsapp', 'en', 'utility', 'Hi {{1}}. Ref {{ref}}', 1, 'counselling_contact', null, null, null, 'wa_update', 'approved'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000002', '11111111-1111-4111-8111-000000000001', 'wa_offer', 'Offer', 'whatsapp', 'en', 'marketing', 'Hi {{1}}, offer. Ref {{ref}}', 1, 'marketing_whatsapp', null, null, null, 'wa_offer', 'approved'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000003', '11111111-1111-4111-8111-000000000001', 'sms_update', 'Fee reminder', 'sms', 'en', 'utility', 'Dear {#var#}. Ref {{ref}}', 1, 'counselling_contact', '1107170000000000002', 'NEWAGE', 'service_implicit', null, null),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000004', '11111111-1111-4111-8111-000000000001', 'wa_draft', 'Draft', 'whatsapp', 'en', 'utility', 'Hi {{1}}. Ref {{ref}}', 1, 'counselling_contact', null, null, null, 'wa_draft', 'submitted');
insert into app.templates (id, tenant_id, code, name, channel, language, category, body, variable_count, consent_purpose, wa_template_name, wa_approval_status, system_use) values
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000005', '11111111-1111-4111-8111-000000000001', 'wa_unknown', 'Unknown sender', 'whatsapp', 'en', 'utility', 'Thanks for writing. Please send an enquiry.', 0, 'counselling_contact', 'wa_unknown', 'approved', 'unknown_sender_reply');
insert into app.consent_notices (id, tenant_id, version, language, body) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000001', '11111111-1111-4111-8111-000000000001', 1, 'en',
   '{"title":"t","intro":"i","withdrawal":"w","fields":[{"key":"name","label":"Name"}],"purposes":[{"purpose":"counselling_contact","label":"l","detail":"d","required":true}]}');
create function pg_temp.consent(p_lead int, p_purpose text, p_given boolean) returns void language sql as $fn$
  insert into app.consents (tenant_id, lead_id, purpose, given_at, withdrawn_at, notice_id, channel)
  values ('11111111-1111-4111-8111-000000000001', ('77777777-7777-4777-8777-00000000000' || p_lead)::uuid, p_purpose, case when p_given then now() end, case when not p_given then now() end, 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'staff')
$fn$;

create function pg_temp.inbound(p_n int, p_conv int, p_channel text, p_bidx text, p_at timestamptz) returns text language plpgsql as $fn$
declare
  v_event uuid := ('eeeeeeee-eeee-4eee-8eee-0000000000' || lpad(p_n::text, 2, '0'))::uuid;
begin
  insert into app.inbound_events (id, tenant_id, provider, event_id, kind, phone_bidx, payload_enc)
  values (v_event, '11111111-1111-4111-8111-000000000001', p_channel, 'ev-' || p_n, 'message', p_bidx, decode('00', 'hex'));
  return app.apply_inbound_message_impl(v_event, ('cccccccc-cccc-4ccc-8ccc-0000000000' || lpad(p_conv::text, 2, '0'))::uuid, p_channel, 'msg-' || p_n, p_bidx, '94xxxxxx07',
                                        decode('0506', 'hex'), decode('0708', 'hex'), p_at, now()) ->> 'status';
end
$fn$;
-- Who a thread's messages are about, in the order they were written, as the caller sees them.
create function pg_temp.tags(p_sub uuid, p_conv int) returns text language sql as $fn$
  select pg_temp.val(p_sub, 'aal2', format($$select coalesce(string_agg(coalesce(m ->> 'lead_name', '-'), ',' order by ord), 'none')
    from jsonb_array_elements((api.conversation_thread('cccccccc-cccc-4ccc-8ccc-0000000000%s'))::jsonb -> 'messages') with ordinality t(m, ord)$$, lpad(p_conv::text, 2, '0')))
$fn$;
create function pg_temp.conv(p_sub uuid, p_conv int, p_path text) returns text language sql as $fn$
  select pg_temp.val(p_sub, 'aal2', format($$select (api.conversation_thread('cccccccc-cccc-4ccc-8ccc-0000000000%s'))::jsonb #>> %L$$, lpad(p_conv::text, 2, '0'), p_path::text))
$fn$;
create function pg_temp.pick(p_sub uuid, p_conv int, p_lead int, p_move boolean default false, p_aal text default 'aal2') returns text language sql as $fn$
  select pg_temp.val(p_sub, p_aal, format($$select (api.pick_conversation_profile('cccccccc-cccc-4ccc-8ccc-0000000000%s', '77777777-7777-4777-8777-0000000000%s', %L))::jsonb ->> 'code'$$, lpad(p_conv::text, 2, '0'), lpad(p_lead::text, 2, '0'), p_move))
$fn$;
create function pg_temp.reply(p_sub uuid, p_conv int, p_aal text default 'aal2') returns text language sql as $fn$
  select pg_temp.val(p_sub, p_aal, format($$select (api.queue_reply('cccccccc-cccc-4ccc-8ccc-0000000000%s', decode('beef', 'hex')))::jsonb ->> 'code'$$, lpad(p_conv::text, 2, '0')))
$fn$;
create function pg_temp.tpl(p_sub uuid, p_conv int, p_tpl int, p_vars int default 1) returns text language sql as $fn$
  select pg_temp.val(p_sub, 'aal2', format($$select (api.queue_reply_template('cccccccc-cccc-4ccc-8ccc-0000000000%s', 'bbbbbbbb-bbbb-4bbb-8bbb-00000000000%s', decode('0a0b', 'hex'), %s))::jsonb ->> 'code'$$, lpad(p_conv::text, 2, '0'), p_tpl, p_vars))
$fn$;
-- The profile a message was recorded on, by the last digit of its id, in the order written.
create function pg_temp.lines(p_conv int) returns text language sql as $fn$
  select coalesce(string_agg(coalesce(right(lead_id::text, 1), '-') || case when picked_at is not null then '*' else '' end, ',' order by occurred_at, id), 'none')
  from app.interactions where conversation_id = ('cccccccc-cccc-4ccc-8ccc-0000000000' || lpad(p_conv::text, 2, '0'))::uuid
$fn$;

-- ---- A. a message from a shared number stays with the conversation --------------------------------------------------------------

select is(pg_temp.inbound(1, 1, 'whatsapp', 'ph-sh', now() - interval '3 hours'), 'applied', 'a Hindi WhatsApp question arrives from the number of a parent with two children');
select is((select account_holder_id from app.conversations where id = 'cccccccc-cccc-4ccc-8ccc-000000000001'), '55555555-5555-4555-8555-000000000001'::uuid, 'the thread belongs to the parent''s account');
select is(pg_temp.lines(1), '-', 'and the message is on neither child: no profile is picked by phone match');
select is((select selected_lead_id from app.conversations where id = 'cccccccc-cccc-4ccc-8ccc-000000000001'), null, 'no profile is selected');
select is(pg_temp.conv('44444444-4444-4444-8444-000000000005', 1, '{conversation,effective_lead_id}'), null, 'the thread has no profile yet');
select is(pg_temp.conv('44444444-4444-4444-8444-000000000005', 1, '{conversation,needs_pick}'), 'true', 'and says staff must pick one');
select is(pg_temp.conv('44444444-4444-4444-8444-000000000005', 1, '{conversation,free_text_block}'), 'pick_profile', 'free text waits for the pick');
select is(pg_temp.conv('44444444-4444-4444-8444-000000000005', 1, '{conversation,template_block}'), 'pick_profile', 'so does a template');
select is(pg_temp.tags('44444444-4444-4444-8444-000000000005', 1), '-', 'the message shows no profile');
select is(pg_temp.reply('44444444-4444-4444-8444-000000000005', 1), 'pick_profile', 'a reply before the pick is refused, with the code that says why');
select is((select count(*) from app.message_sends), 0::bigint, 'and nothing was queued');
select is((select count(*) from app.audit_log where action = 'access_denied' and table_name = 'message_sends'), 1::bigint, 'the refusal is audited');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select count(*)::text from api.lead_timeline('77777777-7777-4777-8777-000000000001')$$), '0', 'neither child''s timeline holds the message');

-- ---- B. the pick ------------------------------------------------------------------------------------------------------------------

select is(pg_temp.pick('44444444-4444-4444-8444-000000000005', 1, 3), 'bad_profile', 'a profile that does not hold the number cannot be picked');
select is(pg_temp.pick('44444444-4444-4444-8444-000000000010', 1, 1), 'no_access', 'a counsellor with no profile on the thread cannot pick');
select is(pg_temp.pick('44444444-4444-4444-8444-000000000006', 1, 1), 'no_access', 'nor a counsellor whose profiles are others');
select is(pg_temp.pick('44444444-4444-4444-8444-000000000002', 1, 1), 'no_access', 'nor the administrator');
select is(pg_temp.pick('44444444-4444-4444-8444-000000000005', 1, 1, false, 'aal1'), 'mfa_required', 'nor a session without the second factor');
select is((select selected_lead_id from app.conversations where id = 'cccccccc-cccc-4ccc-8ccc-000000000001'), null, 'none of those changed anything');
select is(pg_temp.pick('44444444-4444-4444-8444-000000000005', 1, 1), null, 'the counsellor picks Gita');
select is((select selected_lead_id from app.conversations where id = 'cccccccc-cccc-4ccc-8ccc-000000000001'), '77777777-7777-4777-8777-000000000001'::uuid, 'the thread now has her');
select is(pg_temp.lines(1), '1*', 'the message is on her profile, marked as picked by staff');
select is((select picked_by from app.interactions where conversation_id = 'cccccccc-cccc-4ccc-8ccc-000000000001'), '44444444-4444-4444-8444-000000000005'::uuid, 'by the counsellor');
select is(pg_temp.tags('44444444-4444-4444-8444-000000000005', 1), 'Gita Menon', 'the choice shows on the message');
select is(pg_temp.conv('44444444-4444-4444-8444-000000000005', 1, '{conversation,effective_lead_id}'), '77777777-7777-4777-8777-000000000001', 'and is the thread''s profile');
select is(pg_temp.conv('44444444-4444-4444-8444-000000000005', 1, '{conversation,needs_pick}'), 'false', 'nothing more is needed');
select is(pg_temp.conv('44444444-4444-4444-8444-000000000005', 1, '{conversation,free_text_block}'), null, 'free text is open: the message came three hours ago');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select count(*)::text from api.lead_timeline('77777777-7777-4777-8777-000000000001')$$), '1', 'her timeline now holds it');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select count(*)::text from api.lead_timeline('77777777-7777-4777-8777-000000000002')$$), '0', 'and his does not');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (select subject_id::text from api.lead_timeline('77777777-7777-4777-8777-000000000001') limit 1)$$), 'cccccccc-cccc-4ccc-8ccc-000000000001', 'the text on it is bound to the conversation, as the page opens it');
select is(pg_temp.pick('44444444-4444-4444-8444-000000000005', 1, 1), null, 'picking the same profile again is not an error');
select is((select count(*) from app.audit_log where table_name = 'conversations' and action = 'update'), 1::bigint, 'the pick is one audited update of the thread, and picking the same profile again writes nothing');

-- ---- C. a message after a pick follows it ----------------------------------------------------------------------------------------

select is(pg_temp.inbound(2, 1, 'whatsapp', 'ph-sh', now() - interval '2 hours'), 'applied', 'a second message arrives');
select is(pg_temp.lines(1), '1*,1*', 'it is on the profile staff picked, marked as following the pick');
select is(pg_temp.pick('44444444-4444-4444-8444-000000000005', 1, 2), null, 'staff change the pick to Hari, for the messages from now on');
select is(pg_temp.lines(1), '1*,1*', 'the earlier two stay on Gita');
select is(pg_temp.tags('44444444-4444-4444-8444-000000000005', 1), 'Gita Menon,Gita Menon', 'and show it');
select is(pg_temp.inbound(3, 1, 'whatsapp', 'ph-sh', now() - interval '90 minutes'), 'applied', 'a third message arrives');
select is(pg_temp.lines(1), '1*,1*,2*', 'it is Hari''s');
select is(pg_temp.tags('44444444-4444-4444-8444-000000000005', 1), 'Gita Menon,Gita Menon,Hari Menon', 'each message shows the profile it was about');
select is(pg_temp.pick('44444444-4444-4444-8444-000000000005', 1, 2, true), null, 'staff change it again, for the earlier messages too');
select is(pg_temp.lines(1), '2*,2*,2*', 'every message of the thread is on Hari');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select count(*)::text from api.lead_timeline('77777777-7777-4777-8777-000000000001')$$), '0', 'and Gita''s timeline is empty again');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select count(*)::text from api.lead_timeline('77777777-7777-4777-8777-000000000002')$$), '3', 'while his holds all three');
select is(pg_temp.pick('44444444-4444-4444-8444-000000000005', 1, 1), null, 'back to Gita, for new messages');
-- A thread that started with one profile: its first message stayed on that profile by the rule of R1-M10, a pick never takes it back.
select is(pg_temp.inbound(4, 2, 'whatsapp', 'ph-m', now() - interval '5 hours'), 'applied', 'a message from a number one profile holds');
select is(pg_temp.lines(2), '4', 'is on that profile and not marked as picked');
insert into app.leads (id, tenant_id, enquiry_ref, first_name, last_name, phone_masked, phone_bidx, owner_id, team_id, stage, interested_programme_ids, dob_declared) values
  ('77777777-7777-4777-8777-000000000005', '11111111-1111-4111-8111-000000000001', 'NA-27-IB0005', 'Eshan', 'Nair', '93xxxxxx04', 'ph-m', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '{}', '2014-05-05');
insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view) values
  ('11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000002', '77777777-7777-4777-8777-000000000005', 'parent', true, true);
select is(pg_temp.inbound(5, 2, 'whatsapp', 'ph-m', now() - interval '4 hours'), 'applied', 'a sibling joins the number; the next message is attached to neither');
select is(pg_temp.lines(2), '4,-', 'it is on no profile');
select is(pg_temp.pick('44444444-4444-4444-8444-000000000005', 2, 5, true), null, 'staff pick the sibling, and move the earlier messages');
select is(pg_temp.lines(2), '4,5*', 'the message that matched one profile by itself stays where it was, the other is the sibling''s');
-- A pick that stops being true is not followed.
update app.conversations set selected_lead_id = '77777777-7777-4777-8777-000000000002' where id = 'cccccccc-cccc-4ccc-8ccc-000000000001';
update app.leads set deleted_at = now() where id = '77777777-7777-4777-8777-000000000002';
select is(pg_temp.conv('44444444-4444-4444-8444-000000000005', 1, '{conversation,effective_lead_id}'), '77777777-7777-4777-8777-000000000001', 'with Hari deleted the thread is Gita''s alone, the one profile that holds the number');
select is(pg_temp.inbound(6, 1, 'whatsapp', 'ph-sh', now() - interval '80 minutes'), 'applied', 'a message arrives');
select is(pg_temp.lines(1), '2*,2*,2*,1', 'one live profile holds the number: it is attached by that rule, not as a pick');
update app.leads set deleted_at = null where id = '77777777-7777-4777-8777-000000000002';
update app.conversations set selected_lead_id = '77777777-7777-4777-8777-000000000002' where id = 'cccccccc-cccc-4ccc-8ccc-000000000001';
update app.leads set erasure_state = 'restricted', restricted_at = now() where id = '77777777-7777-4777-8777-000000000002';
select is(pg_temp.conv('44444444-4444-4444-8444-000000000005', 1, '{conversation,effective_lead_id}'), '77777777-7777-4777-8777-000000000001', 'a pick whose profile is held for erasure is not used');
update app.leads set erasure_state = 'none', restricted_at = null where id = '77777777-7777-4777-8777-000000000002';
update app.conversations set selected_lead_id = '77777777-7777-4777-8777-000000000001' where id = 'cccccccc-cccc-4ccc-8ccc-000000000001';

-- ---- D. a reply ----------------------------------------------------------------------------------------------------------------------

-- The thread is Gita's, and the last message is 80 minutes old.
select is(pg_temp.reply('44444444-4444-4444-8444-000000000006', 1), 'no_access', 'a counsellor who has no profile on the thread cannot reply');
select is(pg_temp.reply('44444444-4444-4444-8444-000000000010', 1), 'no_access', 'nor one of another team');
select is(pg_temp.reply('44444444-4444-4444-8444-000000000005', 1, 'aal1'), 'mfa_required', 'nor without the second factor');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.queue_reply('cccccccc-cccc-4ccc-8ccc-000000000001', ''::bytea))::jsonb ->> 'code'$$), 'empty', 'an empty reply is refused');
select is(pg_temp.reply('44444444-4444-4444-8444-000000000005', 1), null, 'the counsellor replies, in the window');
select is((select lead_id::text || '|' || status || '|' || purpose || '|' || (free_text_enc is not null)::text from app.message_sends where conversation_id = 'cccccccc-cccc-4ccc-8ccc-000000000001'), '77777777-7777-4777-8777-000000000001|queued|service_reply|true', 'the send names the profile the thread is about');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select count(*)::text from api.lead_sends('77777777-7777-4777-8777-000000000001')$$), '1', 'and it is on the profile''s list of messages sent and waiting, where staff look for a failure');
create temp table claimed as select api.svc_claim_sends(10, now())::jsonb as r;
select is((select r -> 0 ->> 'subject_id' from claimed), 'cccccccc-cccc-4ccc-8ccc-000000000001', 'the worker gets the text bound to the conversation');
select is((select r -> 0 ->> 'enquiry_ref' from claimed), 'NA-27-IB0001', 'and the profile''s reference');
select is((api.svc_mark_sent((select (r -> 0 ->> 'id')::uuid from claimed), 'fake', 'prov-1', decode('beef', 'hex'), now() - interval '70 minutes')::jsonb ->> 'status'), 'sent', 'the provider takes it');
select is((select lead_id::text || '|' || direction || '|' || actor_kind || '|' || (picked_at is not null)::text from app.interactions where provider_message_id = 'prov-1'), '77777777-7777-4777-8777-000000000001|outbound|staff|true', 'the line is on the profile the thread is about, by a person');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select count(*)::text from api.lead_timeline('77777777-7777-4777-8777-000000000001') where direction = 'outbound'$$), '1', 'it is on that profile''s timeline');
select is(app.counts_as_contact('whatsapp', 'outbound', 'sent', 'staff'), true, 'a sent reply by a person counts as a contact, as every sent message does');
select is(app.first_response_at('77777777-7777-4777-8777-000000000001') is not null, true, 'and as the first response to the profile');
-- The window.
update app.conversations set last_inbound_at = now() - interval '24 hours' where id = 'cccccccc-cccc-4ccc-8ccc-000000000001';
select is(pg_temp.reply('44444444-4444-4444-8444-000000000005', 1), 'window_closed', 'exactly 24 hours after the last message free text is refused');
select is(pg_temp.conv('44444444-4444-4444-8444-000000000005', 1, '{conversation,free_text_block}'), 'window_closed', 'and the page is told');
select is(pg_temp.conv('44444444-4444-4444-8444-000000000005', 1, '{conversation,window_open}'), 'false', 'the window is shut');
update app.conversations set last_inbound_at = now() - interval '23 hours 59 minutes 59 seconds' where id = 'cccccccc-cccc-4ccc-8ccc-000000000001';
select is(pg_temp.conv('44444444-4444-4444-8444-000000000005', 1, '{conversation,window_open}'), 'true', 'one second before 24 hours it is open');
select is(pg_temp.reply('44444444-4444-4444-8444-000000000005', 1), null, 'and a reply is queued');
select is((select count(*) from app.message_sends where conversation_id = 'cccccccc-cccc-4ccc-8ccc-000000000001' and status = 'queued'), 1::bigint, 'one waits');
select is(pg_temp.conv('44444444-4444-4444-8444-000000000005', 1, '{pending,0,status}'), 'queued', 'the thread shows it waiting');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select ((api.conversation_thread('cccccccc-cccc-4ccc-8ccc-000000000001'))::jsonb #>> '{pending,0,text_enc}') like '\\x%'$$), 'true', 'with its text as ciphertext');
-- A pick moved with the earlier messages takes the waiting reply along.
select is(pg_temp.pick('44444444-4444-4444-8444-000000000005', 1, 2, true), null, 'staff move the thread to Hari, earlier messages too');
select is((select lead_id::text from app.message_sends where conversation_id = 'cccccccc-cccc-4ccc-8ccc-000000000001' and status = 'queued'), '77777777-7777-4777-8777-000000000002', 'a reply still waiting goes with it');
select is((select count(*) from app.interactions where conversation_id = 'cccccccc-cccc-4ccc-8ccc-000000000001' and lead_id = '77777777-7777-4777-8777-000000000001'), 1::bigint, 'and so does the line already sent: the one line left on Gita is the message that matched her by itself');
select is(pg_temp.pick('44444444-4444-4444-8444-000000000005', 1, 1, true), null, 'and back');
-- SMS: no free text, whatever the window.
insert into app.conversations (id, tenant_id, channel, phone_bidx, phone_masked, phone_enc, first_inbound_at, last_inbound_at, unread_count) values
  ('cccccccc-cccc-4ccc-8ccc-000000000003', '11111111-1111-4111-8111-000000000001', 'sms', 'ph-sms', '95xxxxxx06', decode('a006', 'hex'), now() - interval '1 hour', now() - interval '1 hour', 1);
select is(pg_temp.reply('44444444-4444-4444-8444-000000000005', 3), 'text_not_allowed', 'free text goes only on WhatsApp');
select is(pg_temp.conv('44444444-4444-4444-8444-000000000005', 3, '{conversation,free_text_block}'), 'text_not_allowed', 'the page is told');
select is(pg_temp.reply('44444444-4444-4444-8444-000000000006', 3), 'no_access', 'a counsellor of other profiles has no right to the thread');
-- A thread on hold (a stranger's text kept for 7 days) stays read-only even when a profile now holds the number: R1-M10's rule, kept.
update app.conversations set hold_until = now() + interval '1 day', account_holder_id = null where id = 'cccccccc-cccc-4ccc-8ccc-000000000002';
select is(pg_temp.reply('44444444-4444-4444-8444-000000000005', 2), 'no_profile', 'a thread still on hold is not answered, whatever profile now holds the number');
select is(pg_temp.conv('44444444-4444-4444-8444-000000000005', 2, '{conversation,free_text_block}'), 'no_profile', 'and the page is told');
update app.conversations set hold_until = null, account_holder_id = '55555555-5555-4555-8555-000000000002' where id = 'cccccccc-cccc-4ccc-8ccc-000000000002';

-- ---- E. a template reply ------------------------------------------------------------------------------------------------------------

-- A template reply to a profile is a message to that person: it needs their consent for the template's purpose, as every send does. Gita
-- (1) and Farhan (6) have given it; Hari (2) has not.
select pg_temp.consent(1, 'counselling_contact', true);
select pg_temp.consent(6, 'counselling_contact', true);
update app.conversations set last_inbound_at = now() - interval '25 hours' where id = 'cccccccc-cccc-4ccc-8ccc-000000000001';
select is(pg_temp.reply('44444444-4444-4444-8444-000000000005', 1), 'window_closed', 'after the window free text is refused');
select is(pg_temp.tpl('44444444-4444-4444-8444-000000000005', 1, 1), null, 'an approved utility template goes');
select is((select lead_id::text || '|' || template_id::text || '|' || purpose || '|' || var_count::text || '|' || (free_text_enc is null)::text from app.message_sends where conversation_id = 'cccccccc-cccc-4ccc-8ccc-000000000001' and template_id is not null),
  '77777777-7777-4777-8777-000000000001|bbbbbbbb-bbbb-4bbb-8bbb-000000000001|service_reply|1|true', 'as a service reply on the thread''s profile, so the reference slot has its person');
select is(pg_temp.tpl('44444444-4444-4444-8444-000000000005', 1, 2), 'marketing_to_conversation', 'a marketing template is never a reply');
select is(pg_temp.tpl('44444444-4444-4444-8444-000000000005', 1, 4), 'template_unregistered', 'nor one the provider has not approved');
select is(pg_temp.tpl('44444444-4444-4444-8444-000000000005', 1, 3), 'channel_mismatch', 'nor an SMS template on a WhatsApp thread');
select is(pg_temp.tpl('44444444-4444-4444-8444-000000000005', 1, 1, 2), 'bad_variables', 'a template with the wrong number of values is refused');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.queue_reply_template('cccccccc-cccc-4ccc-8ccc-000000000001', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001', null, 1))::jsonb ->> 'code'$$), 'bad_variables', 'and one with no values at all');
select is(pg_temp.tpl('44444444-4444-4444-8444-000000000006', 1, 1), 'no_access', 'a counsellor who has no profile on the thread cannot send one');
select is(pg_temp.tpl('44444444-4444-4444-8444-000000000005', 3, 3), null, 'an SMS thread takes a registered SMS template');
update app.conversations set selected_lead_id = null where id = 'cccccccc-cccc-4ccc-8ccc-000000000001';
update app.interactions set lead_id = null, picked_at = null, picked_by = null where conversation_id = 'cccccccc-cccc-4ccc-8ccc-000000000001';
select is(pg_temp.tpl('44444444-4444-4444-8444-000000000005', 1, 1), 'pick_profile', 'with no profile picked a template waits for the pick too: its text carries the person''s reference');
select is(pg_temp.pick('44444444-4444-4444-8444-000000000005', 1, 1, true), null, 'picked again');
-- The window is read again when the send leaves: a template does not care, free text queued at 23 hours and sent at 25 does not go.
select is((select count(*) from app.message_sends where status = 'queued' and template_id is not null), 2::bigint, 'two template replies wait');
select is(jsonb_array_length(api.svc_claim_sends(10, now())::jsonb), 2, 'the worker claims the two templates, and the free text queued before the window shut is not among them: the check before it leaves cancelled it');
select is((select cancel_code from app.message_sends where status = 'cancelled' and free_text_enc is not null limit 1), 'window_closed', 'with the reason');
-- The consent is read when the template is queued and again just before it leaves: a withdrawal cancels a reply that waits.
select is(pg_temp.tpl('44444444-4444-4444-8444-000000000005', 1, 1), null, 'a template reply is queued for a profile that consented');
select pg_temp.consent(1, 'counselling_contact', false);
select is((api.svc_cancel_blocked_sends(now())::jsonb ->> 'cancelled'), '1', 'the parent withdraws; the next cycle cancels the reply that waits');
select is((select cancel_code from app.message_sends where status = 'cancelled' and template_id is not null limit 1), 'withdrawn', 'with the reason a withdrawal gives');
select is(pg_temp.tpl('44444444-4444-4444-8444-000000000005', 1, 1), 'withdrawn', 'and a new template reply to that profile is refused');
select is((select count(*) from app.message_sends where status = 'queued'), 0::bigint, 'nothing waits');
select is(pg_temp.pick('44444444-4444-4444-8444-000000000005', 1, 2), null, 'staff move the thread to Hari, who never consented');
select is(pg_temp.tpl('44444444-4444-4444-8444-000000000005', 1, 1), 'no_opt_in', 'a template reply to him is refused');
select is(pg_temp.reply('44444444-4444-4444-8444-000000000005', 1), 'window_closed', 'free text is a different rule: refused here only because the window is shut');
select is(pg_temp.pick('44444444-4444-4444-8444-000000000005', 1, 1, true), null, 'back to Gita');

-- ---- F. assign, unassign, read ------------------------------------------------------------------------------------------------------

select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select string_agg(name, ',' order by name) from api.conversation_assignees('cccccccc-cccc-4ccc-8ccc-000000000001')$$), 'Cns One,Dir,Tl A', 'the people a thread may be given to are those who see it: its profiles'' owner, the team leader, the director');
select is(pg_temp.val('44444444-4444-4444-8444-000000000010', 'aal2', $$select count(*)::text from api.conversation_assignees('cccccccc-cccc-4ccc-8ccc-000000000001')$$), '0', 'a counsellor of another team is shown none');
create function pg_temp.assign(p_sub uuid, p_conv int, p_to text, p_aal text default 'aal2') returns text language sql as $fn$
  select pg_temp.val(p_sub, p_aal, format($$select (api.assign_conversation('cccccccc-cccc-4ccc-8ccc-0000000000%s', %L))::jsonb ->> 'code'$$, lpad(p_conv::text, 2, '0'), p_to))
$fn$;
select is(pg_temp.assign('44444444-4444-4444-8444-000000000005', 1, '44444444-4444-4444-8444-000000000006'), 'bad_assignee', 'a thread is not given to a counsellor who could not open it');
select is(pg_temp.assign('44444444-4444-4444-8444-000000000005', 1, '44444444-4444-4444-8444-000000000010'), 'bad_assignee', 'nor to another team''s');
select is(pg_temp.assign('44444444-4444-4444-8444-000000000005', 1, '44444444-4444-4444-8444-000000000002'), 'bad_assignee', 'nor to the administrator');
select is(pg_temp.assign('44444444-4444-4444-8444-000000000005', 1, gen_random_uuid()::text), 'bad_assignee', 'nor to someone who does not exist');
select is(pg_temp.assign('44444444-4444-4444-8444-000000000006', 1, '44444444-4444-4444-8444-000000000005'), 'no_access', 'a counsellor who cannot open it cannot give it');
select is(pg_temp.assign('44444444-4444-4444-8444-000000000005', 1, '44444444-4444-4444-8444-000000000004', 'aal1'), 'mfa_required', 'nor without the second factor');
select is(pg_temp.assign('44444444-4444-4444-8444-000000000005', 1, '44444444-4444-4444-8444-000000000004'), null, 'the counsellor gives it to the team leader');
select is((select assigned_to from app.conversations where id = 'cccccccc-cccc-4ccc-8ccc-000000000001'), '44444444-4444-4444-8444-000000000004'::uuid, 'who now has it');
select is(pg_temp.conv('44444444-4444-4444-8444-000000000005', 1, '{conversation,assigned_name}'), 'Tl A', 'and the thread says so');
select is(pg_temp.val('44444444-4444-4444-8444-000000000004', 'aal2', $$select coalesce(string_agg('c' || right(id::text, 1), ',' order by id), 'none') from api.list_conversations('mine', 100)$$), 'c1', 'it is in the leader''s mine list');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select coalesce(string_agg('c' || right(id::text, 1), ',' order by id), 'none') from api.list_conversations('mine', 100)$$), 'none', 'and not in the counsellor''s');
select is(pg_temp.assign('44444444-4444-4444-8444-000000000004', 1, null), null, 'the leader gives it back to nobody');
select is((select assigned_to from app.conversations where id = 'cccccccc-cccc-4ccc-8ccc-000000000001'), null, 'so it is unassigned');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.mark_conversation_read('cccccccc-cccc-4ccc-8ccc-000000000001'))::jsonb ->> 'read'$$), 'true', 'a counsellor opens the thread and marks it read');
select is((select unread_count from app.conversations where id = 'cccccccc-cccc-4ccc-8ccc-000000000001'), 0, 'nothing is unread');
select is(pg_temp.val('44444444-4444-4444-8444-000000000006', 'aal2', $$select (api.mark_conversation_read('cccccccc-cccc-4ccc-8ccc-000000000002'))::jsonb ->> 'code'$$), 'no_access', 'a thread that is not in scope cannot be marked');
select is((select unread_count from app.conversations where id = 'cccccccc-cccc-4ccc-8ccc-000000000003'), 1, 'and one in scope that was not asked for is left unread');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal1', $$select (api.mark_conversation_read('cccccccc-cccc-4ccc-8ccc-000000000003'))::jsonb ->> 'code'$$), 'mfa_required', 'a session without the second factor cannot either');

-- ---- G. the numbers -----------------------------------------------------------------------------------------------------------------------

-- Thread 1 has the last word of the person in two hours; thread 2's last message is 4 hours old; thread 3 is an hour old.
create temp table day as select date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata' as t0;
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.inbox_summary())::jsonb ->> 'closing'$$), '0', 'no window of the counsellor''s threads is about to shut');
update app.conversations set last_inbound_at = now() - interval '23 hours 30 minutes' where id = 'cccccccc-cccc-4ccc-8ccc-000000000002';
-- The reply of thread 1 and of thread 2: the same day, two and six minutes after the question.
update app.message_sends set interaction_id = null where interaction_id is not null;
delete from app.interactions where conversation_id in ('cccccccc-cccc-4ccc-8ccc-000000000001', 'cccccccc-cccc-4ccc-8ccc-000000000002');
insert into app.interactions (tenant_id, lead_id, conversation_id, kind, direction, body_enc, delivery_status, actor_id, actor_kind, occurred_at) values
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'cccccccc-cccc-4ccc-8ccc-000000000001', 'whatsapp', 'inbound', decode('01', 'hex'), null, null, 'system', (select t0 from day) + interval '10 seconds'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'cccccccc-cccc-4ccc-8ccc-000000000001', 'whatsapp', 'outbound', decode('02', 'hex'), 'failed', '44444444-4444-4444-8444-000000000005', 'staff', (select t0 from day) + interval '1 minute'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'cccccccc-cccc-4ccc-8ccc-000000000001', 'whatsapp', 'outbound', decode('03', 'hex'), 'sent', '44444444-4444-4444-8444-000000000005', 'staff', (select t0 from day) + interval '130 seconds'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000004', 'cccccccc-cccc-4ccc-8ccc-000000000002', 'whatsapp', 'inbound', decode('04', 'hex'), null, null, 'system', (select t0 from day) + interval '20 seconds'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000004', null, 'call', 'outbound', null, null, '44444444-4444-4444-8444-000000000005', 'staff', (select t0 from day) + interval '380 seconds');
update app.conversations set phone_bidx = 'ph-m' where id = 'cccccccc-cccc-4ccc-8ccc-000000000002';
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.inbox_summary())::jsonb ->> 'first_reply_minutes'$$), '4', 'the median first reply today: 2 minutes for the message that was answered in the thread (the failed send does not count), 6 for the one answered by a call, so 4');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.inbox_summary())::jsonb ->> 'replied_today'$$), '2', 'out of two replies');
select is(pg_temp.val('44444444-4444-4444-8444-000000000010', 'aal2', $$select (api.inbox_summary())::jsonb ->> 'first_reply_minutes'$$), null, 'another team''s counsellor has no such numbers: their threads have no replies');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.inbox_summary())::jsonb ->> 'closing'$$), '0', 'a thread whose last word was ours is not "closing": it waits for nobody');
insert into app.interactions (tenant_id, lead_id, conversation_id, kind, direction, body_enc, actor_kind, occurred_at) values
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000004', 'cccccccc-cccc-4ccc-8ccc-000000000002', 'whatsapp', 'inbound', decode('05', 'hex'), 'system', (select t0 from day) + interval '1 hour');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.inbox_summary())::jsonb ->> 'closing'$$), '1', 'with the person''s message last and half an hour of the window left it is');

-- ---- H. a pick never reaches another person's lines ---------------------------------------------------------------------------------------

insert into app.leads (id, tenant_id, enquiry_ref, first_name, last_name, phone_masked, phone_bidx, owner_id, team_id, stage, interested_programme_ids, dob_declared) values
  ('77777777-7777-4777-8777-000000000007', '11111111-1111-4111-8111-000000000001', 'NA-27-IB0007', 'Jai', 'Rao', '92xxxxxx07', 'ph-x', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '{}', '2012-01-01'),
  ('77777777-7777-4777-8777-000000000008', '11111111-1111-4111-8111-000000000001', 'NA-27-IB0008', 'Kavya', 'Rao', '92xxxxxx07', 'ph-x', '44444444-4444-4444-8444-000000000006', '22222222-2222-4222-8222-000000000001', 'new', '{}', '2013-01-01'),
  ('77777777-7777-4777-8777-000000000009', '11111111-1111-4111-8111-000000000001', 'NA-27-IB0009', 'Lata', 'Rao', '92xxxxxx09', 'ph-y', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '{}', '2012-02-02');
-- Two children on one number, one for each counsellor. The first counsellor picks hers, writes, and the reply goes.
select is(pg_temp.inbound(7, 4, 'whatsapp', 'ph-x', now() - interval '3 hours'), 'applied', 'a message from a number two counsellors'' children share');
select is(pg_temp.pick('44444444-4444-4444-8444-000000000005', 4, 7), null, 'the first counsellor picks her child');
select is(pg_temp.inbound(8, 4, 'whatsapp', 'ph-x', now() - interval '2 hours'), 'applied', 'a second message follows the pick');
select is(pg_temp.reply('44444444-4444-4444-8444-000000000005', 4), null, 'she answers');
create temp table claimed_h as select api.svc_claim_sends(10, now())::jsonb as r;
select is((api.svc_mark_sent((select (r -> 0 ->> 'id')::uuid from claimed_h), 'fake', 'prov-h1', decode('beef', 'hex'), now())::jsonb ->> 'status'), 'sent', 'it goes');
select is((select (picked_at is not null)::text from app.interactions where provider_message_id = 'prov-h1'), 'true', 'the sent line is marked as hers: two profiles hold the number, so she chose');
select is(pg_temp.reply('44444444-4444-4444-8444-000000000005', 4), null, 'she writes another that waits');
select is(pg_temp.pick('44444444-4444-4444-8444-000000000006', 4, 8, true), null, 'the second counsellor, who can open the thread through her own child, picks hers and asks to move the earlier messages');
select is(pg_temp.lines(4), '7*,7*,7*', 'the lines the first counsellor chose stay on her child: a person cannot take what is not theirs to send on');
select is((select lead_id::text from app.message_sends where conversation_id = 'cccccccc-cccc-4ccc-8ccc-000000000004' and status = 'queued'), '77777777-7777-4777-8777-000000000007', 'and so does her reply that waits');
select is(app.first_response_at('77777777-7777-4777-8777-000000000007') is not null, true, 'her child still has the first response');
select is((select selected_lead_id from app.conversations where id = 'cccccccc-cccc-4ccc-8ccc-000000000004'), '77777777-7777-4777-8777-000000000008'::uuid, 'the thread is now about the second child');
-- A thread with one profile: the lines are not marked as picked, so a later pick cannot move them.
select is(pg_temp.inbound(9, 5, 'whatsapp', 'ph-y', now() - interval '1 hour'), 'applied', 'a message from a number one profile holds');
select is(pg_temp.reply('44444444-4444-4444-8444-000000000005', 5), null, 'a reply is queued');
create temp table claimed_h2 as select api.svc_claim_sends(10, now())::jsonb as r;
select is((api.svc_mark_sent((select (e ->> 'id')::uuid from claimed_h2, jsonb_array_elements(r) e where e ->> 'conversation_id' = 'cccccccc-cccc-4ccc-8ccc-000000000005'), 'fake', 'prov-h2', decode('beef', 'hex'), now())::jsonb ->> 'status'), 'sent', 'and sent');
select is((select (picked_at is not null)::text from app.interactions where provider_message_id = 'prov-h2'), 'false', 'its line is not marked as picked: nobody chose the profile, the number did');
insert into app.leads (id, tenant_id, enquiry_ref, first_name, last_name, phone_masked, phone_bidx, owner_id, team_id, stage, interested_programme_ids, dob_declared) values
  ('77777777-7777-4777-8777-000000000010', '11111111-1111-4111-8111-000000000001', 'NA-27-IB0010', 'Manu', 'Rao', '92xxxxxx09', 'ph-y', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '{}', '2014-03-03');
select is(pg_temp.pick('44444444-4444-4444-8444-000000000005', 5, 10, true), null, 'a sibling joins the number and staff pick the sibling, moving the earlier messages');
select is(pg_temp.lines(5), '9,9', 'the two lines that belonged to the first profile by the number stay with it');
-- A stranger's first message still gets the one automatic reply, and the check on consent leaves it alone: there is no profile to consent.
select is(pg_temp.inbound(10, 6, 'whatsapp', 'ph-z', now()), 'applied', 'a stranger writes');
select is((select count(*) from app.message_sends where conversation_id = 'cccccccc-cccc-4ccc-8ccc-000000000006' and lead_id is null and template_id = 'bbbbbbbb-bbbb-4bbb-8bbb-000000000005'), 1::bigint, 'the one automatic reply is queued');
select is((api.svc_cancel_blocked_sends(now())::jsonb ->> 'cancelled'), '0', 'the cancel step leaves it');
select is((select count(*) from jsonb_array_elements(api.svc_claim_sends(10, now())::jsonb) e where e ->> 'conversation_id' = 'cccccccc-cccc-4ccc-8ccc-000000000006'), 1::bigint, 'and the worker claims it');

-- A pick must not stop the nightly erasure of frozen profiles: the profile staff picked on a shared number is frozen at 16, and the job that erases it
-- still erases it (the pick on the thread goes to null) instead of failing on the thread's reference and rolling back every frozen profile of the tenant.
select is((select selected_lead_id::text from app.conversations where id = 'cccccccc-cccc-4ccc-8ccc-000000000005'), '77777777-7777-4777-8777-000000000010', 'staff have picked Manu on the shared number');
select is(api.svc_record_verified_dob('77777777-7777-4777-8777-000000000010', (current_date - interval '16 years')::date, current_date)::jsonb ->> 'status', 'frozen', 'a verified date of 16 freezes the profile staff picked');
select is(api.svc_erase_frozen(current_date + 20)::text, '{"erased": 1}', 'the nightly job erases it, and the thread''s pick does not stop it');
select is((select selected_lead_id::text from app.conversations where id = 'cccccccc-cccc-4ccc-8ccc-000000000005'), null, 'the thread stays, with no profile picked');

select * from finish();
rollback;
