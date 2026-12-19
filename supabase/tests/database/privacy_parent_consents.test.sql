-- R1-M12 meets R1-M7: a consent given by a parent, and one the handover at 18 retired, in the person's page, withdrawal, link, access export
-- and erasure. The parent's word stands for the child until the handover; after it the adult's own consents are the only ones in force and
-- the former parent sees and does nothing.
--   A. before the handover: the parent's page shows the child's consent in the parent's wording, the parent withdraws it, as the parent.
--   B. after it: the student's page shows the retired consent as retired (never as given), with the parent's wording and no button; the
--      student cannot "withdraw" what they never gave; the former parent sees nothing of the profile and is refused every act on it.
--   C. the student gives their own consent and then withdraws it, as themselves.
--   D. the access export names the retired consent as retired, with the relation of who gave it, never the parent's account.
--   E. erasure: a consent in force (the parent's, for a child still parent-led) is withdrawn, a retired one is left alone.
begin;
select plan(37);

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

-- The parent (55..01), verified, and two students' accounts (66..01 for Bram, 66..02 for Dev). Staff: 01 director, 03 DPO.
insert into auth.users (id, email) values
  ('44444444-4444-4444-8444-000000000001', 'dir@pc.invalid'), ('44444444-4444-4444-8444-000000000003', 'dpo@pc.invalid'),
  ('55555555-5555-4555-8555-000000000001', 'parent@pc.invalid'),
  ('66666666-6666-4666-8666-000000000001', 's1@pc.invalid'), ('66666666-6666-4666-8666-000000000002', 's2@pc.invalid');
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id, parent_path_signoff_ref) values (true, '11111111-1111-4111-8111-000000000001', 'LAW-1');
insert into app.staff_users (id, tenant_id, name) values
  ('44444444-4444-4444-8444-000000000001', '11111111-1111-4111-8111-000000000001', 'Dir'),
  ('44444444-4444-4444-8444-000000000003', '11111111-1111-4111-8111-000000000001', 'Dpo');
insert into app.memberships (tenant_id, staff_user_id, role_id)
select '11111111-1111-4111-8111-000000000001', v.sid::uuid, (select id from app.roles where code = v.role)
from (values ('44444444-4444-4444-8444-000000000001', 'DIR'), ('44444444-4444-4444-8444-000000000003', 'DPO')) as v(sid, role);
insert into app.account_holders (id, tenant_id, kind, name, interim_ref, interim_verified_at) values
  ('55555555-5555-4555-8555-000000000001', '11111111-1111-4111-8111-000000000001', 'parent', 'Parent', 'LAW-1', now()),
  ('66666666-6666-4666-8666-000000000001', '11111111-1111-4111-8111-000000000001', 'self', 'Student One', null, null),
  ('66666666-6666-4666-8666-000000000002', '11111111-1111-4111-8111-000000000001', 'self', 'Student Two', null, null);
-- Four children of the parent, all minors when linked: Asha (1) stays parent-led, Bram (2) and Dev (4) are handed over to their own
-- accounts below, Chitra (3) stays parent-led and is erased.
insert into app.leads (id, tenant_id, enquiry_ref, first_name, phone_bidx, phone_masked, dob_declared, source) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'NA-27-PC0001', 'Asha', 'pp1', '98xxxxxx01', (current_date - interval '15 years')::date, 'web_enquiry'),
  ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000001', 'NA-27-PC0002', 'Bram', 'pp2', '98xxxxxx02', (current_date - interval '17 years')::date, 'web_enquiry'),
  ('77777777-7777-4777-8777-000000000003', '11111111-1111-4111-8111-000000000001', 'NA-27-PC0003', 'Chitra', 'pp3', '98xxxxxx03', (current_date - interval '14 years')::date, 'web_enquiry'),
  ('77777777-7777-4777-8777-000000000004', '11111111-1111-4111-8111-000000000001', 'NA-27-PC0004', 'Dev', 'pp4', '98xxxxxx04', (current_date - interval '17 years')::date, 'web_enquiry');
insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view, can_pay, consent_giver)
select '11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000001', l.id, 'parent', true, true, true, true from app.leads l;
insert into app.consent_notices (id, tenant_id, version, language, body) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000001', '11111111-1111-4111-8111-000000000001', 1, 'en',
   '{"title":"t","intro":"i","withdrawal":"w","fields":[{"key":"name","label":"Name"}],"purposes":[{"purpose":"counselling_contact","label":"Counselling for you","detail":"d","required":true},{"purpose":"marketing_whatsapp","label":"Offers for you","detail":"d","required":false}],"parent":{"title":"t","intro":"i","withdrawal":"w","fields":[{"key":"name","label":"Name"}],"purposes":[{"purpose":"counselling_contact","label":"Counselling for your child","detail":"d","required":true}]}}');
-- The parent consented to counselling for each child (a parent cannot consent to marketing for a child).
insert into app.consents (tenant_id, lead_id, purpose, given_at, notice_id, channel, given_by, given_by_relation, verification_method, verification_ref, verified_at)
select '11111111-1111-4111-8111-000000000001', l.id, v.purpose, now() - interval '3 days', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'parent_start',
       '55555555-5555-4555-8555-000000000001', 'parent', 'interim_declaration', 'LAW-1', now()
from app.leads l cross join (values ('counselling_contact')) v(purpose);
-- The student's own contact sealed on the case, and the handover completed, as the claim does it (the daily job opens the case at 18).
create function pg_temp.handover(p_lead text, p_student uuid, p_bidx text) returns void language plpgsql as $fn$
declare v_case uuid;
begin
  update app.leads set dob_declared = (current_date - interval '19 years')::date where id = ('77777777-7777-4777-8777-00000000000' || p_lead)::uuid;
  insert into app.handover_cases (tenant_id, lead_id, parent_account_id, opened_on, window_ends_on, student_account_id, student_phone_bidx, student_phone_masked, student_phone_enc)
  values ('11111111-1111-4111-8111-000000000001', ('77777777-7777-4777-8777-00000000000' || p_lead)::uuid, '55555555-5555-4555-8555-000000000001', current_date - 1, current_date + 29, p_student, p_bidx, '97xxxxxx09', decode('0a0b', 'hex'))
  returning id into v_case;
  perform app.turning18_transfer_impl(v_case, 'staff_recovery');
end
$fn$;
-- One consent entry of one profile as the account's page shows it: state, who gave it, label in English.
create function pg_temp.entry(p_sub uuid, p_lead text, p_purpose text) returns text language sql as $fn$
  select pg_temp.val(p_sub, 'aal1', format($$select (select concat_ws('|', c ->> 'state', coalesce(c ->> 'given_by', '-'), c -> 'label' ->> 'en')
      from jsonb_array_elements(api.my_privacy_profiles()) p, jsonb_array_elements(p -> 'consents') c
      where p ->> 'enquiry_ref' = %L and c ->> 'purpose' = %L)$$, 'NA-27-PC000' || p_lead, p_purpose))
$fn$;

-- ---- A. before the handover --------------------------------------------------------------------------------------------------------
select is(pg_temp.entry('55555555-5555-4555-8555-000000000001', '1', 'counselling_contact'), 'given|parent|Counselling for your child', 'A: the parent''s page shows the child''s consent as given by the parent, in the parent''s wording');
select is(pg_temp.val('55555555-5555-4555-8555-000000000001', 'aal1', $$select (api.withdraw_consent('77777777-7777-4777-8777-000000000001', 'counselling_contact'))->>'status'$$), 'withdrawn', 'A: the parent withdraws it');
select is((select given_by_relation || ':' || given_by::text from app.consents where lead_id = '77777777-7777-4777-8777-000000000001' order by seq desc limit 1), 'parent:55555555-5555-4555-8555-000000000001', 'A: the ledger says it was the parent who withdrew it');
select is(pg_temp.entry('55555555-5555-4555-8555-000000000001', '1', 'counselling_contact'), 'withdrawn|parent|Counselling for your child', 'A: and the page shows it withdrawn');
select is(pg_temp.val('55555555-5555-4555-8555-000000000001', 'aal1', $$select (api.withdraw_consent('77777777-7777-4777-8777-000000000001', 'counselling_contact'))->>'status'$$), 'not_given', 'A: a second withdrawal finds nothing given');

-- ---- B. after the handover ----------------------------------------------------------------------------------------------------------
select pg_temp.handover('2', '66666666-6666-4666-8666-000000000001', 'ps1');
select is((select count(*) from app.consent_supersessions where lead_id = '77777777-7777-4777-8777-000000000002'), 1::bigint, 'B: the handover retired the parent''s consent');
select is(pg_temp.entry('66666666-6666-4666-8666-000000000001', '2', 'counselling_contact'), 'superseded|parent|Counselling for your child', 'B: the student''s page shows it as retired, in the wording the parent saw, never as given');
select is(pg_temp.val('66666666-6666-4666-8666-000000000001', 'aal1', $$select (select p ->> 'can_withdraw' from jsonb_array_elements(api.my_privacy_profiles()) p where p ->> 'enquiry_ref' = 'NA-27-PC0002')$$), 'true', 'B: the student may act on their own profile');
select is(pg_temp.val('66666666-6666-4666-8666-000000000001', 'aal1', $$select (select c ->> 'superseded_at' is not null from jsonb_array_elements(api.my_privacy_profiles()) p, jsonb_array_elements(p -> 'consents') c where p ->> 'enquiry_ref' = 'NA-27-PC0002')$$), 'true', 'B: and when it was retired');
select is((select count(*) from app.consents where lead_id = '77777777-7777-4777-8777-000000000002'), 1::bigint, 'B: the ledger holds the parent''s row and nothing else');
select is(pg_temp.val('66666666-6666-4666-8666-000000000001', 'aal1', $$select (api.withdraw_consent('77777777-7777-4777-8777-000000000002', 'counselling_contact'))->>'status'$$), 'not_given', 'B: the student cannot withdraw a consent they never gave');
select is((select count(*) from app.consents where lead_id = '77777777-7777-4777-8777-000000000002'), 1::bigint, 'B: and nothing was written for it');
select is(pg_temp.val('55555555-5555-4555-8555-000000000001', 'aal1', $$select count(*)::text from jsonb_array_elements(api.my_privacy_profiles()) p where p ->> 'enquiry_ref' = 'NA-27-PC0002'$$), '0', 'B: the former parent''s page no longer lists the profile');
select is(pg_temp.val('55555555-5555-4555-8555-000000000001', 'aal1', $$select count(*)::text from jsonb_array_elements(api.my_privacy_profiles())$$), '3', 'B: and still lists the other three children');
select is(pg_temp.val('55555555-5555-4555-8555-000000000001', 'aal1', $$select (api.withdraw_consent('77777777-7777-4777-8777-000000000002', 'counselling_contact'))->>'status'$$), 'denied', 'B: the former parent cannot withdraw');
select is((select count(*) from app.audit_log where action = 'access_denied' and detail ->> 'kind' = 'consent_withdraw' and actor_id = '55555555-5555-4555-8555-000000000001' and row_id = '77777777-7777-4777-8777-000000000002'), 1::bigint, 'B: and the refusal is recorded');
select is(pg_temp.val('55555555-5555-4555-8555-000000000001', 'aal1', $$select (api.create_privacy_request('77777777-7777-4777-8777-000000000002', 'correction'))->>'code'$$), 'no_access', 'B: the former parent cannot raise a request on the adult''s profile');
select is(pg_temp.val('55555555-5555-4555-8555-000000000001', 'aal1', $$select (api.privacy_export('77777777-7777-4777-8777-000000000002'))->>'code'$$), 'no_access', 'B: nor export the adult''s data');
select is(pg_temp.val('55555555-5555-4555-8555-000000000001', 'aal1', $$select (api.privacy_export('77777777-7777-4777-8777-000000000001'))->>'code'$$), 'ok', 'B: the child still parent-led is the parent''s to export');

-- ---- C. the student's own consent -----------------------------------------------------------------------------------------------------
insert into app.consents (tenant_id, lead_id, purpose, given_at, notice_id, channel, given_by, given_by_relation)
values ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000002', 'counselling_contact', now(), 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'portal', '66666666-6666-4666-8666-000000000001', 'self');
select is(pg_temp.entry('66666666-6666-4666-8666-000000000001', '2', 'counselling_contact'), 'given|self|Counselling for you', 'C: the student''s own consent shows as given, in the adult''s wording');
select is(pg_temp.val('66666666-6666-4666-8666-000000000001', 'aal1', $$select (api.withdraw_consent('77777777-7777-4777-8777-000000000002', 'counselling_contact'))->>'status'$$), 'withdrawn', 'C: and the student withdraws it');
select is((select given_by_relation || ':' || given_by::text from app.consents where lead_id = '77777777-7777-4777-8777-000000000002' order by seq desc limit 1), 'self:66666666-6666-4666-8666-000000000001', 'C: the ledger says the student did it, as themselves');
select is(pg_temp.entry('66666666-6666-4666-8666-000000000001', '2', 'counselling_contact'), 'withdrawn|self|Counselling for you', 'C: and the page shows it withdrawn');

-- ---- D. the access export -----------------------------------------------------------------------------------------------------------
select pg_temp.handover('4', '66666666-6666-4666-8666-000000000002', 'ps2');
select is(pg_temp.val('66666666-6666-4666-8666-000000000002', 'aal1', $$select (select string_agg(c ->> 'purpose' || ':' || (c ->> 'state') || ':' || coalesce(c ->> 'given_by', '-'), ',' order by c ->> 'purpose')
  from jsonb_array_elements(api.privacy_export('77777777-7777-4777-8777-000000000004') -> 'data' -> 'consents') c)$$),
          'counselling_contact:retired:parent', 'D: the student''s export shows the parent''s consent as retired, and by whom it was given (the relation)');
select is(pg_temp.val('66666666-6666-4666-8666-000000000002', 'aal1', $$select (api.privacy_export('77777777-7777-4777-8777-000000000004'))::text like '%55555555-5555-4555-8555-000000000001%'$$), 'false', 'D: and never the parent''s account');
select is(pg_temp.val('66666666-6666-4666-8666-000000000002', 'aal1', $$select (select count(*) from jsonb_array_elements(api.privacy_export('77777777-7777-4777-8777-000000000004') -> 'data' -> 'consents') c where c ? 'retired_at' and c ->> 'retired_at' is not null)::text$$), '1', 'D: and says when it was retired');
select is(pg_temp.val('66666666-6666-4666-8666-000000000001', 'aal1', $$select (api.privacy_export('77777777-7777-4777-8777-000000000004'))->>'code'$$), 'no_access', 'D: another student has no export of this one''s data');

-- ---- E. erasure ---------------------------------------------------------------------------------------------------------------------
insert into app.privacy_requests (id, tenant_id, kind, lead_id, enquiry_ref, requester_id, raised_by, verification_method, due_at, created_by) values
  ('88888888-8888-4888-8888-000000000003', '11111111-1111-4111-8111-000000000001', 'erasure', '77777777-7777-4777-8777-000000000003', 'NA-27-PC0003', null, 'dpo', 'enquiry_ref_otp', now() + interval '90 days', '44444444-4444-4444-8444-000000000003'),
  ('88888888-8888-4888-8888-000000000004', '11111111-1111-4111-8111-000000000001', 'erasure', '77777777-7777-4777-8777-000000000004', 'NA-27-PC0004', null, 'dpo', 'enquiry_ref_otp', now() + interval '90 days', '44444444-4444-4444-8444-000000000003');
create temp table marks as select count(*) filter (where lead_id = '77777777-7777-4777-8777-000000000003') as chitra, count(*) filter (where lead_id = '77777777-7777-4777-8777-000000000004') as dev from app.consents;
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (api.submit_erasure('88888888-8888-4888-8888-000000000003'))->>'submitted'$$), 'true', 'E: the DPO takes the erasure of the parent-led child forward');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.decide_erasure('88888888-8888-4888-8888-000000000003', true))->>'status'$$), 'approved', 'E: the director approves it');
select is((select count(*) from app.consents where lead_id = '77777777-7777-4777-8777-000000000003') - (select chitra from marks), 1::bigint, 'E: the parent''s consent in force is withdrawn, once');
select is((select actions_taken @> '["consents_withdrawn"]'::jsonb from app.privacy_requests where id = '88888888-8888-4888-8888-000000000003'), true, 'E: and the request says so');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (api.submit_erasure('88888888-8888-4888-8888-000000000004'))->>'submitted'$$), 'true', 'E: the DPO takes the erasure of the handed-over student forward');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.decide_erasure('88888888-8888-4888-8888-000000000004', true))->>'status'$$), 'approved', 'E: the director approves it');
select is((select count(*) from app.consents where lead_id = '77777777-7777-4777-8777-000000000004') - (select dev from marks), 0::bigint, 'E: the retired consents were not in force, so nothing is written over them');
select is((select actions_taken @> '["consents_withdrawn"]'::jsonb from app.privacy_requests where id = '88888888-8888-4888-8888-000000000004'), false, 'E: and the request does not claim a withdrawal that did not happen');
select is(pg_temp.val('55555555-5555-4555-8555-000000000001', 'aal1', $$select count(*)::text from jsonb_array_elements(api.my_privacy_profiles())$$), '1', 'E: the parent''s page lists the one profile left that is not erased or handed over');
select is((select count(*) from app.consent_supersessions where lead_id = '77777777-7777-4777-8777-000000000004'), 1::bigint, 'E: the ledger still shows what the handover retired');

select * from finish();
rollback;
