-- R1-M12 meets R1-M10: an approved erasure and the messaging data keyed by the person's number (R1-M10 followup 11), and what the
-- send path does with a profile that is restricted and has no contact row left.
--   A. approval: the person's queued sends are cancelled, the conversation of a number only they held loses the number (a
--      placeholder takes its place) and the words that belong to no profile, the raw events of that number are emptied. A number a
--      live profile outside the family also holds keeps its thread, its events and its words (the other person's), and only stops pointing
--      at the erased profile.
--   B. the send path on a restricted profile with no lead_contact row: the staff queue, the claim, the cancel step and the staff list all answer
--      cleanly (a refusal, a cancellation with a code, an empty list), never an error.
--   C. the purge deletes a profile that a conversation had selected and an account a conversation belonged to, and leaves the thread.
--   D. withdrawals not yet applied is a count taken from the real queue.
begin;
select plan(32);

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
    reset role;
    perform set_config('request.jwt.claims', '', true);
    return 'error:' || v_state;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v;
end
$fn$;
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
    reset role;
    perform set_config('request.jwt.claims', '', true);
    return 'error:' || v_state;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v;
end
$fn$;

-- Staff: 01 director, 03 DPO, 05 counsellor of team A (owns every lead). Accounts: 61 for Asha, 62 for Bram.
insert into auth.users (id, email) values
  ('44444444-4444-4444-8444-000000000001', 'dir@em.invalid'), ('44444444-4444-4444-8444-000000000003', 'dpo@em.invalid'), ('44444444-4444-4444-8444-000000000005', 'cns@em.invalid'),
  ('55555555-5555-4555-8555-000000000061', 'asha@em.invalid'), ('55555555-5555-4555-8555-000000000062', 'bram@em.invalid');
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
insert into app.teams (id, tenant_id, name) values ('22222222-2222-4222-8222-000000000001', '11111111-1111-4111-8111-000000000001', 'Team A');
insert into app.staff_users (id, tenant_id, name) values
  ('44444444-4444-4444-8444-000000000001', '11111111-1111-4111-8111-000000000001', 'Dir'),
  ('44444444-4444-4444-8444-000000000003', '11111111-1111-4111-8111-000000000001', 'Dpo'),
  ('44444444-4444-4444-8444-000000000005', '11111111-1111-4111-8111-000000000001', 'Cns');
insert into app.memberships (tenant_id, staff_user_id, role_id, team_id)
select '11111111-1111-4111-8111-000000000001', v.sid::uuid, (select id from app.roles where code = v.role), v.team::uuid
from (values
  ('44444444-4444-4444-8444-000000000001', 'DIR', null), ('44444444-4444-4444-8444-000000000003', 'DPO', null),
  ('44444444-4444-4444-8444-000000000005', 'CNS', '22222222-2222-4222-8222-000000000001')
) as v(sid, role, team);
insert into app.stages (tenant_id, code, name_en, name_hi, position, kind) values
  ('11111111-1111-4111-8111-000000000001', 'new', 'New', 'New', 10, 'open'),
  ('11111111-1111-4111-8111-000000000001', 'lost', 'Lost', 'Lost', 40, 'closed');
insert into app.account_holders (id, tenant_id, kind) values
  ('55555555-5555-4555-8555-000000000061', '11111111-1111-4111-8111-000000000001', 'self'),
  ('55555555-5555-4555-8555-000000000062', '11111111-1111-4111-8111-000000000001', 'self');

-- Asha (1) holds a number nobody else does. Bram (2) and Chitra (3) are siblings on one number; Dev (4) is on his own.
insert into app.leads (id, tenant_id, enquiry_ref, first_name, phone_bidx, phone_masked, owner_id, team_id, stage, dob_declared, created_at, updated_at, last_activity_at) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'NA-27-EM0001', 'Asha', 'bx1', '98xxxxxx01', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', (current_date - interval '25 years')::date, now() - interval '30 days', now() - interval '30 days', now() - interval '30 days'),
  ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000001', 'NA-27-EM0002', 'Bram', 'bx2', '97xxxxxx02', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', (current_date - interval '25 years')::date, now() - interval '30 days', now() - interval '30 days', now() - interval '30 days'),
  ('77777777-7777-4777-8777-000000000003', '11111111-1111-4111-8111-000000000001', 'NA-27-EM0003', 'Chitra', 'bx2', '97xxxxxx02', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', (current_date - interval '25 years')::date, now() - interval '30 days', now() - interval '30 days', now() - interval '30 days'),
  ('77777777-7777-4777-8777-000000000004', '11111111-1111-4111-8111-000000000001', 'NA-27-EM0004', 'Dev', 'bx4', '96xxxxxx04', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', (current_date - interval '25 years')::date, now() - interval '30 days', now() - interval '30 days', now() - interval '30 days');
insert into app.lead_contact (lead_id, tenant_id, phone_enc)
select id, '11111111-1111-4111-8111-000000000001', decode('aa0' || right(enquiry_ref, 1), 'hex') from app.leads;
insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view, consent_giver) values
  ('11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000061', '77777777-7777-4777-8777-000000000001', 'self', true, true, true),
  ('11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000062', '77777777-7777-4777-8777-000000000002', 'self', true, true, true);
insert into app.consent_notices (id, tenant_id, version, language, body) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000001', '11111111-1111-4111-8111-000000000001', 1, 'en',
   '{"title":"t","intro":"i","withdrawal":"w","fields":[{"key":"name","label":"Name"}],"purposes":[{"purpose":"counselling_contact","label":"c","detail":"d","required":true},{"purpose":"marketing_whatsapp","label":"m","detail":"d","required":false}]}');
insert into app.consents (tenant_id, lead_id, purpose, given_at, notice_id, channel)
select '11111111-1111-4111-8111-000000000001', l.id, 'counselling_contact', now() - interval '30 days', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'web_enquiry' from app.leads l;
insert into app.templates (id, tenant_id, code, name, channel, language, category, body, variable_count, consent_purpose, wa_template_name, wa_approval_status, active) values
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000001', '11111111-1111-4111-8111-000000000001', 'wa_update', 'Update', 'whatsapp', 'en', 'utility', 'Hi {{1}}, an update.', 1, 'counselling_contact', 'wa_update', 'approved', true);

-- The conversations of the numbers: 91 is Asha's (her account's, and she is the profile selected in it), 92 is the siblings' (Bram's account's,
-- Bram selected), 94 is Dev's. Lines: one that belongs to no profile yet and one on Asha's; one of the siblings' that belongs to no profile.
insert into app.conversations (id, tenant_id, channel, phone_bidx, phone_masked, phone_enc, account_holder_id, selected_lead_id, first_inbound_at, last_inbound_at, unread_count) values
  ('cccccccc-cccc-4ccc-8ccc-000000000091', '11111111-1111-4111-8111-000000000001', 'whatsapp', 'bx1', '98xxxxxx01', decode('c091', 'hex'), '55555555-5555-4555-8555-000000000061', '77777777-7777-4777-8777-000000000001', now(), now(), 2),
  ('cccccccc-cccc-4ccc-8ccc-000000000092', '11111111-1111-4111-8111-000000000001', 'whatsapp', 'bx2', '97xxxxxx02', decode('c092', 'hex'), '55555555-5555-4555-8555-000000000062', '77777777-7777-4777-8777-000000000002', now(), now(), 1),
  ('cccccccc-cccc-4ccc-8ccc-000000000094', '11111111-1111-4111-8111-000000000001', 'whatsapp', 'bx4', '96xxxxxx04', decode('c094', 'hex'), null, null, now(), now(), 0);
insert into app.interactions (id, tenant_id, lead_id, conversation_id, kind, direction, body_enc, actor_kind) values
  ('dddddddd-dddd-4ddd-8ddd-000000000001', '11111111-1111-4111-8111-000000000001', null, 'cccccccc-cccc-4ccc-8ccc-000000000091', 'whatsapp', 'inbound', decode('0b01', 'hex'), 'system'),
  ('dddddddd-dddd-4ddd-8ddd-000000000002', '11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'cccccccc-cccc-4ccc-8ccc-000000000091', 'whatsapp', 'inbound', decode('0b02', 'hex'), 'system'),
  ('dddddddd-dddd-4ddd-8ddd-000000000003', '11111111-1111-4111-8111-000000000001', null, 'cccccccc-cccc-4ccc-8ccc-000000000092', 'whatsapp', 'inbound', decode('0b03', 'hex'), 'system');
insert into app.inbound_events (id, tenant_id, provider, event_id, kind, phone_bidx, payload_enc) values
  ('eeeeeeee-eeee-4eee-8eee-000000000001', '11111111-1111-4111-8111-000000000001', 'whatsapp', 'ev-1a', 'message', 'bx1', decode('0e01', 'hex')),
  ('eeeeeeee-eeee-4eee-8eee-000000000002', '11111111-1111-4111-8111-000000000001', 'whatsapp', 'ev-1b', 'message', 'bx1', decode('0e02', 'hex')),
  ('eeeeeeee-eeee-4eee-8eee-000000000003', '11111111-1111-4111-8111-000000000001', 'whatsapp', 'ev-2a', 'message', 'bx2', decode('0e03', 'hex')),
  ('eeeeeeee-eeee-4eee-8eee-000000000004', '11111111-1111-4111-8111-000000000001', 'whatsapp', 'ev-4a', 'message', 'bx4', decode('0e04', 'hex'));
-- Queued sends: one for Asha (due now), one for Chitra and one for Dev (tomorrow, so the claim below does not pick them up).
insert into app.message_sends (id, tenant_id, lead_id, channel, template_id, vars_enc, var_count, purpose, dest_bidx, scheduled_at) values
  ('ffffffff-ffff-4fff-8fff-000000000001', '11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'whatsapp', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001', decode('0f01', 'hex'), 1, 'counselling_contact', 'bx1', now() - interval '1 minute'),
  ('ffffffff-ffff-4fff-8fff-000000000003', '11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000003', 'whatsapp', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001', decode('0f03', 'hex'), 1, 'counselling_contact', 'bx2', now() + interval '1 day'),
  ('ffffffff-ffff-4fff-8fff-000000000004', '11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000004', 'whatsapp', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001', decode('0f04', 'hex'), 1, 'counselling_contact', 'bx4', now() + interval '1 day');
-- Requests: erasure of Asha (1) and of Bram (2), both raised by the DPO.
insert into app.privacy_requests (id, tenant_id, kind, lead_id, enquiry_ref, requester_id, raised_by, verification_method, due_at, created_by) values
  ('88888888-8888-4888-8888-000000000001', '11111111-1111-4111-8111-000000000001', 'erasure', '77777777-7777-4777-8777-000000000001', 'NA-27-EM0001', null, 'dpo', 'enquiry_ref_otp', now() + interval '90 days', '44444444-4444-4444-8444-000000000003'),
  ('88888888-8888-4888-8888-000000000002', '11111111-1111-4111-8111-000000000001', 'erasure', '77777777-7777-4777-8777-000000000002', 'NA-27-EM0002', null, 'dpo', 'enquiry_ref_otp', now() + interval '90 days', '44444444-4444-4444-8444-000000000003');

-- ---- A. approval ------------------------------------------------------------------------------------------------------------------
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (api.submit_erasure('88888888-8888-4888-8888-000000000001'))->>'submitted'$$), 'true', 'the DPO takes Asha''s erasure forward');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.decide_erasure('88888888-8888-4888-8888-000000000001', true))->>'status'$$), 'approved', 'the director approves it');
select is((select status || ':' || cancel_code from app.message_sends where id = 'ffffffff-ffff-4fff-8fff-000000000001'), 'cancelled:lead_unavailable', 'the message queued for her is cancelled by the approval, with the code the send guard gives');
select is((select count(*) from app.message_sends where status = 'queued'), 2::bigint, 'and the other two people''s messages are still queued');
select is((select octet_length(phone_enc)::text || '|' || (phone_bidx <> 'bx1')::text || '|' || phone_masked || '|' || (text_purged_at is not null)::text || '|' || unread_count::text || '|' || coalesce(account_holder_id::text, '-') || '|' || coalesce(selected_lead_id::text, '-')
           from app.conversations where id = 'cccccccc-cccc-4ccc-8ccc-000000000091'),
          '0|true|xxxx|true|0|-|-', 'the thread of her number loses the number (the ciphertext is empty and a placeholder takes the blind index and mask), is marked purged, and points at neither her nor her account');
select is((select body_enc is null from app.interactions where id = 'dddddddd-dddd-4ddd-8ddd-000000000001'), true, 'the words of that thread that belong to no profile are gone');
select is((select body_enc is not null from app.interactions where id = 'dddddddd-dddd-4ddd-8ddd-000000000002'), true, 'the line on her own profile stays with the profile, which the purge deletes at the floor, as every note on it');
select is((select count(*) from app.inbound_events where event_id in ('ev-1a', 'ev-1b') and octet_length(payload_enc) = 0 and phone_bidx is null), 2::bigint, 'the raw events of her number are emptied (they held the number and the words) and lose the index');
select is((select count(*) from app.inbound_events where event_id in ('ev-1a', 'ev-1b')), 2::bigint, 'but the rows stay, so a provider that retries is still recognised');
select is((select count(*) from app.inbound_events where phone_bidx in ('bx2', 'bx4') and octet_length(payload_enc) > 0), 2::bigint, 'the events of other numbers are untouched');
select is((select octet_length(phone_enc) from app.conversations where id = 'cccccccc-cccc-4ccc-8ccc-000000000094'), 2, 'so is another person''s thread');
select is((select actions_taken @> '["messaging_cleared", "sends_cancelled"]'::jsonb from app.privacy_requests where id = '88888888-8888-4888-8888-000000000001'), true, 'the request says by name what was done about messages');

-- Bram: his number is also Chitra's, who is not erased.
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (api.submit_erasure('88888888-8888-4888-8888-000000000002'))->>'submitted'$$), 'true', 'the DPO takes Bram''s erasure forward');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.decide_erasure('88888888-8888-4888-8888-000000000002', true))->>'status'$$), 'approved', 'and the director approves it');
select is((select octet_length(phone_enc)::text || '|' || phone_bidx || '|' || (text_purged_at is null)::text from app.conversations where id = 'cccccccc-cccc-4ccc-8ccc-000000000092'), '2|bx2|true', 'the siblings'' thread is kept whole: Chitra holds the number');
select is((select (account_holder_id is null)::text || '|' || (selected_lead_id is null)::text from app.conversations where id = 'cccccccc-cccc-4ccc-8ccc-000000000092'), 'false|true', 'it no longer selects Bram, and still belongs to his account until that account goes');
select is((select body_enc is not null from app.interactions where id = 'dddddddd-dddd-4ddd-8ddd-000000000003'), true, 'the words in it stay');
select is((select count(*) from app.inbound_events where phone_bidx = 'bx2' and octet_length(payload_enc) > 0), 1::bigint, 'and the raw event of the shared number');
select is((select status from app.message_sends where id = 'ffffffff-ffff-4fff-8fff-000000000003'), 'queued', 'and the message queued for Chitra on that number');
select is((select actions_taken @> '["messaging_cleared"]'::jsonb from app.privacy_requests where id = '88888888-8888-4888-8888-000000000002'), false, 'Bram''s request does not claim a clearing that did not happen');

-- ---- B. the send path on a restricted profile with no contact row ----------------------------------------------------------------------
select is((select count(*) from app.lead_contact where lead_id in ('77777777-7777-4777-8777-000000000001', '77777777-7777-4777-8777-000000000002')), 0::bigint, 'both erased profiles have no contact row left');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.queue_message('77777777-7777-4777-8777-000000000001', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001', decode('0f09', 'hex'), 1))->>'code'$$), 'no_access', 'staff cannot queue a message for it: it answers as a profile that is not there');
select is((select count(*) from app.message_sends where lead_id = '77777777-7777-4777-8777-000000000001'), 1::bigint, 'and nothing was queued');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select count(*)::text from api.lead_sends('77777777-7777-4777-8777-000000000001')$$), '0', 'staff see no sends listed for it');
-- A send that reached the queue after the approval (a race): the claim and the cancel step meet a restricted profile with no contact row.
insert into app.message_sends (id, tenant_id, lead_id, channel, template_id, vars_enc, var_count, purpose, dest_bidx, scheduled_at) values
  ('ffffffff-ffff-4fff-8fff-000000000011', '11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'whatsapp', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001', decode('0f01', 'hex'), 1, 'counselling_contact', 'bx1', now() - interval '1 minute'),
  ('ffffffff-ffff-4fff-8fff-000000000012', '11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000002', 'whatsapp', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001', decode('0f02', 'hex'), 1, 'counselling_contact', 'bx2', now() - interval '1 minute');
select is(pg_temp.svc($$select (api.svc_cancel_blocked_sends())->>'cancelled'$$), '2', 'the cancel step cancels both, without an error');
select is((select string_agg(cancel_code, ',' order by id) from app.message_sends where id in ('ffffffff-ffff-4fff-8fff-000000000011', 'ffffffff-ffff-4fff-8fff-000000000012')), 'lead_unavailable,lead_unavailable', 'each with the reason');
insert into app.message_sends (id, tenant_id, lead_id, channel, template_id, vars_enc, var_count, purpose, dest_bidx, scheduled_at) values
  ('ffffffff-ffff-4fff-8fff-000000000013', '11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'whatsapp', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001', decode('0f01', 'hex'), 1, 'counselling_contact', 'bx1', now() - interval '1 minute');
select is(pg_temp.svc($$select jsonb_array_length(api.svc_claim_sends(10))::text$$), '0', 'the claim returns nothing for it, without an error');
select is((select status || ':' || cancel_code from app.message_sends where id = 'ffffffff-ffff-4fff-8fff-000000000013'), 'cancelled:lead_unavailable', 'and cancels it with the reason, before any contact is looked up');

-- ---- C. the purge -----------------------------------------------------------------------------------------------------------------------
select is(pg_temp.svc($$select (api.svc_purge_run(now() + interval '400 days', array['77777777-7777-4777-8777-000000000001', '77777777-7777-4777-8777-000000000002']::uuid[]))->>'deleted_by_erasure'$$), '2', 'the purge deletes both erased profiles, though threads once pointed at them and at their accounts');
select is((select count(*) from app.conversations where id in ('cccccccc-cccc-4ccc-8ccc-000000000091', 'cccccccc-cccc-4ccc-8ccc-000000000092')), 2::bigint, 'and leaves the threads (the first is emptied, the second is the siblings'')');
select is((select count(*) from app.conversations where account_holder_id in ('55555555-5555-4555-8555-000000000061', '55555555-5555-4555-8555-000000000062')), 0::bigint, 'with no account left to point at');
select is((select count(*) from app.account_holders where id in ('55555555-5555-4555-8555-000000000061', '55555555-5555-4555-8555-000000000062')), 0::bigint, 'the two accounts went with their profiles');

select * from finish();
rollback;
