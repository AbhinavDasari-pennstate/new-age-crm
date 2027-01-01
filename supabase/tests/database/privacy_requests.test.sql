-- R1-M12: requests under the data-subject rights, the access export and the identification of a requester (blueprint 7.30, 7.34).
--   A. the portal: a holder raises a request on a profile they may view, and reads only their own.
--   B. the DPO answers: correction, outcome, an erasure only by the two people.
--   C. the export: one person's data and nothing of a sibling profile under the same account; every export is a privileged_read row.
--   D. identification: a right enquiry reference and code is accepted, a wrong pair is refused and recorded as access_denied without
--      the reference; only the service role can ask, and only for a DPO.
begin;
select plan(106);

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

-- Staff: 01 director, 02 administrator, 03 DPO, 05 counsellor. Holders: 55..01 is a parent with two children's profiles (L1 and L2, both
-- linked to them) and 55..02 is another account with its own profile L3. L4 is a profile of the first child's merged duplicate.
insert into auth.users (id, email) values
  ('44444444-4444-4444-8444-000000000001', 'dir@pr.invalid'), ('44444444-4444-4444-8444-000000000002', 'adm@pr.invalid'),
  ('44444444-4444-4444-8444-000000000003', 'dpo@pr.invalid'), ('44444444-4444-4444-8444-000000000005', 'cns@pr.invalid'),
  ('55555555-5555-4555-8555-000000000001', 'parent@pr.invalid'), ('55555555-5555-4555-8555-000000000002', 'other@pr.invalid');
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id, parent_path_signoff_ref) values (true, '11111111-1111-4111-8111-000000000001', 'LAW-1');
insert into app.programmes (id, tenant_id, name, level) values ('33333333-3333-4333-8333-000000000001', '11111111-1111-4111-8111-000000000001', 'BSc Computing', 'UG');
insert into app.teams (id, tenant_id, name) values ('22222222-2222-4222-8222-000000000001', '11111111-1111-4111-8111-000000000001', 'Team A');
insert into app.staff_users (id, tenant_id, name) values
  ('44444444-4444-4444-8444-000000000001', '11111111-1111-4111-8111-000000000001', 'Dir'),
  ('44444444-4444-4444-8444-000000000002', '11111111-1111-4111-8111-000000000001', 'Adm'),
  ('44444444-4444-4444-8444-000000000003', '11111111-1111-4111-8111-000000000001', 'Dpo'),
  ('44444444-4444-4444-8444-000000000005', '11111111-1111-4111-8111-000000000001', 'Cns');
insert into app.memberships (tenant_id, staff_user_id, role_id, team_id)
select '11111111-1111-4111-8111-000000000001', v.sid::uuid, (select id from app.roles where code = v.role), v.team::uuid
from (values
  ('44444444-4444-4444-8444-000000000001', 'DIR', null), ('44444444-4444-4444-8444-000000000002', 'ADM', null),
  ('44444444-4444-4444-8444-000000000003', 'DPO', null), ('44444444-4444-4444-8444-000000000005', 'CNS', '22222222-2222-4222-8222-000000000001')
) as v(sid, role, team);
-- The parent path is open (a sign-off reference is recorded) and the parent is verified, as R1-M7 requires of any parent link; the two
-- children are under 18, so the parent holds the profiles.
insert into app.account_holders (id, tenant_id, kind, name, interim_ref, interim_verified_at) values
  ('55555555-5555-4555-8555-000000000001', '11111111-1111-4111-8111-000000000001', 'parent', 'Parent', 'LAW-1', now()),
  ('55555555-5555-4555-8555-000000000002', '11111111-1111-4111-8111-000000000001', 'self', 'Other', null, null);
insert into app.leads (id, tenant_id, enquiry_ref, first_name, last_name, phone_bidx, phone_masked, email_masked, state, city, owner_id, team_id, stage, interested_programme_ids, dob_declared, duplicate_of) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'NA-27-PR0001', 'Asha', 'Firstchild', 'b1', '98xxxxxx01', 'a***@e***.com', 'Kerala', 'Kochi', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', array['33333333-3333-4333-8333-000000000001']::uuid[], (current_date - interval '15 years')::date, null),
  ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000001', 'NA-27-PR0002', 'Bhanu', 'Secondchild', 'b2', '97xxxxxx02', null, 'Kerala', 'Kochi', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '{}', (current_date - interval '13 years')::date, null),
  ('77777777-7777-4777-8777-000000000003', '11111111-1111-4111-8111-000000000001', 'NA-27-PR0003', 'Chitra', 'Stranger', 'b3', '96xxxxxx03', null, 'Goa', 'Panaji', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '{}', '2002-01-01', null),
  ('77777777-7777-4777-8777-000000000004', '11111111-1111-4111-8111-000000000001', 'NA-27-PR0004', 'Asha', 'Firstchild', 'b4', '98xxxxxx01', null, 'Kerala', null, '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '{}', (current_date - interval '15 years')::date, '77777777-7777-4777-8777-000000000001');
insert into app.lead_contact (lead_id, tenant_id, phone_enc, email_enc) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', decode('c1c1c1', 'hex'), decode('d1d1d1', 'hex')),
  ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000001', decode('c2c2c2', 'hex'), null),
  ('77777777-7777-4777-8777-000000000003', '11111111-1111-4111-8111-000000000001', decode('c3c3c3', 'hex'), null);
insert into app.lead_sensitive (lead_id, tenant_id, category_declared) values ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'secret-category');
insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view, consent_giver) values
  ('11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000001', '77777777-7777-4777-8777-000000000001', 'parent', true, true, true),
  ('11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000001', '77777777-7777-4777-8777-000000000002', 'parent', true, true, true),
  ('11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000002', '77777777-7777-4777-8777-000000000003', 'self', true, true, true);
insert into app.interactions (tenant_id, lead_id, kind, actor_id, body_enc) values
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'call', '44444444-4444-4444-8444-000000000005', decode('0a0b0c', 'hex')),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000004', 'note', '44444444-4444-4444-8444-000000000005', decode('0d0e0f', 'hex')),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000002', 'note', '44444444-4444-4444-8444-000000000005', decode('1a1b1c', 'hex'));
insert into app.consent_notices (id, tenant_id, version, language, body) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000001', '11111111-1111-4111-8111-000000000001', 1, 'en',
   '{"title":"t","intro":"i","withdrawal":"w","fields":[{"key":"name","label":"Name"}],"purposes":[{"purpose":"counselling_contact","label":"c","detail":"d","required":true},{"purpose":"marketing_whatsapp","label":"m","detail":"d","required":false}]}');
insert into app.consents (tenant_id, lead_id, purpose, given_at, notice_id, channel) values
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'counselling_contact', now(), 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'staff'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000002', 'counselling_contact', now(), 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'staff'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000003', 'counselling_contact', now(), 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'web_enquiry');

-- ---- A. the portal --------------------------------------------------------------------------------------------------------------
select is(pg_temp.val('55555555-5555-4555-8555-000000000001', 'aal1', $$select jsonb_array_length(api.my_privacy_profiles())::text$$), '2', 'the parent sees the two profiles they may view');
select is(pg_temp.val('55555555-5555-4555-8555-000000000001', 'aal1', $$select (api.my_privacy_profiles())::text ~ 'Chitra|Stranger|PR0003'$$), 'false', 'and not the other account''s');
select is(pg_temp.val('55555555-5555-4555-8555-000000000001', 'aal1', $$select (api.my_privacy_profiles())->0->'consents'->0->>'state'$$), 'given', 'with their consents by purpose');
select is(pg_temp.val('55555555-5555-4555-8555-000000000001', 'aal1', $$select (api.create_privacy_request('77777777-7777-4777-8777-000000000001', 'correction', decode('aabb', 'hex')))->>'created'$$), 'true', 'the parent asks for a correction on the first child''s profile');
select is((select raised_by || '|' || verification_method || '|' || status || '|' || (due_at - received_at)::text from app.privacy_requests where kind = 'correction'), 'portal|portal_session|open|90 days', 'raised in the portal, checked by the sign-in, due in 90 days');
select is((select enquiry_ref from app.privacy_requests where kind = 'correction'), 'NA-27-PR0001', 'it names the profile by its reference');
select is(pg_temp.val('55555555-5555-4555-8555-000000000001', 'aal1', $$select (api.create_privacy_request('77777777-7777-4777-8777-000000000001', 'correction', null))->>'code'$$), 'already_open', 'the same request twice is one');
select is(pg_temp.val('55555555-5555-4555-8555-000000000001', 'aal1', $$select (api.create_privacy_request('77777777-7777-4777-8777-000000000003', 'grievance', null))->>'code'$$), 'no_access', 'a profile of another account cannot be asked about');
select is(pg_temp.val('55555555-5555-4555-8555-000000000001', 'aal1', $$select (api.create_privacy_request('77777777-7777-4777-8777-000000000001', 'access', null))->>'code'$$), 'bad_kind', 'access is by the export, not by a request');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (api.create_privacy_request('77777777-7777-4777-8777-000000000001', 'grievance', null))->>'code'$$), 'no_access', 'staff use the identification path, not the portal call');
select is(pg_temp.val(null, null, $$select (api.create_privacy_request('77777777-7777-4777-8777-000000000001', 'grievance', null))->>'code'$$), 'error:42501', 'a request with no sign-in cannot call it');
select is(pg_temp.val('55555555-5555-4555-8555-000000000001', 'aal1', $$select (api.create_privacy_request('77777777-7777-4777-8777-000000000002', 'erasure', null))->>'created'$$), 'true', 'the parent asks for the second child''s data to be erased');
select is((select status from app.privacy_requests where kind = 'erasure'), 'open', 'which changes nothing until the DPO takes it forward');
select is((select erasure_state from app.leads where id = '77777777-7777-4777-8777-000000000002'), 'none', 'the profile is as it was');
select is(pg_temp.val('55555555-5555-4555-8555-000000000001', 'aal1', $$select count(*)::text from api.list_privacy_requests()$$), '2', 'the parent reads their two requests');
select is(pg_temp.val('55555555-5555-4555-8555-000000000002', 'aal1', $$select count(*)::text from api.list_privacy_requests()$$), '0', 'the other account reads none of them');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select count(*)::text from api.list_privacy_requests()$$), '2', 'the DPO reads all of them');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal1', $$select count(*)::text from api.list_privacy_requests()$$), '0', 'the DPO needs a second factor to read them');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select count(*)::text from api.list_privacy_requests()$$), '0', 'a counsellor reads none');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select count(*)::text from api.list_privacy_requests()$$), '0', 'and the director reads none: the approvals list is their way in');

-- ---- B. the DPO answers ---------------------------------------------------------------------------------------------------------
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', format($$select (api.apply_correction(%L, '{"city":"Thrissur"}'::jsonb, null))->>'code'$$, (select id from app.privacy_requests where kind = 'correction'))), 'not_permitted', 'a counsellor cannot apply a correction');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', format($$select (api.apply_correction(%L, '{"dob_declared":"1999-01-01"}'::jsonb, null))->>'code'$$, (select id from app.privacy_requests where kind = 'correction'))), 'bad_fields', 'the date of birth is not corrected here');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', format($$select (api.apply_correction(%L, '{"city":"Thrissur","last_name":"Firstchild-Nair"}'::jsonb, decode('99', 'hex')))->>'corrected'$$, (select id from app.privacy_requests where kind = 'correction'))), 'true', 'the DPO corrects the city and the last name');
select is((select city || '|' || last_name from app.leads where id = '77777777-7777-4777-8777-000000000001'), 'Thrissur|Firstchild-Nair', 'on the profile of the request');
select is((select status || '|' || outcome from app.privacy_requests where kind = 'correction'), 'completed|corrected', 'and the request is closed as corrected');
select is((select actions_taken::text from app.privacy_requests where kind = 'correction'), '["city", "last_name", "corrected"]', 'listing the fields by name only');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', format($$select (api.respond_privacy_request(%L, 'fulfilled', null))->>'code'$$, (select id from app.privacy_requests where kind = 'erasure'))), 'erasure_needs_two', 'an erasure cannot be closed as fulfilled by one person');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', format($$select (api.respond_privacy_request(%L, 'nonsense', null))->>'code'$$, (select id from app.privacy_requests where kind = 'erasure'))), 'bad_outcome', 'an unknown outcome is refused');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', format($$select (api.respond_privacy_request(%L, 'corrected', null))->>'code'$$, (select id from app.privacy_requests where kind = 'erasure'))), 'bad_outcome', 'corrected is not a reply: only the correction itself writes it');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', format($$select (api.respond_privacy_request(%L, 'refused', null))->>'code'$$, (select id from app.privacy_requests where kind = 'erasure'))), 'not_permitted', 'the administrator cannot answer');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', format($$select (api.respond_privacy_request(%L, 'refused', decode('77', 'hex')))->>'responded'$$, (select id from app.privacy_requests where kind = 'erasure'))), 'true', 'the DPO can refuse an erasure before it goes forward');
select is((select status || '|' || outcome from app.privacy_requests where kind = 'erasure'), 'rejected|refused', 'which closes it');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', format($$select (api.respond_privacy_request(%L, 'refused', null))->>'code'$$, (select id from app.privacy_requests where kind = 'erasure'))), 'not_open', 'a closed request cannot be answered again');
select is((select count(*) from app.audit_log where action = 'access_denied' and detail ->> 'kind' = 'privacy_respond'), 2::bigint, 'the two refusals above are in the audit log');

-- ---- C. the export --------------------------------------------------------------------------------------------------------------
create temp table audit_mark as select count(*) as n from app.audit_log where action = 'privileged_read';
select is(pg_temp.val('55555555-5555-4555-8555-000000000001', 'aal1', $$select (api.privacy_export('77777777-7777-4777-8777-000000000001'))->>'granted'$$), 'true', 'the parent exports the first child''s data');
create temp table export_a as select pg_temp.val('55555555-5555-4555-8555-000000000001', 'aal1', $$select (api.privacy_export('77777777-7777-4777-8777-000000000001'))::text$$) as j;
select ok((select j like '%Asha%Firstchild%' and j like '%NA-27-PR0001%' and j like '%98xxxxxx01%' and j like '%Kerala%' from export_a), 'it holds the profile: name, reference, masked number, state');
select ok((select j like '%NA-27-PR0004%' and j like '%DQ4P%' from export_a), 'and the profile merged into it, notes included as ciphertext');
select is((select j like '%Bhanu%' or j like '%Secondchild%' or j like '%NA-27-PR0002%' or j like '%97xxxxxx02%' or j like '%Ghsc%' from export_a), false, 'but nothing of the sibling profile under the same account');
select is((select j like '%Chitra%' or j like '%Stranger%' or j like '%NA-27-PR0003%' from export_a), false, 'nor of another account');
select is((select j like '%secret-category%' from export_a), false, 'the sensitive part (P3) is not in the P2 export');
select is((select j like '%wcHB%' or j like '%0dHR%' or j like '%c1c1c1%' or j like '%d1d1d1%' from export_a), false, 'and no contact ciphertext leaves: only the masked copy');
select ok((select (j::jsonb -> 'data' -> 'consents' -> 0 ->> 'purpose') = 'counselling_contact' and jsonb_array_length(j::jsonb -> 'data' -> 'timeline') = 2 from export_a), 'the consents and the timeline are in it (two lines: the call and the merged profile''s note)');
select is((select count(*) from app.audit_log where action = 'privileged_read' and detail ->> 'kind' = 'access_export') - (select n from audit_mark), 2::bigint, 'each export is a privileged_read row (two so far)');
select is((select count(*) from app.audit_log where action = 'privileged_read' and detail ->> 'kind' = 'access_export' and detail ->> 'by' = 'portal'), 2::bigint, 'recorded as made from the portal');
select is((select count(*) from app.privacy_requests where kind = 'access' and status = 'completed' and requester_id = '55555555-5555-4555-8555-000000000001'), 2::bigint, 'each is also an access request, opened and closed');
select is(pg_temp.val('55555555-5555-4555-8555-000000000002', 'aal1', $$select (api.privacy_export('77777777-7777-4777-8777-000000000001'))->>'code'$$), 'no_access', 'another account cannot export it');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.privacy_export('77777777-7777-4777-8777-000000000001'))->>'code'$$), 'no_access', 'a counsellor cannot export it this way');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (api.privacy_export('77777777-7777-4777-8777-000000000001'))->>'code'$$), 'no_access', 'the DPO cannot export it without an access request');
select is(pg_temp.svc($$select (api.svc_create_privacy_request('44444444-4444-4444-8444-000000000003', '77777777-7777-4777-8777-000000000001', 'access', null))->>'created'$$), 'true', 'the DPO raises an access request for an identified person');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', format($$select (api.privacy_export('77777777-7777-4777-8777-000000000002', %L))->>'code'$$, (select id from app.privacy_requests where kind = 'access' and requester_id is null))), 'no_access', 'the request does not open another profile');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal1', format($$select (api.privacy_export('77777777-7777-4777-8777-000000000001', %L))->>'code'$$, (select id from app.privacy_requests where kind = 'access' and requester_id is null))), 'no_access', 'nor without a second factor');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', format($$select (api.privacy_export('77777777-7777-4777-8777-000000000001', %L))->>'granted'$$, (select id from app.privacy_requests where kind = 'access' and requester_id is null))), 'true', 'with the request the DPO exports the profile');
select is((select actions_taken::text from app.privacy_requests where kind = 'access' and requester_id is null), '["export_generated"]', 'and the request says an export was made');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (api.privacy_export('77777777-7777-4777-8777-000000000001'))->>'code'$$), 'no_access', 'one request is not a standing right');
update app.privacy_requests set status = 'completed', outcome = 'fulfilled', closed_at = now() where kind = 'access' and requester_id is null;
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', format($$select (api.privacy_export('77777777-7777-4777-8777-000000000001', %L))->>'code'$$, (select id from app.privacy_requests where kind = 'access' and requester_id is null))), 'no_access', 'a closed request opens nothing');

-- ---- D. identification ----------------------------------------------------------------------------------------------------------
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (api.svc_privacy_identify('44444444-4444-4444-8444-000000000003', 'NA-27-PR0001', true))->>'identified'$$), 'error:42501', 'a token, even the DPO''s, cannot call the identification functions');
select is(pg_temp.svc($$select (select profile_found::text || ':' || (phone_enc is not null)::text || ':' || (email_enc is not null)::text from api.svc_privacy_contact('44444444-4444-4444-8444-000000000003', 'NA-27-PR0001'))$$), 'true:true:true', 'the service reads the contacts of a profile by its reference');
select is(pg_temp.svc($$select (select profile_found::text from api.svc_privacy_contact('44444444-4444-4444-8444-000000000003', 'NA-27-NOPE'))$$), 'false', 'an unknown reference answers as nothing');
select is(pg_temp.svc($$select (select profile_found::text from api.svc_privacy_contact('44444444-4444-4444-8444-000000000003', 'NA-27-PR0004'))$$), 'false', 'and a merged duplicate answers as nothing: the person has one profile');
select is((select count(*) from app.audit_log where action = 'privileged_read' and detail ->> 'kind' = 'privacy_identify'), 1::bigint, 'the one read of contacts is a privileged_read row');
select is((select detail ->> 'by' from app.audit_log where action = 'privileged_read' and detail ->> 'kind' = 'privacy_identify'), '44444444-4444-4444-8444-000000000003', 'which says which staff member asked');
create temp table contact_mark as select (select count(*) from app.audit_log where action = 'privileged_read') as reads, (select count(*) from app.audit_log where action = 'access_denied' and detail ->> 'kind' = 'privacy_identify') as denied;
select is(pg_temp.svc($$select (select profile_found::text || ':' || code || ':' || (phone_enc is not null)::text || ':' || (email_enc is not null)::text from api.svc_privacy_contact('44444444-4444-4444-8444-000000000005', 'NA-27-PR0001'))$$), 'false:not_permitted:false:false', 'a counsellor cannot have the contacts of a profile sent for a code: refused, no ciphertext');
select is(pg_temp.svc($$select (select code from api.svc_privacy_contact('44444444-4444-4444-8444-000000000001', 'NA-27-PR0001'))$$), 'not_permitted', 'nor can the director');
select is(pg_temp.svc($$select (select code from api.svc_privacy_contact(null, 'NA-27-PR0001'))$$), 'not_permitted', 'nor a call that names nobody');
select is((select count(*) from app.audit_log where action = 'privileged_read') - (select reads from contact_mark), 0::bigint, 'none of the three read a contact');
select is((select count(*) from app.audit_log where action = 'access_denied' and detail ->> 'kind' = 'privacy_identify' and detail ->> 'code' = 'not_permitted') - (select denied from contact_mark), 3::bigint, 'and each is an access_denied row');
select is(pg_temp.svc($$select (api.svc_privacy_identify('44444444-4444-4444-8444-000000000003', 'NA-27-PR0001', true))->>'identified'$$), 'true', 'a right pair is accepted');
select is(pg_temp.svc($$select (api.svc_privacy_identify('44444444-4444-4444-8444-000000000003', 'NA-27-PR0001', true))->>'lead_id'$$), '77777777-7777-4777-8777-000000000001', 'and names the profile');
create temp table denied_mark as select count(*) as n from app.audit_log where action = 'access_denied' and detail ->> 'kind' = 'privacy_identify';
select is(pg_temp.svc($$select (api.svc_privacy_identify('44444444-4444-4444-8444-000000000003', 'NA-27-PR0001', false))->>'code'$$), 'wrong_pair', 'a right reference with a wrong code is refused');
select is(pg_temp.svc($$select (api.svc_privacy_identify('44444444-4444-4444-8444-000000000003', 'NA-27-ZZZZ', true))->>'code'$$), 'wrong_pair', 'a code for a reference that is not on any profile is refused the same way');
select is(pg_temp.svc($$select (api.svc_privacy_identify('44444444-4444-4444-8444-000000000005', 'NA-27-PR0001', true))->>'code'$$), 'not_permitted', 'and a staff member who is not the DPO cannot identify anyone');
select is((select count(*) from app.audit_log where action = 'access_denied' and detail ->> 'kind' = 'privacy_identify') - (select n from denied_mark), 3::bigint, 'each refusal is an access_denied row');
select is((select count(*) from app.audit_log where action = 'access_denied' and detail ->> 'kind' = 'privacy_identify' and detail ->> 'code' = 'wrong_pair'), 2::bigint, 'two of them say wrong_pair');
select is((select count(*) from app.audit_log a where a::text ~ '(NA-27-ZZZZ|NA-27-PR0001)' and a.action = 'access_denied'), 0::bigint, 'and none holds the reference that was typed');
update app.leads set erasure_state = 'restricted', restricted_at = now() where id = '77777777-7777-4777-8777-000000000003';
select is(pg_temp.svc($$select (api.svc_privacy_identify('44444444-4444-4444-8444-000000000003', 'NA-27-PR0003', true))->>'code'$$), 'wrong_pair', 'a restricted profile cannot be identified: it answers as a wrong pair');
-- The restricted profile (L3) is not there for its own holder either.
select is(pg_temp.val('55555555-5555-4555-8555-000000000002', 'aal1', $$select jsonb_array_length(api.my_privacy_profiles())::text$$), '0', 'the holder of a restricted profile is not shown it');
select is(pg_temp.val('55555555-5555-4555-8555-000000000002', 'aal1', $$select (api.privacy_export('77777777-7777-4777-8777-000000000003'))->>'code'$$), 'no_access', 'nor can they export it');
select is(pg_temp.val('55555555-5555-4555-8555-000000000002', 'aal1', $$select (api.create_privacy_request('77777777-7777-4777-8777-000000000003', 'grievance', null))->>'code'$$), 'no_access', 'nor raise a request on it');
select is(pg_temp.svc($$select (api.svc_create_privacy_request('44444444-4444-4444-8444-000000000005', '77777777-7777-4777-8777-000000000001', 'grievance', null))->>'code'$$), 'not_permitted', 'only the DPO raises a request for a person');
select is(pg_temp.svc($$select (api.svc_create_privacy_request('44444444-4444-4444-8444-000000000003', '77777777-7777-4777-8777-000000000003', 'grievance', null))->>'code'$$), 'unknown_profile', 'not one for a restricted profile');
select is(pg_temp.svc($$select (api.svc_create_privacy_request('44444444-4444-4444-8444-000000000003', '77777777-7777-4777-8777-000000000001', 'erasure', decode('55', 'hex')))->>'created'$$), 'true', 'the DPO raises an erasure for the identified person');
select is((select raised_by || '|' || verification_method || '|' || created_by::text from app.privacy_requests where kind = 'erasure' and raised_by = 'dpo'), 'dpo|enquiry_ref_otp|44444444-4444-4444-8444-000000000003', 'recorded as raised by the DPO, identified by reference and code');
select is(pg_temp.svc($$select (api.svc_create_privacy_request('44444444-4444-4444-8444-000000000003', '77777777-7777-4777-8777-000000000001', 'bogus', null))->>'code'$$), 'bad_kind', 'an unknown kind is refused');
select is(pg_temp.val(null, null, $$select (api.svc_privacy_contact('44444444-4444-4444-8444-000000000003', 'NA-27-PR0001'))::text$$), 'error:42501', 'a request with no sign-in cannot ask for contacts');


-- ---- E. the DPO's list: open first, one by its id ---------------------------------------------------------------------------------------
-- An open grievance from 300 days ago, behind a pile of newer closed requests. The list holds the newest first, so a short list used to lose it.
insert into app.privacy_requests (id, tenant_id, kind, lead_id, enquiry_ref, raised_by, verification_method, received_at, due_at, status, created_by)
values ('88888888-8888-4888-8888-0000000000aa', '11111111-1111-4111-8111-000000000001', 'grievance', '77777777-7777-4777-8777-000000000002', 'NA-27-PR0002', 'dpo', 'enquiry_ref_otp',
        now() - interval '300 days', now() - interval '210 days', 'open', '44444444-4444-4444-8444-000000000003');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (select count(*) from api.list_privacy_requests(null, 2) where id = '88888888-8888-4888-8888-0000000000aa')::text$$), '1', 'a short list holds the old open request: the ones that wait come first');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (select count(*) from api.list_privacy_requests(null, 2) where status = 'open')::text$$), '2', 'and a list as long as the open ones is only those');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (select count(*) from api.list_privacy_requests(null, 100, '88888888-8888-4888-8888-0000000000aa'))::text$$), '1', 'one request by its id, however old and however many are newer');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (select count(*) from api.list_privacy_requests(null, 100, '88888888-8888-4888-8888-0000000000ab'))::text$$), '0', 'an id that is not a request is nothing');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (select count(*) from api.list_privacy_requests(null, 100, '88888888-8888-4888-8888-0000000000aa'))::text$$), '0', 'and a counsellor is not shown it by its id');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (select legal_hold::text from api.list_privacy_requests(null, 100, '88888888-8888-4888-8888-0000000000aa'))$$), 'false', 'the request says whether a legal hold stands on its person: none');
update app.leads set legal_hold = true where id = '77777777-7777-4777-8777-000000000002';
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (select legal_hold::text from api.list_privacy_requests(null, 100, '88888888-8888-4888-8888-0000000000aa'))$$), 'true', 'and one does once a profile of the person is held');

-- ---- F. the R2 facts in the export (R2-M3) -----------------------------------------------------------------------------------------
-- The person's own application facts are in the file; an offer names no quota and no category seat; a P3 or sealed field is named
-- and never opened.
insert into app.intakes (id, tenant_id, academic_year, opens_on) values ('eeeeeeee-eeee-4eee-8eee-000000000009', '11111111-1111-4111-8111-000000000001', '2027-28', current_date - 1);
insert into app.applications (id, tenant_id, lead_id, intake_id, programme_ids, status, application_number, form_answers) values
  ('abababab-abab-4bab-8bab-000000000009', '11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'eeeeeeee-eeee-4eee-8eee-000000000009',
   array['33333333-3333-4333-8333-000000000001']::uuid[], 'rejected', 'NA-A27-000009', '{"x_hostel":"yes please"}');
insert into app.applicants (lead_id, tenant_id, legal_name, gender) values ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'Asha Legal', 'female');
insert into app.applicant_sensitive (lead_id, tenant_id, category, religion, family_income_enc) values ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'st', 'zz-religion', '\xbeef');
insert into app.documents (tenant_id, application_id, doc_type, s3_key, deleted_at) values ('11111111-1111-4111-8111-000000000001', 'abababab-abab-4bab-8bab-000000000009', 'class_12', 'quarantine/zz-key', null), ('11111111-1111-4111-8111-000000000001', 'abababab-abab-4bab-8bab-000000000009', 'photo', 'quarantine/zz-gone', now());
insert into app.guardians (tenant_id, lead_id, relation, name, phone_enc, annual_income_enc) values ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'mother', 'Mum Name', '\xcafe', '\xf00d');
insert into app.academic_records (tenant_id, lead_id, kind, board, percentage, roll_number_enc) values ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'class_10', 'CBSE', 91, '\xd00d');
insert into app.payments (tenant_id, application_id, payer, purpose, method, amount_paise, status, razorpay_payment_id) values ('11111111-1111-4111-8111-000000000001', 'abababab-abab-4bab-8bab-000000000009', 'applicant', 'application_fee', 'upi', 50000, 'failed', 'pay_zz');
insert into app.offers (tenant_id, application_id, programme_id, quota, category_seat, fee_due_paise) values ('11111111-1111-4111-8111-000000000001', 'abababab-abab-4bab-8bab-000000000009', '33333333-3333-4333-8333-000000000001', 'management', 'st', 100);
create temp table export_r2 as select (pg_temp.val('55555555-5555-4555-8555-000000000001', 'aal1', $$select (api.privacy_export('77777777-7777-4777-8777-000000000001'))::text$$))::jsonb -> 'data' as d;
select is((select (d -> 'applications' -> 0 ->> 'status') || ':' || (d -> 'applications' -> 0 ->> 'application_number') || ':' || (d -> 'applications' -> 0 -> 'programmes' ->> 0) from export_r2), 'under_review:NA-A27-000009:BSc Computing', 'the application, with the status that is told');
select is((select d -> 'applications' -> 0 -> 'answers' -> 0 ->> 'question' || '=' || (d -> 'applications' -> 0 -> 'answers' -> 0 ->> 'answer') from export_r2), 'x_hostel=yes please', 'and the answers to the college''s own questions');
select is((select (d -> 'applicants' -> 0 ->> 'legal_name') || ':' || (d -> 'guardians' -> 0 ->> 'name') || ':' || (d -> 'academic_records' -> 0 ->> 'board') from export_r2), 'Asha Legal:Mum Name:CBSE', 'the applicant, the guardians and the records');
select is((select (d -> 'payments' -> 0 ->> 'status') || ':' || (d -> 'payments' -> 0 ->> 'payer') || ':' || (d -> 'offers' -> 0 ->> 'fee_due_paise') from export_r2), 'failed:applicant:100', 'the payments and the offer');
select is((select (d -> 'offers' -> 0) ?| array['quota', 'category_seat'] from export_r2), false, 'an offer names no quota and no category seat');
select is((select d -> 'held_not_included' from export_r2), '["category", "document_class_12", "family_income", "mother_income", "mother_phone", "religion", "test_roll_number"]'::jsonb, 'what is held and not included is named');
select is((select d::text ~ 'zz-|management|secret-category|cafe|beef|f00d|d00d|pay_zz|\\\\x' from export_r2), false, 'and no value of it, no contact and no ciphertext is in the file');
select is((select d::text like '%obc_ncl%' or d::text like '%"st"%' from export_r2), false, 'no category anywhere');
select is(pg_temp.val('55555555-5555-4555-8555-000000000002', 'aal1', $$select (api.privacy_export('77777777-7777-4777-8777-000000000001'))->>'code'$$), 'no_access', 'another account still cannot export it');

-- R2-M5: what the college asked the person for is about them, a sensitive type named too: it is their own file.
insert into app.deficiencies (tenant_id, application_id, doc_type, reason_code, note, raised_at, resolved_at, resolution) values
  ('11111111-1111-4111-8111-000000000001', 'abababab-abab-4bab-8bab-000000000009', 'category_certificate', 'unclear', 'The stamp cannot be read.', '2027-06-02 04:00+00', null, null),
  ('11111111-1111-4111-8111-000000000001', 'abababab-abab-4bab-8bab-000000000009', 'class_12', 'missing', null, '2027-06-01 04:00+00', '2027-06-03 04:00+00', 'sent');
create temp table export_r2m5 as select (pg_temp.val('55555555-5555-4555-8555-000000000001', 'aal1', $$select (api.privacy_export('77777777-7777-4777-8777-000000000001'))::text$$))::jsonb -> 'data' as d;
select is((select d -> 'document_requests' from export_r2m5),
  jsonb_build_array(
    jsonb_build_object('type', 'class_12', 'reason_code', 'missing', 'note', null, 'asked_at', '2027-06-01T04:00:00+00:00'::timestamptz, 'closed_at', '2027-06-03T04:00:00+00:00'::timestamptz),
    jsonb_build_object('type', 'category_certificate', 'reason_code', 'unclear', 'note', 'The stamp cannot be read.', 'asked_at', '2027-06-02T04:00:00+00:00'::timestamptz, 'closed_at', null)),
  'what was asked for, when, why, and whether it is closed');
select is((select d::text like '%raised_by%' or d::text like '%send_%' from export_r2m5), false, 'and nothing of who asked or how the message went');

-- And what the college decided on each file it holds, in its officer's words. Never the file, its key, its name or who decided.
update app.documents set verification_status = 'rejected', rejection_code = 'wrong_person', rejection_reason = 'This is someone else.', decided_at = '2027-06-04 04:00+00',
  uploaded_at = '2027-05-30 04:00+00', verified_by = '44444444-4444-4444-8444-000000000003'
where application_id = 'abababab-abab-4bab-8bab-000000000009' and doc_type = 'class_12';
create temp table export_files as select (pg_temp.val('55555555-5555-4555-8555-000000000001', 'aal1', $$select (api.privacy_export('77777777-7777-4777-8777-000000000001'))::text$$))::jsonb -> 'data' as d;
select is((select d -> 'documents' from export_files), jsonb_build_array(jsonb_build_object('type', 'class_12', 'source', 'upload', 'uploaded_at', '2027-05-30T04:00:00+00:00'::timestamptz,
  'verification_status', 'rejected', 'rejection_code', 'wrong_person', 'rejection_reason', 'This is someone else.', 'decided_at', '2027-06-04T04:00:00+00:00'::timestamptz)),
  'each file held, its decision and why; a removed one is not there');


-- ---- G. the payments in the export (R2-M6) -----------------------------------------------------------------------------------------
-- What the person paid and how. A linked parent who paid reads only as "guardian". The office's words and who worked on it stay out;
-- the reference the payer gave is theirs and is in.
delete from app.payments where application_id = 'abababab-abab-4bab-8bab-000000000009';
insert into app.payments (id, tenant_id, application_id, payer, purpose, method, amount_paise, status, receipt_number, gst_percent, gstin, razorpay_order_id, razorpay_payment_id, captured_at, created_at) values
  ('abcdabcd-abcd-4bcd-8bcd-000000000001', '11111111-1111-4111-8111-000000000001', 'abababab-abab-4bab-8bab-000000000009', 'guardian', 'application_fee', 'upi', 59000, 'refunded',
   'NA-R27-000001', 18, '32ABCDE1234F1Z5', 'order_zz', 'pay_zz', '2027-06-05 04:00+00', '2027-06-05 03:00+00');
insert into app.refunds (tenant_id, application_id, payment_id, reason, amount_paise, status, processed_at) values
  ('11111111-1111-4111-8111-000000000001', 'abababab-abab-4bab-8bab-000000000009', 'abcdabcd-abcd-4bcd-8bcd-000000000001', 'duplicate_capture', 59000, 'processed', '2027-06-07 04:00+00');
insert into app.payments (id, tenant_id, application_id, payer, purpose, channel, method, amount_paise, status, reference, bank, note, recorded_by, recorded_at, checked_by, checked_at, check_note, receipt_number, captured_at, created_at) values
  ('abcdabcd-abcd-4bcd-8bcd-000000000002', '11111111-1111-4111-8111-000000000001', 'abababab-abab-4bab-8bab-000000000009', 'applicant', 'admission_fee', 'office', 'bank_transfer', 100000, 'captured',
   'UTR778899', 'State Bank', 'zz-office-note', '44444444-4444-4444-8444-000000000001', '2027-06-06 04:00+00', '44444444-4444-4444-8444-000000000002', '2027-06-06 05:00+00', 'zz-check-note',
   'NA-R27-000002', '2027-06-06 05:00+00', '2027-06-06 04:00+00');
create temp table export_pay as select (pg_temp.val('55555555-5555-4555-8555-000000000001', 'aal1', $$select (api.privacy_export('77777777-7777-4777-8777-000000000001'))::text$$))::jsonb -> 'data' as d;
select is((select d -> 'payments' -> 0 from export_pay), jsonb_build_object('purpose', 'application_fee', 'payer', 'guardian', 'method', 'upi', 'amount_paise', 59000, 'status', 'refunded',
    'created_at', '2027-06-05T03:00:00+00:00'::timestamptz, 'paid_at', '2027-06-05T04:00:00+00:00'::timestamptz, 'receipt_number', 'NA-R27-000001', 'reference', null, 'bank', null,
    'tax', jsonb_build_object('percent', 18.00, 'gstin', '32ABCDE1234F1Z5', 'tax_paise', 9000), 'returned_at', '2027-06-07T04:00:00+00:00'::timestamptz, 'returned_paise', 59000),
  'an online payment by a parent: item, amount, how, state, when, receipt, tax, and when and how much came back');
select is((select d -> 'payments' -> 1 from export_pay), jsonb_build_object('purpose', 'admission_fee', 'payer', 'applicant', 'method', 'bank_transfer', 'amount_paise', 100000, 'status', 'captured',
    'created_at', '2027-06-06T04:00:00+00:00'::timestamptz, 'paid_at', '2027-06-06T05:00:00+00:00'::timestamptz, 'receipt_number', 'NA-R27-000002', 'reference', 'UTR778899', 'bank', 'State Bank',
    'tax', null, 'returned_at', null, 'returned_paise', null), 'an office payment carries the reference the payer gave');
select is((select d::text ~ 'zz-|pay_zz|order_zz|44444444-|"Dir"|"Adm"|recorded|checked|note":"zz' from export_pay), false, 'and no office note, no checker, no staff name or id, no gateway id');

select * from finish();
rollback;
