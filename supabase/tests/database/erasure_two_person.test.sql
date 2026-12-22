-- R1-M12: erasure takes two people (blueprint 2.4, 7.30, C-6).
--   A. the first person: only the DPO, with a second factor, takes an erasure request forward; a legal hold stops it.
--   B. the second person: only a holder of privacy.erase_approve, with a second factor, and never the first approver or the person
--      who raised the request, even when one person holds both roles.
--   C. approval restricts the whole person at once: the profile and the profile merged into it, their indexes, their follow-ups,
--      their consents (withdrawn in the ledger, never edited); another person is untouched.
--   D. refusal restricts nothing. Nothing is audited away: every refusal and every change has its row.
begin;
select plan(73);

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

-- One college. Staff: 01 director, 02 administrator, 03 DPO, 04 team leader, 05 counsellor (owns the leads), 06 holds both the DPO
-- and the director role (the one person the two-person rule is really about).
insert into auth.users (id, email) values
  ('44444444-4444-4444-8444-000000000001', 'dir@erase.invalid'), ('44444444-4444-4444-8444-000000000002', 'adm@erase.invalid'),
  ('44444444-4444-4444-8444-000000000003', 'dpo@erase.invalid'), ('44444444-4444-4444-8444-000000000004', 'tl@erase.invalid'),
  ('44444444-4444-4444-8444-000000000005', 'cns@erase.invalid'), ('44444444-4444-4444-8444-000000000006', 'both@erase.invalid'),
  ('55555555-5555-4555-8555-000000000001', 'apl@erase.invalid');
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
insert into app.teams (id, tenant_id, name) values ('22222222-2222-4222-8222-000000000001', '11111111-1111-4111-8111-000000000001', 'Team A');
insert into app.staff_users (id, tenant_id, name) values
  ('44444444-4444-4444-8444-000000000001', '11111111-1111-4111-8111-000000000001', 'Dir'),
  ('44444444-4444-4444-8444-000000000002', '11111111-1111-4111-8111-000000000001', 'Adm'),
  ('44444444-4444-4444-8444-000000000003', '11111111-1111-4111-8111-000000000001', 'Dpo'),
  ('44444444-4444-4444-8444-000000000004', '11111111-1111-4111-8111-000000000001', 'Tl'),
  ('44444444-4444-4444-8444-000000000005', '11111111-1111-4111-8111-000000000001', 'Cns'),
  ('44444444-4444-4444-8444-000000000006', '11111111-1111-4111-8111-000000000001', 'Both');
insert into app.memberships (tenant_id, staff_user_id, role_id, team_id)
select '11111111-1111-4111-8111-000000000001', v.sid::uuid, (select id from app.roles where code = v.role), v.team::uuid
from (values
  ('44444444-4444-4444-8444-000000000001', 'DIR', null), ('44444444-4444-4444-8444-000000000002', 'ADM', null),
  ('44444444-4444-4444-8444-000000000003', 'DPO', null), ('44444444-4444-4444-8444-000000000004', 'TL', '22222222-2222-4222-8222-000000000001'),
  ('44444444-4444-4444-8444-000000000005', 'CNS', '22222222-2222-4222-8222-000000000001'),
  ('44444444-4444-4444-8444-000000000006', 'DPO', null), ('44444444-4444-4444-8444-000000000006', 'DIR', null)
) as v(sid, role, team);
insert into app.account_holders (id, tenant_id, kind) values ('55555555-5555-4555-8555-000000000001', '11111111-1111-4111-8111-000000000001', 'self');
insert into app.stages (tenant_id, code, name_en, name_hi, position, kind) values
  ('11111111-1111-4111-8111-000000000001', 'new', 'New', 'New', 10, 'open'),
  ('11111111-1111-4111-8111-000000000001', 'lost', 'Lost', 'Lost', 40, 'closed');

-- Lead 1 and lead 2 are one person (2 was merged into 1). Lead 3 is someone else. Lead 4 is under a legal hold.
insert into app.leads (id, tenant_id, enquiry_ref, first_name, last_name, phone_bidx, phone_masked, email_bidx, email_masked, owner_id, team_id, stage, created_at, updated_at, last_activity_at, duplicate_of, legal_hold) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'NA-27-ER0001', 'Asha', 'Rao', 'bidx-1', '98xxxxxx01', 'ebidx-1', 'a***@e***.com', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', now() - interval '800 days', now() - interval '700 days', now() - interval '700 days', null, false),
  ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000001', 'NA-27-ER0002', 'Asha', 'Rao', 'bidx-2', '98xxxxxx01', null, null, '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', now() - interval '400 days', now() - interval '100 days', now() - interval '100 days', '77777777-7777-4777-8777-000000000001', false),
  ('77777777-7777-4777-8777-000000000003', '11111111-1111-4111-8111-000000000001', 'NA-27-ER0003', 'Bhavna', 'Iyer', 'bidx-3', '97xxxxxx03', null, null, '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', now() - interval '30 days', now() - interval '30 days', now() - interval '30 days', null, false),
  ('77777777-7777-4777-8777-000000000004', '11111111-1111-4111-8111-000000000001', 'NA-27-ER0004', 'Chirag', 'Shah', 'bidx-4', '96xxxxxx04', null, null, '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', now() - interval '30 days', now() - interval '30 days', now() - interval '30 days', null, true);
insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view, consent_giver) values
  ('11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000001', '77777777-7777-4777-8777-000000000001', 'self', true, true, true);
insert into app.lead_contact (lead_id, tenant_id, phone_enc) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', decode('0102', 'hex')),
  ('77777777-7777-4777-8777-000000000003', '11111111-1111-4111-8111-000000000001', decode('0304', 'hex'));
insert into app.guardians (tenant_id, lead_id, relation, name, phone_enc, email_enc) values
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'mother', 'Meena', decode('0102', 'hex'), decode('0102', 'hex')),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000002', 'father', 'Ravi', decode('0102', 'hex'), decode('0102', 'hex')),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000003', 'mother', 'Sana', decode('0304', 'hex'), decode('0304', 'hex'));
-- Written long before the latest activity, so they do not move the floor date the assertions below count from.
update app.guardians set created_at = now() - interval '400 days', updated_at = now() - interval '400 days';
insert into app.tasks (tenant_id, lead_id, due_at, assignee_id) values
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', now() + interval '1 day', '44444444-4444-4444-8444-000000000005'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000002', now() + interval '2 day', '44444444-4444-4444-8444-000000000005'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000003', now() + interval '1 day', '44444444-4444-4444-8444-000000000005');
insert into app.consent_notices (id, tenant_id, version, language, body) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000001', '11111111-1111-4111-8111-000000000001', 1, 'en',
   '{"title":"t","intro":"i","withdrawal":"w","fields":[{"key":"name","label":"Name"}],"purposes":[{"purpose":"counselling_contact","label":"c","detail":"d","required":true},{"purpose":"marketing_whatsapp","label":"m","detail":"d","required":false},{"purpose":"marketing_email","label":"e","detail":"d","required":false}]}');
insert into app.consents (tenant_id, lead_id, purpose, given_at, notice_id, channel) values
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'counselling_contact', now() - interval '800 days', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'web_enquiry'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'marketing_whatsapp', now() - interval '800 days', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'web_enquiry'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000002', 'marketing_email', now() - interval '400 days', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'web_enquiry'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000003', 'counselling_contact', now() - interval '30 days', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'web_enquiry');
-- The profile's own last activity, the date the floor counts from, is the later of its dates: 100 days ago for the merged lead.

-- Requests. 1: erasure of lead 1 raised by the DPO. 2: erasure of lead 3 raised by the DPO (to be refused). 3: erasure of lead 4 (held).
-- 4: an access request. 5: an erasure of lead 3 raised in the portal (nobody has checked it yet). 6: erasure by the person who holds both roles.
insert into app.privacy_requests (id, tenant_id, kind, lead_id, enquiry_ref, requester_id, raised_by, verification_method, due_at, created_by) values
  ('88888888-8888-4888-8888-000000000001', '11111111-1111-4111-8111-000000000001', 'erasure', '77777777-7777-4777-8777-000000000001', 'NA-27-ER0001', null, 'dpo', 'enquiry_ref_otp', now() + interval '90 days', '44444444-4444-4444-8444-000000000003'),
  ('88888888-8888-4888-8888-000000000002', '11111111-1111-4111-8111-000000000001', 'erasure', '77777777-7777-4777-8777-000000000003', 'NA-27-ER0003', null, 'dpo', 'enquiry_ref_otp', now() + interval '90 days', '44444444-4444-4444-8444-000000000003'),
  ('88888888-8888-4888-8888-000000000003', '11111111-1111-4111-8111-000000000001', 'erasure', '77777777-7777-4777-8777-000000000004', 'NA-27-ER0004', null, 'dpo', 'enquiry_ref_otp', now() + interval '90 days', '44444444-4444-4444-8444-000000000003'),
  ('88888888-8888-4888-8888-000000000004', '11111111-1111-4111-8111-000000000001', 'access', '77777777-7777-4777-8777-000000000003', 'NA-27-ER0003', null, 'dpo', 'enquiry_ref_otp', now() + interval '90 days', '44444444-4444-4444-8444-000000000003'),
  ('88888888-8888-4888-8888-000000000006', '11111111-1111-4111-8111-000000000001', 'erasure', '77777777-7777-4777-8777-000000000003', 'NA-27-ER0003', null, 'dpo', 'enquiry_ref_otp', now() + interval '90 days', '44444444-4444-4444-8444-000000000006');
create temp table before_counts as select (select count(*) from app.audit_log) as audit_rows, (select count(*) from app.consents) as ledger_rows;

-- ---- A. the first person ------------------------------------------------------------------------------------------------
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.submit_erasure('88888888-8888-4888-8888-000000000001'))->>'code'$$), 'not_permitted', 'a counsellor cannot take an erasure forward');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.submit_erasure('88888888-8888-4888-8888-000000000001'))->>'code'$$), 'not_permitted', 'nor can the director');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.submit_erasure('88888888-8888-4888-8888-000000000001'))->>'code'$$), 'not_permitted', 'nor the administrator');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal1', $$select (api.submit_erasure('88888888-8888-4888-8888-000000000001'))->>'code'$$), 'not_permitted', 'the DPO needs a second factor');
select is(pg_temp.val(null, null, $$select (api.submit_erasure('88888888-8888-4888-8888-000000000001'))->>'code'$$), 'error:42501', 'a request with no sign-in cannot call it');
select is((select count(*) from app.audit_log where action = 'access_denied' and detail ->> 'kind' = 'erasure_submit') , 4::bigint, 'each of the four refusals is in the audit log');
select is((select status from app.privacy_requests where id = '88888888-8888-4888-8888-000000000001'), 'open', 'and the request has not moved');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (api.submit_erasure('88888888-8888-4888-8888-000000000004'))->>'code'$$), 'unknown_request', 'a request that is not an erasure cannot be submitted as one');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (api.set_legal_hold('77777777-7777-4777-8777-000000000004', true))->>'set'$$), 'true', 'the DPO sets a legal hold');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (api.submit_erasure('88888888-8888-4888-8888-000000000003'))->>'code'$$), 'legal_hold', 'a profile under a legal hold cannot be taken forward');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.set_legal_hold('77777777-7777-4777-8777-000000000003', true))->>'code'$$), 'not_permitted', 'a counsellor cannot set a legal hold');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (api.submit_erasure('88888888-8888-4888-8888-000000000001'))->>'submitted'$$), 'true', 'the DPO takes request 1 forward');
select is((select status || '|' || first_approver_id::text from app.privacy_requests where id = '88888888-8888-4888-8888-000000000001'), 'awaiting_second|44444444-4444-4444-8444-000000000003', 'it now awaits a second person, and names the first');
select is((select erasure_state from app.leads where id = '77777777-7777-4777-8777-000000000001'), 'none', 'nothing is restricted until the second person approves');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (api.submit_erasure('88888888-8888-4888-8888-000000000001'))->>'code'$$), 'not_open', 'it cannot be taken forward twice');

-- ---- B. the second person -----------------------------------------------------------------------------------------------
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (api.decide_erasure('88888888-8888-4888-8888-000000000001', true))->>'code'$$), 'not_permitted', 'the DPO cannot approve their own request: the DPO does not hold the approval');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.decide_erasure('88888888-8888-4888-8888-000000000001', true))->>'code'$$), 'not_permitted', 'a counsellor cannot approve');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.decide_erasure('88888888-8888-4888-8888-000000000001', true))->>'code'$$), 'not_permitted', 'the administrator cannot approve');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal1', $$select (api.decide_erasure('88888888-8888-4888-8888-000000000001', true))->>'code'$$), 'not_permitted', 'the director needs a second factor');
select is((select erasure_state from app.leads where id = '77777777-7777-4777-8777-000000000001'), 'none', 'none of the four refusals restricted anything');
-- Request 1's creator is the DPO (03), who is not 06. The person who holds both roles (06) raised request 6 and takes it forward: they cannot then approve it.
select is(pg_temp.val('44444444-4444-4444-8444-000000000006', 'aal2', $$select (api.submit_erasure('88888888-8888-4888-8888-000000000006'))->>'submitted'$$), 'true', 'the person who holds both roles takes their own request forward');
select is(pg_temp.val('44444444-4444-4444-8444-000000000006', 'aal2', $$select (api.decide_erasure('88888888-8888-4888-8888-000000000006', true))->>'code'$$), 'same_person', 'and cannot also approve it: the second person is never the first');
select is((select count(*) from app.audit_log where action = 'access_denied' and detail ->> 'kind' = 'erasure_decide' and detail ->> 'code' = 'same_person'), 1::bigint, 'the refusal for the same person is in the audit log');
select is((select status from app.privacy_requests where id = '88888888-8888-4888-8888-000000000006'), 'awaiting_second', 'and the request is still waiting');
-- The table says so too, for any writer: the second approver may not be the first approver or the person who raised it.
select throws_ok($$ update app.privacy_requests set second_approver_id = first_approver_id, second_approved_at = now(), status = 'approved' where id = '88888888-8888-4888-8888-000000000006' $$, '23514', null, 'the table refuses a second approver who is the first approver');
select throws_ok($$ update app.privacy_requests set first_approver_id = '44444444-4444-4444-8444-000000000001', second_approver_id = created_by, second_approved_at = now(), status = 'approved' where id = '88888888-8888-4888-8888-000000000006' $$, '23514', null, 'and one who is the person who raised it');
select throws_ok($$ update app.privacy_requests set status = 'approved' where id = '88888888-8888-4888-8888-000000000006' $$, '23514', null, 'and an approval with no second approver at all');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.decide_erasure('88888888-8888-4888-8888-000000000002', true))->>'code'$$), 'not_awaiting', 'a request that was never taken forward cannot be approved');

-- ---- C. approval -----------------------------------------------------------------------------------------------------------
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.list_erasure_approvals())->'approvals'->0->>'enquiry_ref'$$), 'NA-27-ER0001', 'the director sees the request awaiting them, by its reference');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.list_erasure_approvals())::text ~* '(Asha|Rao|98xxxx|bidx)'$$), 'false', 'and sees no name or contact of the person');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (api.list_erasure_approvals())->>'code'$$), 'not_permitted', 'the DPO does not see the approvals list');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.decide_erasure('88888888-8888-4888-8888-000000000001', true))->>'status'$$), 'approved', 'the director approves request 1');
select is((select count(*) from app.leads where erasure_state = 'restricted'), 2::bigint, 'the profile and the profile merged into it are restricted, nobody else');
select is((select string_agg(enquiry_ref, ',' order by enquiry_ref) from app.leads where erasure_state = 'restricted'), 'NA-27-ER0001,NA-27-ER0002', 'those two');
select is((select count(*) from app.leads where erasure_state = 'restricted' and restricted_at is not null and erasure_request_id = '88888888-8888-4888-8888-000000000001' and phone_bidx is null and phone_masked is null and email_bidx is null and email_masked is null), 2::bigint, 'they say when and why, and their indexes and masked copies are cleared');
select is((select erase_after - current_date from app.leads where id = '77777777-7777-4777-8777-000000000001'), 0 - 100 + 365 + 0, 'the floor of the person counts from the latest activity on any of their profiles (the merged one, 100 days ago): 265 days ahead');
select is((select erase_after - current_date from app.leads where id = '77777777-7777-4777-8777-000000000002'), 0 - 100 + 365 + 0, 'and it is the same date on the merged profile: neither is deleted before the other''s year is up');
select is((select count(*) from app.lead_contact where lead_id in ('77777777-7777-4777-8777-000000000001', '77777777-7777-4777-8777-000000000002')), 0::bigint, 'the contact ciphertext of both profiles is deleted at once, not kept to the floor');
select is((select count(*) from app.lead_contact where lead_id = '77777777-7777-4777-8777-000000000003'), 1::bigint, 'the other person keeps theirs');
select is((select count(*) || '|' || count(phone_enc) || '|' || count(email_enc) || '|' || count(name) from app.guardians where lead_id in ('77777777-7777-4777-8777-000000000001', '77777777-7777-4777-8777-000000000002')), '2|0|0|2', 'the guardians of both profiles keep their rows and names and lose their phone and email');
select is((select count(phone_enc) || '|' || count(email_enc) from app.guardians where lead_id = '77777777-7777-4777-8777-000000000003'), '1|1', 'the other person''s guardian keeps both');
select is((select count(*) from app.audit_log where action = 'delete' and table_name = 'lead_contact' and row_id = '77777777-7777-4777-8777-000000000001'), 1::bigint, 'and the deletion is an audit row');
select is((select count(*) from app.tasks where status = 'cancelled'), 2::bigint, 'the follow-ups of both profiles are cancelled');
select is((select count(*) from app.tasks where status = 'open' and lead_id = '77777777-7777-4777-8777-000000000003'), 1::bigint, 'the other person keeps theirs');
select is((select count(*) from app.consents where channel = 'erasure'), 3::bigint, 'three consents were still given: three withdrawals in the ledger, on the profile each was given on');
select is((select string_agg(lead_id::text || ':' || purpose, ',' order by lead_id, purpose) from app.consents where channel = 'erasure'), '77777777-7777-4777-8777-000000000001:counselling_contact,77777777-7777-4777-8777-000000000001:marketing_whatsapp,77777777-7777-4777-8777-000000000002:marketing_email', 'which ones');
select is((select count(*) from app.consents) - (select ledger_rows from before_counts), 3::bigint, 'the ledger only grew: its earlier rows are as they were');
select is((select count(*) from app.consents where lead_id = '77777777-7777-4777-8777-000000000003' and withdrawn_at is not null), 0::bigint, 'the other person gave consent and still has it');
select is((select second_approver_id::text || '|' || status from app.privacy_requests where id = '88888888-8888-4888-8888-000000000001'), '44444444-4444-4444-8444-000000000001|approved', 'the request names the second approver');
select is((select actions_taken::text from app.privacy_requests where id = '88888888-8888-4888-8888-000000000001'), '["restricted", "contact_deleted", "consents_withdrawn", "follow_ups_cancelled"]', 'and what was done, by name');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.decide_erasure('88888888-8888-4888-8888-000000000001', true))->>'code'$$), 'not_awaiting', 'an approved request cannot be approved again');
-- No client can flip the state by hand.
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$update app.leads set erasure_state = 'restricted', restricted_at = now() where id = '77777777-7777-4777-8777-000000000003' returning 'changed'$$), 'error:42501', 'a counsellor cannot restrict a profile by hand');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$update app.leads set legal_hold = true where id = '77777777-7777-4777-8777-000000000003' returning 'changed'$$), 'error:42501', 'nor set a legal hold by hand');

-- ---- D. refusal ------------------------------------------------------------------------------------------------------------
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (api.submit_erasure('88888888-8888-4888-8888-000000000002'))->>'submitted'$$), 'true', 'the DPO takes request 2 forward');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.decide_erasure('88888888-8888-4888-8888-000000000002', false))->>'status'$$), 'open', 'the director refuses it: it goes back to the DPO, open');
select is((select status || '|' || coalesce(outcome, '-') || '|' || (closed_at is null)::text || '|' || (first_approver_id is null)::text || '|' || actions_taken::text from app.privacy_requests where id = '88888888-8888-4888-8888-000000000002'), 'open|-|true|true|["returned_by_director"]', 'not closed, not yet sent on, and says by name that the director sent it back');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (api.respond_privacy_request('88888888-8888-4888-8888-000000000002', 'refused', decode('77', 'hex')))->>'responded'$$), 'true', 'the DPO answers the person the usual way');
select is((select status || '|' || outcome || '|' || (closed_at is not null)::text from app.privacy_requests where id = '88888888-8888-4888-8888-000000000002'), 'rejected|refused|true', 'and that closes it as refused');
select is((select erasure_state from app.leads where id = '77777777-7777-4777-8777-000000000003'), 'none', 'and nothing was restricted');

-- ---- audit ------------------------------------------------------------------------------------------------------------------
select ok((select count(*) from app.audit_log) > (select audit_rows from before_counts) + 10, 'the log grew by the refusals, the requests and the profile changes');
select is((select count(*) from app.audit_log where table_name = 'leads' and action = 'update' and 'erasure_state' = any (fields)), 2::bigint, 'each restricted profile has an audit row naming the column');
select is((select count(*) from app.audit_log where table_name = 'privacy_requests' and action = 'update' and 'second_approver_id' = any (fields)), 1::bigint, 'the approval has an audit row naming the column');
select is((select count(*) from app.audit_log a where a::text ~* '(Asha|Rao|98xxxxxx|bidx-)'), 0::bigint, 'and no audit row carries a name, a masked number or an index');
select is((select ok from app.verify_audit_chain()), true, 'the audit chain still verifies');

-- ---- E. a legal hold placed after the request was sent: approving is refused, and nothing is deleted ----------------------------------
-- Request 6 (lead 3) has waited since section B. The DPO places a hold on the person while it waits; the director then approves, from a
-- page that was loaded before, or by calling the function directly.
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (api.set_legal_hold('77777777-7777-4777-8777-000000000003', true))->>'set'$$), 'true', 'the DPO places a legal hold on lead 3 while its erasure waits');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.decide_erasure('88888888-8888-4888-8888-000000000006', true))->>'code'$$), 'legal_hold', 'the director cannot approve it: a legal hold stands');
select is((select r.status || '|' || l.erasure_state || '|' || (select count(*) from app.lead_contact c where c.lead_id = l.id)::text || '|' || l.legal_hold::text from app.privacy_requests r join app.leads l on l.id = r.lead_id where r.id = '88888888-8888-4888-8888-000000000006'), 'awaiting_second|none|1|true', 'the request still waits, the profile is not restricted, its contact is kept and the hold stands');
select is((select count(*) from app.audit_log where action = 'delete' and table_name = 'lead_contact' and row_id = '77777777-7777-4777-8777-000000000003'), 0::bigint, 'and no contact was deleted');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.decide_erasure('88888888-8888-4888-8888-000000000006', false))->>'status'$$), 'open', 'the director can still refuse it: it goes back to the DPO');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (api.submit_erasure('88888888-8888-4888-8888-000000000006'))->>'code'$$), 'legal_hold', 'and it cannot be sent again while the hold stands');
-- Once the hold is lifted it goes through again, and the return stays in what was done.
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (api.set_legal_hold('77777777-7777-4777-8777-000000000003', false))->>'set'$$), 'true', 'the DPO lifts the hold');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (api.submit_erasure('88888888-8888-4888-8888-000000000006'))->>'submitted'$$) || '|' || pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.decide_erasure('88888888-8888-4888-8888-000000000006', true))->>'status'$$), 'true|approved', 'sent again and approved');
select is((select actions_taken::text from app.privacy_requests where id = '88888888-8888-4888-8888-000000000006'), '["returned_by_director", "restricted", "contact_deleted", "consents_withdrawn", "follow_ups_cancelled"]', 'the earlier return is kept in what was done');

select * from finish();
rollback;
