-- R1-M12 meets R1-M7: what an approved erasure leaves of the parent path and the turning-18 handover.
--   A. the person's own list of profiles (api.my_profiles) does not show a restricted profile, to the person or to their parent.
--   B. the adult cannot give a consent of their own on a restricted profile.
--   C. an open handover case of an erased profile is gone with the contact the student sealed on it, and the daily scan does not open
--      one again; a profile that is not erased still gets its case.
--   D. the lookups by reference (claim a staff-made profile, start the claim at 18, add a child again) find nothing of an erased or
--      frozen profile: the same answer as for a reference that does not exist, and nothing written.
begin;
select plan(36);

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

-- Staff: 01 director, 03 DPO. Accounts: 61 is Asha's, 62 is Dev's (both self), 55 is a verified parent of Bram and Chitra.
insert into auth.users (id, email) values
  ('44444444-4444-4444-8444-000000000001', 'dir@eh.invalid'), ('44444444-4444-4444-8444-000000000003', 'dpo@eh.invalid'),
  ('55555555-5555-4555-8555-000000000055', 'parent@eh.invalid'), ('55555555-5555-4555-8555-000000000061', 'asha@eh.invalid'), ('55555555-5555-4555-8555-000000000062', 'dev@eh.invalid');
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id, parent_path_signoff_ref) values (true, '11111111-1111-4111-8111-000000000001', 'LAW-1');
insert into app.staff_users (id, tenant_id, name) values
  ('44444444-4444-4444-8444-000000000001', '11111111-1111-4111-8111-000000000001', 'Dir'),
  ('44444444-4444-4444-8444-000000000003', '11111111-1111-4111-8111-000000000001', 'Dpo');
insert into app.memberships (tenant_id, staff_user_id, role_id)
select '11111111-1111-4111-8111-000000000001', v.sid::uuid, (select id from app.roles where code = v.role)
from (values ('44444444-4444-4444-8444-000000000001', 'DIR'), ('44444444-4444-4444-8444-000000000003', 'DPO')) as v(sid, role);
insert into app.account_holders (id, tenant_id, kind, name, interim_ref, interim_verified_at) values
  ('55555555-5555-4555-8555-000000000055', '11111111-1111-4111-8111-000000000001', 'parent', 'Parent', 'LAW-1', now()),
  ('55555555-5555-4555-8555-000000000061', '11111111-1111-4111-8111-000000000001', 'self', 'Asha', null, null),
  ('55555555-5555-4555-8555-000000000062', '11111111-1111-4111-8111-000000000001', 'self', 'Dev', null, null);
-- Asha (1) and Dev (4) are adults with their own accounts. Bram (2) and Chitra (3) were children when the parent linked them and are 19 now.
insert into app.leads (id, tenant_id, enquiry_ref, first_name, phone_bidx, phone_masked, dob_declared, source) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'NA-27-EH0001', 'Asha', 'eh1', '98xxxxxx01', (current_date - interval '25 years')::date, 'web_enquiry'),
  ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000001', 'NA-27-EH0002', 'Bram', 'eh2', '98xxxxxx02', (current_date - interval '17 years')::date, 'web_enquiry'),
  ('77777777-7777-4777-8777-000000000003', '11111111-1111-4111-8111-000000000001', 'NA-27-EH0003', 'Chitra', 'eh3', '98xxxxxx03', (current_date - interval '17 years')::date, 'web_enquiry'),
  ('77777777-7777-4777-8777-000000000004', '11111111-1111-4111-8111-000000000001', 'NA-27-EH0004', 'Dev', 'eh4', '98xxxxxx04', (current_date - interval '25 years')::date, 'web_enquiry');
insert into app.lead_contact (lead_id, tenant_id, phone_enc)
select id, '11111111-1111-4111-8111-000000000001', decode('aa0' || right(enquiry_ref, 1), 'hex') from app.leads;
insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view, can_pay, consent_giver) values
  ('11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000061', '77777777-7777-4777-8777-000000000001', 'self', true, true, false, true),
  ('11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000062', '77777777-7777-4777-8777-000000000004', 'self', true, true, false, true),
  ('11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000055', '77777777-7777-4777-8777-000000000002', 'parent', true, true, true, true),
  ('11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000055', '77777777-7777-4777-8777-000000000003', 'parent', true, true, true, true);
update app.leads set dob_declared = (current_date - interval '19 years')::date where id in ('77777777-7777-4777-8777-000000000002', '77777777-7777-4777-8777-000000000003');
insert into app.consent_notices (id, tenant_id, version, language, body) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000001', '11111111-1111-4111-8111-000000000001', 1, 'en',
   '{"title":"t","intro":"i","withdrawal":"w","fields":[{"key":"name","label":"Name"}],"purposes":[{"purpose":"counselling_contact","label":"c","detail":"d","required":true},{"purpose":"marketing_whatsapp","label":"m","detail":"d","required":false}],"parent":{"title":"t","intro":"i","withdrawal":"w","fields":[{"key":"name","label":"Name"}],"purposes":[{"purpose":"counselling_contact","label":"c","detail":"d","required":true}]}}');
insert into app.consents (tenant_id, lead_id, purpose, given_at, notice_id, channel)
select '11111111-1111-4111-8111-000000000001', id, 'counselling_contact', now() - interval '30 days', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'web_enquiry' from app.leads where enquiry_ref in ('NA-27-EH0001', 'NA-27-EH0004');
insert into app.privacy_requests (id, tenant_id, kind, lead_id, enquiry_ref, requester_id, raised_by, verification_method, due_at, created_by) values
  ('88888888-8888-4888-8888-000000000001', '11111111-1111-4111-8111-000000000001', 'erasure', '77777777-7777-4777-8777-000000000001', 'NA-27-EH0001', null, 'dpo', 'enquiry_ref_otp', now() + interval '90 days', '44444444-4444-4444-8444-000000000003'),
  ('88888888-8888-4888-8888-000000000002', '11111111-1111-4111-8111-000000000001', 'erasure', '77777777-7777-4777-8777-000000000002', 'NA-27-EH0002', null, 'dpo', 'enquiry_ref_otp', now() + interval '90 days', '44444444-4444-4444-8444-000000000003');

-- The daily scan opens a handover case for each adult whose parent owns the profile: Bram's and Chitra's. The student's own contact is sealed on Bram's.
select is(pg_temp.svc($$select (api.svc_turning18_scan(current_date))->>'cases_opened'$$), '2', 'the daily scan opens a case for each child who has turned 18');
update app.handover_cases set student_contact_verified_at = now(), student_contact_masked = '97xxxxxx09', student_phone_bidx = 'sealed-bx', student_phone_masked = '97xxxxxx09', student_phone_enc = decode('0a0b', 'hex')
 where lead_id = '77777777-7777-4777-8777-000000000002';

-- ---- before ---------------------------------------------------------------------------------------------------------------------------
select is(pg_temp.val('55555555-5555-4555-8555-000000000061', 'aal1', $$select jsonb_array_length(api.my_profiles() -> 'profiles')::text$$), '1', 'before: Asha''s page lists her profile');
select is(pg_temp.val('55555555-5555-4555-8555-000000000055', 'aal1', $$select jsonb_array_length(api.my_profiles() -> 'profiles')::text$$), '2', 'before: the parent''s page lists both children');
select is(pg_temp.val('55555555-5555-4555-8555-000000000062', 'aal1', $$select (api.give_consent('77777777-7777-4777-8777-000000000004', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', array['marketing_whatsapp']))->>'status'$$), 'given', 'before: an adult with a live profile gives a consent of their own (the control for the refusal below)');

-- ---- the approvals ----------------------------------------------------------------------------------------------------------------------
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (api.submit_erasure('88888888-8888-4888-8888-000000000001'))->>'submitted'$$), 'true', 'the DPO takes Asha''s erasure forward');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.decide_erasure('88888888-8888-4888-8888-000000000001', true))->>'status'$$), 'approved', 'the director approves it');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (api.submit_erasure('88888888-8888-4888-8888-000000000002'))->>'submitted'$$), 'true', 'the DPO takes Bram''s erasure forward');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.decide_erasure('88888888-8888-4888-8888-000000000002', true))->>'status'$$), 'approved', 'the director approves it');

-- ---- A. the person's list ---------------------------------------------------------------------------------------------------------------
select is(pg_temp.val('55555555-5555-4555-8555-000000000061', 'aal1', $$select jsonb_array_length(api.my_profiles() -> 'profiles')::text$$), '0', 'A: after her erasure Asha''s page lists nothing');
select is(pg_temp.val('55555555-5555-4555-8555-000000000055', 'aal1', $$select (select string_agg(p ->> 'first_name', ',') from jsonb_array_elements(api.my_profiles() -> 'profiles') p)$$), 'Chitra', 'A: and the parent''s page lists the child who is not erased and not Bram');

-- ---- B. a consent of their own on a restricted profile -----------------------------------------------------------------------------------
select is(pg_temp.val('55555555-5555-4555-8555-000000000061', 'aal1', $$select (api.give_consent('77777777-7777-4777-8777-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', array['marketing_whatsapp']))->>'status'$$), 'denied', 'B: she cannot give a consent on a restricted profile');
select is((select count(*) from app.consents where lead_id = '77777777-7777-4777-8777-000000000001' and given_at is not null and purpose = 'marketing_whatsapp'), 0::bigint, 'B: and nothing was written');

-- ---- C. the handover case ---------------------------------------------------------------------------------------------------------------
select is((select count(*) from app.handover_cases where lead_id = '77777777-7777-4777-8777-000000000002'), 0::bigint, 'C: the case of the erased profile is gone, with the contact the student sealed on it');
select is((select actions_taken @> '["handover_closed"]'::jsonb from app.privacy_requests where id = '88888888-8888-4888-8888-000000000002'), true, 'C: and the request says so');
select is((select actions_taken @> '["handover_closed"]'::jsonb from app.privacy_requests where id = '88888888-8888-4888-8888-000000000001'), false, 'C: a request with no case does not claim one');
select is((select count(*) from app.handover_cases where lead_id = '77777777-7777-4777-8777-000000000003'), 1::bigint, 'C: the case of the child who is not erased stays');
-- Eli turns 18 too: a profile that is not erased still gets its case, and the erased one is still not given one.
insert into app.leads (id, tenant_id, enquiry_ref, first_name, phone_bidx, phone_masked, dob_declared, source) values
  ('77777777-7777-4777-8777-000000000005', '11111111-1111-4111-8111-000000000001', 'NA-27-EH0005', 'Eli', 'eh5', '98xxxxxx05', (current_date - interval '17 years')::date, 'web_enquiry');
insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view, can_pay, consent_giver)
values ('11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000055', '77777777-7777-4777-8777-000000000005', 'parent', true, true, true, true);
update app.leads set dob_declared = (current_date - interval '19 years')::date where id = '77777777-7777-4777-8777-000000000005';
select is(pg_temp.svc($$select (api.svc_turning18_scan(current_date))->>'cases_opened'$$), '1', 'C: the scan opens a case for the next child who turns 18, and not again for the erased profile');
select is((select count(*) from app.handover_cases where lead_id = '77777777-7777-4777-8777-000000000002'), 0::bigint, 'C: Bram still has none');

-- ---- D. the lookups by reference ---------------------------------------------------------------------------------------------
-- Staff-made adults nobody owns yet: Fay (erased by approval below), Gus (restricted by a bare update, indexes still in place),
-- Hal (frozen by R1-M7's rule: a verified date of birth under 18) and Ida (live: the control). Accounts a1 to a4 try to claim them.
insert into auth.users (id, email) values
  ('66666666-6666-4666-8666-0000000000a1', 'a1@eh.invalid'), ('66666666-6666-4666-8666-0000000000a2', 'a2@eh.invalid'), ('66666666-6666-4666-8666-0000000000a3', 'a3@eh.invalid'),
  ('66666666-6666-4666-8666-0000000000a4', 'a4@eh.invalid'), ('66666666-6666-4666-8666-0000000000a5', 'a5@eh.invalid'),
  ('66666666-6666-4666-8666-0000000000b1', 'b1@eh.invalid'), ('66666666-6666-4666-8666-0000000000b2', 'b2@eh.invalid'), ('66666666-6666-4666-8666-0000000000b3', 'b3@eh.invalid'), ('66666666-6666-4666-8666-0000000000b4', 'b4@eh.invalid');
insert into app.leads (id, tenant_id, enquiry_ref, first_name, phone_bidx, phone_masked, dob_declared, source) values
  ('77777777-7777-4777-8777-000000000006', '11111111-1111-4111-8111-000000000001', 'NA-27-EH0006', 'Fay', 'eh6', '98xxxxxx06', (current_date - interval '30 years')::date, 'staff_entry'),
  ('77777777-7777-4777-8777-000000000007', '11111111-1111-4111-8111-000000000001', 'NA-27-EH0007', 'Gus', 'eh7', '98xxxxxx07', (current_date - interval '30 years')::date, 'staff_entry'),
  ('77777777-7777-4777-8777-000000000008', '11111111-1111-4111-8111-000000000001', 'NA-27-EH0008', 'Hal', 'eh8', '98xxxxxx08', (current_date - interval '30 years')::date, 'staff_entry'),
  ('77777777-7777-4777-8777-000000000009', '11111111-1111-4111-8111-000000000001', 'NA-27-EH0009', 'Ida', 'eh9', '98xxxxxx09', (current_date - interval '30 years')::date, 'staff_entry');
insert into app.lead_contact (lead_id, tenant_id, phone_enc)
select id, '11111111-1111-4111-8111-000000000001', decode('aa0' || right(enquiry_ref, 1), 'hex') from app.leads where enquiry_ref in ('NA-27-EH0006', 'NA-27-EH0007', 'NA-27-EH0008', 'NA-27-EH0009');
update app.leads set erasure_state = 'restricted', restricted_at = now() where id = '77777777-7777-4777-8777-000000000007';
update app.leads set dob_verified = (current_date - interval '15 years')::date, erasure_state = 'restricted', frozen_at = now(), erase_after = current_date + 15 where id = '77777777-7777-4777-8777-000000000008';
insert into app.privacy_requests (id, tenant_id, kind, lead_id, enquiry_ref, requester_id, raised_by, verification_method, due_at, created_by) values
  ('88888888-8888-4888-8888-000000000003', '11111111-1111-4111-8111-000000000001', 'erasure', '77777777-7777-4777-8777-000000000006', 'NA-27-EH0006', null, 'dpo', 'enquiry_ref_otp', now() + interval '90 days', '44444444-4444-4444-8444-000000000003');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (api.submit_erasure('88888888-8888-4888-8888-000000000003'))->>'submitted'$$), 'true', 'D: the DPO takes Fay''s erasure forward');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.decide_erasure('88888888-8888-4888-8888-000000000003', true))->>'status'$$), 'approved', 'D: the director approves it');

select is(pg_temp.svc($$select api.svc_bind_lead('66666666-6666-4666-8666-0000000000a1', 'NA-27-ZZ0000', 'eh9', null, (current_date - interval '30 years')::date)::text$$), '{"status": "not_found"}', 'D: control: a reference that does not exist is "not_found"');
select is(pg_temp.svc($$select api.svc_bind_lead('66666666-6666-4666-8666-0000000000a1', 'NA-27-EH0006', 'eh6', null, (current_date - interval '30 years')::date)::text$$), '{"status": "not_found"}', 'D: Fay, erased by approval, is the same answer');
select is(pg_temp.svc($$select api.svc_bind_lead('66666666-6666-4666-8666-0000000000a2', 'NA-27-EH0007', 'eh7', null, (current_date - interval '30 years')::date)::text$$), '{"status": "not_found"}', 'D: Gus, restricted with his indexes still in place, is the same answer');
select is(pg_temp.svc($$select api.svc_bind_lead('66666666-6666-4666-8666-0000000000a3', 'NA-27-EH0008', 'eh8', null, (current_date - interval '30 years')::date)::text$$), '{"status": "not_found"}', 'D: Hal, frozen, is the same answer (not "not_adult", which would say the profile exists)');
select is((select count(*) from app.account_holders where id in ('66666666-6666-4666-8666-0000000000a1', '66666666-6666-4666-8666-0000000000a2', '66666666-6666-4666-8666-0000000000a3'))
        + (select count(*) from app.account_profile_links where lead_id in ('77777777-7777-4777-8777-000000000006', '77777777-7777-4777-8777-000000000007', '77777777-7777-4777-8777-000000000008')), 0::bigint, 'D: nothing was written: no account, no link');
select is(pg_temp.svc($$select api.svc_bind_lead('66666666-6666-4666-8666-0000000000a4', 'NA-27-EH0009', 'eh9', null, (current_date - interval '30 years')::date)::text$$), '{"status": "bound", "lead_id": "77777777-7777-4777-8777-000000000009", "enquiry_ref": "NA-27-EH0009"}', 'D: control: the live profile is claimed');

-- Three children of the verified parent who are 19 now, with a case each: Jon (live), Ivy (restricted by a bare update after the case was
-- opened: the case a direct restriction leaves behind) and Kit (frozen).
insert into app.leads (id, tenant_id, enquiry_ref, first_name, phone_bidx, phone_masked, dob_declared, source) values
  ('77777777-7777-4777-8777-000000000010', '11111111-1111-4111-8111-000000000001', 'NA-27-EH0010', 'Jon', 'eh10', '98xxxxxx10', (current_date - interval '17 years')::date, 'web_enquiry'),
  ('77777777-7777-4777-8777-000000000011', '11111111-1111-4111-8111-000000000001', 'NA-27-EH0011', 'Kit', 'eh11', '98xxxxxx11', (current_date - interval '17 years')::date, 'web_enquiry'),
  ('77777777-7777-4777-8777-000000000012', '11111111-1111-4111-8111-000000000001', 'NA-27-EH0012', 'Ivy', 'eh12', '98xxxxxx12', (current_date - interval '17 years')::date, 'web_enquiry');
insert into app.lead_contact (lead_id, tenant_id, phone_enc)
select id, '11111111-1111-4111-8111-000000000001', decode('aa0' || right(enquiry_ref, 1), 'hex') from app.leads where enquiry_ref in ('NA-27-EH0010', 'NA-27-EH0011', 'NA-27-EH0012');
insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view, can_pay, consent_giver)
select '11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000055', id, 'parent', true, true, true, true from app.leads where enquiry_ref in ('NA-27-EH0010', 'NA-27-EH0011', 'NA-27-EH0012');
update app.leads set dob_declared = (current_date - interval '19 years')::date where enquiry_ref in ('NA-27-EH0010', 'NA-27-EH0011', 'NA-27-EH0012');
select is(pg_temp.svc($$select (api.svc_turning18_scan(current_date))->>'cases_opened'$$), '3', 'D: the scan opens a case for each of the three');
update app.leads set erasure_state = 'restricted', restricted_at = now() where id = '77777777-7777-4777-8777-000000000012';
update app.leads set dob_verified = (current_date - interval '15 years')::date, erasure_state = 'restricted', frozen_at = now(), erase_after = current_date + 15 where id = '77777777-7777-4777-8777-000000000011';
select is(pg_temp.svc(format($$select api.svc_turning18_claim_start('66666666-6666-4666-8666-0000000000b1', 'NA-27-ZZ0000', %L::date, 's***@x.example')::text$$, (current_date - interval '19 years')::date)), '{"status": "not_found"}', 'D: control: a reference that does not exist is "not_found"');
select is(pg_temp.svc(format($$select api.svc_turning18_claim_start('66666666-6666-4666-8666-0000000000b2', 'NA-27-EH0012', %L::date, 's***@x.example')::text$$, (current_date - interval '19 years')::date)), '{"status": "not_found"}', 'D: Ivy''s case, restricted, is the same answer');
select is(pg_temp.svc(format($$select api.svc_turning18_claim_start('66666666-6666-4666-8666-0000000000b3', 'NA-27-EH0011', %L::date, 's***@x.example')::text$$, (current_date - interval '19 years')::date)), '{"status": "not_found"}', 'D: Kit''s case, frozen, is the same answer');
select is((select count(*) from app.account_holders where id in ('66666666-6666-4666-8666-0000000000b2', '66666666-6666-4666-8666-0000000000b3'))
        + (select count(*) from app.handover_cases where lead_id in ('77777777-7777-4777-8777-000000000011', '77777777-7777-4777-8777-000000000012') and student_account_id is not null), 0::bigint, 'D: nothing was written: no account, no claimant on either case');
select is(pg_temp.svc(format($$select api.svc_turning18_claim_start('66666666-6666-4666-8666-0000000000b4', 'NA-27-EH0010', %L::date, 's***@x.example')::text$$, (current_date - interval '19 years')::date)), '{"status": "started", "lead_id": "77777777-7777-4777-8777-000000000010", "claim_status": "open"}', 'D: control: Jon''s claim starts');

-- A parent adds a child, the child's profile is erased, and the parent adds the same child again: a new profile, not "already added" pointing
-- at the erased one (which would say it exists and hand back its id).
select is(pg_temp.svc($$select api.svc_parent_create_child('55555555-5555-4555-8555-000000000055', '77777777-7777-4777-8777-000000000013', null, 'Lia', 'Rao', 'Telangana', '{}'::uuid[], (current_date - interval '12 years')::date, 'parent',
  'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', array['counselling_contact'], 'bidx-lia1', '98xxxxxx13', decode('0a0b', 'hex'), null, null, null, null) ->> 'status'$$), 'created', 'D: the parent adds Lia');
insert into app.privacy_requests (id, tenant_id, kind, lead_id, enquiry_ref, requester_id, raised_by, verification_method, due_at, created_by)
select '88888888-8888-4888-8888-000000000004', tenant_id, 'erasure', id, enquiry_ref, null, 'dpo', 'enquiry_ref_otp', now() + interval '90 days', '44444444-4444-4444-8444-000000000003'
from app.leads where id = '77777777-7777-4777-8777-000000000013';
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (api.submit_erasure('88888888-8888-4888-8888-000000000004'))->>'submitted'$$), 'true', 'D: the DPO takes Lia''s erasure forward');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.decide_erasure('88888888-8888-4888-8888-000000000004', true))->>'status'$$), 'approved', 'D: the director approves it');
select is(pg_temp.svc($$select api.svc_parent_create_child('55555555-5555-4555-8555-000000000055', '77777777-7777-4777-8777-000000000014', null, 'Lia', 'Rao', 'Telangana', '{}'::uuid[], (current_date - interval '12 years')::date, 'parent',
  'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', array['counselling_contact'], 'bidx-lia2', '98xxxxxx14', decode('0a0c', 'hex'), null, null, null, null) ->> 'status'$$), 'created', 'D: adding the same child again is a new profile, not "already added"');

select * from finish();
rollback;
