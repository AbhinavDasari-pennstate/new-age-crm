-- R1-M7: turning 18 (blueprint 7.0 "Turning 18", C-2). The job runs on a date the test names, so any day is a fake day.
--   A. the daily scan: a case and the first notices on the 18th birthday, a reminder every 7 days after the 30 day window.
--   B. a profile's purposes pause while the claim is open, and the counselling contact continues.
--   C. the student's own account: a one-time code on their own contact proves the contact and moves nothing.
--   D. the DigiLocker match moves ownership in one transaction; a miss moves nothing and is audited and rate limited.
--   E. what the handover does: the parent keeps an adult-linked view, old consents are superseded (not edited), the student gives their own.
--   F. the one-transaction guarantee, and the way on without a match: staff recovery only.
--   (C and D also prove that the student's own contact, sealed at the claim, replaces the parent's at the handover, and E that a
--   consent a person gave for themselves is not worded as "my child's".)
begin;
select plan(129);

create function pg_temp.call(p_role text, p_sub uuid, p_stmt text, p_aal text default null) returns text language plpgsql as $fn$
declare v text;
begin
  perform set_config('request.jwt.claims', (jsonb_build_object('role', p_role, 'sub', p_sub) || case when p_aal is null then '{}'::jsonb else jsonb_build_object('aal', p_aal) end)::text, true);
  begin
    execute format('set local role %I', p_role);
    execute p_stmt into v;
    reset role;
    perform set_config('request.jwt.claims', '', true);
    return v;
  exception when others then
    reset role;
    perform set_config('request.jwt.claims', '', true);
    return 'error:' || sqlstate;
  end;
end $fn$;

create function pg_temp.body(p_label text, p_purposes text[]) returns jsonb language sql as $fn$
  select jsonb_build_object(
    'title', p_label, 'intro', 'Why we ask', 'withdrawal', 'Withdraw any time on your account page',
    'fields', jsonb_build_array(jsonb_build_object('key', 'name', 'label', 'Name'), jsonb_build_object('key', 'phone', 'label', 'Phone')),
    'purposes', (select jsonb_agg(jsonb_build_object('purpose', p, 'label', p_label || ' ' || p, 'detail', 'Detail of ' || p, 'required', p = 'counselling_contact')) from unnest(p_purposes) p))
$fn$;
create function pg_temp.publish() returns text language sql as $fn$
  select pg_temp.call('service_role', null, format($$ select api.svc_publish_consent_notice(%L::jsonb, %L::jsonb) ->> 'version' $$,
    pg_temp.body('EN', array['counselling_contact', 'marketing_email']) || jsonb_build_object('parent', pg_temp.body('PEN', array['counselling_contact', 'contact_child_directly'])),
    pg_temp.body('HI', array['counselling_contact', 'marketing_email']) || jsonb_build_object('parent', pg_temp.body('PHI', array['counselling_contact', 'contact_child_directly']))))
$fn$;

insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id, parent_path_signoff_ref) values (true, '11111111-1111-4111-8111-000000000001', 'LAW-1');
insert into auth.users (id, email) values
  ('44444444-4444-4444-8444-000000000001', 'cns@college.example'), ('44444444-4444-4444-8444-000000000002', 'adm@college.example'),
  ('55555555-5555-4555-8555-000000000001', 'parent@x.example'),
  ('66666666-6666-4666-8666-000000000001', 's1@x.example'), ('66666666-6666-4666-8666-000000000002', 's2@x.example'), ('66666666-6666-4666-8666-000000000003', 's3@x.example'),
  ('66666666-6666-4666-8666-000000000004', 's4@x.example'), ('66666666-6666-4666-8666-000000000005', 's5@x.example');
insert into app.staff_users (id, tenant_id, name, work_email) values
  ('44444444-4444-4444-8444-000000000001', '11111111-1111-4111-8111-000000000001', 'Counsellor', 'cns@college.example'),
  ('44444444-4444-4444-8444-000000000002', '11111111-1111-4111-8111-000000000001', 'Admin', 'adm@college.example');
insert into app.memberships (tenant_id, staff_user_id, role_id) values
  ('11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000001', (select id from app.roles where code = 'CNS')),
  ('11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000002', (select id from app.roles where code = 'ADM'));
insert into app.programmes (id, tenant_id, name, name_hi, slug, level, summary, listed) values
  ('33333333-3333-4333-8333-000000000001', '11111111-1111-4111-8111-000000000001', 'BSc One', 'BSc One Hi', 'prog-one', 'UG', '{"en":"About","hi":"About hi"}', true);
-- S4 is an applicant who already owns another profile; S5 has an account with no profile.
insert into app.account_holders (id, tenant_id, kind, name) values ('66666666-6666-4666-8666-000000000004', '11111111-1111-4111-8111-000000000001', 'self', 'Student Four');
insert into app.leads (id, tenant_id, first_name, dob_declared, source) values
  ('77777777-7777-4777-8777-0000000000a4', '11111111-1111-4111-8111-000000000001', 'Other', (current_date - interval '25 years')::date, 'web_enquiry');
insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view, can_pay, consent_giver) values
  ('11111111-1111-4111-8111-000000000001', '66666666-6666-4666-8666-000000000004', '77777777-7777-4777-8777-0000000000a4', 'self', true, true, true, true);

select is(pg_temp.publish(), '1', 'the notice, with the parent wording, is published');
create temp table notices as select id, language, version from app.consent_notices;
grant select on notices to public;
select pg_temp.call('service_role', null, $$ select api.svc_parent_begin('55555555-5555-4555-8555-000000000001') ->> 'status' $$);
select is(pg_temp.call('service_role', null, $$ select api.svc_parent_verify('55555555-5555-4555-8555-000000000001', 'interim_declaration', null, 'Meera Rao', (current_date - interval '40 years')::date) ->> 'status' $$), 'verified', 'the parent is verified');

-- A child is added through the real function. Asha turns 18 in 10 days, Bram in 40, Chitra is 12, Dev turns 18 in 100.
create function pg_temp.child(p_lead uuid, p_first text, p_dob date, p_own_number boolean) returns text language plpgsql as $fn$
begin
  return pg_temp.call('service_role', null, format(
    $$ select api.svc_parent_create_child('55555555-5555-4555-8555-000000000001'::uuid, %L::uuid, null, %L, 'Rao', 'Telangana', array['33333333-3333-4333-8333-000000000001']::uuid[], %L::date, 'parent',
         (select id from notices where language = 'en' order by version limit 1), %L::text[], %L, '98xxxxxx01', decode('0a0b', 'hex'), null, null, null, %s) ->> 'status' $$,
    p_lead, p_first, p_dob, case when p_own_number then '{counselling_contact,contact_child_directly}' else '{counselling_contact}' end, 'bidx-' || p_first,
    case when p_own_number then $$decode('0e0f', 'hex')$$ else 'null' end));
end $fn$;
grant execute on function pg_temp.child(uuid, text, date, boolean), pg_temp.call(text, uuid, text, text), pg_temp.publish(), pg_temp.body(text, text[]) to public;

select is(pg_temp.child('77777777-7777-4777-8777-000000000001', 'Asha', (current_date - interval '18 years' + interval '10 days')::date, true), 'created', 'Asha, who turns 18 in 10 days, with her own number');
select is(pg_temp.child('77777777-7777-4777-8777-000000000002', 'Bram', (current_date - interval '18 years' + interval '40 days')::date, false), 'created', 'Bram, who turns 18 in 40 days, with the family number only');
select is(pg_temp.child('77777777-7777-4777-8777-000000000003', 'Chitra', (current_date - interval '12 years')::date, true), 'created', 'Chitra, who is 12');
select is(pg_temp.child('77777777-7777-4777-8777-000000000004', 'Dev', (current_date - interval '18 years' + interval '100 days')::date, false), 'created', 'Dev, who turns 18 in 100 days');
select is((select count(*) from app.handover_cases), 0::bigint, 'no case exists for a child');

-- ---- A. the daily scan ---------------------------------------------------------------------------------------------
select is(pg_temp.call('service_role', null, $$ select api.svc_turning18_scan(current_date) ->> 'cases_opened' $$), '0', 'on today''s date no child is 18: nothing opens');
select is(pg_temp.call('anon', null, $$ select api.svc_turning18_scan(current_date) ->> 'cases_opened' $$), 'error:42501', 'a visitor cannot run the job');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', $$ select api.svc_turning18_scan(current_date) ->> 'cases_opened' $$, 'aal2'), 'error:42501', 'nor can signed-in staff: only the service key');
select is(pg_temp.call('service_role', null, $$ select api.svc_turning18_scan(null) ->> 'cases_opened' $$), 'error:22023', 'the job names the day');
select is(pg_temp.call('service_role', null, $$ select api.svc_turning18_scan(current_date + 10) ->> 'cases_opened' $$), '1', '10 days on, Asha is 18: one case opens');
select is((select (opened_on = current_date + 10)::text || ':' || (window_ends_on = current_date + 40)::text || ':' || status from app.handover_cases c join app.leads l on l.id = c.lead_id where l.first_name = 'Asha'), 'true:true:open', 'it opens on the birthday with a 30 day window');
select is((select string_agg(n.audience || ':' || n.kind, ',' order by n.audience) from app.handover_notices n), 'parent:first,student:first', 'the first notice goes to the parent account and to the number the child was given');
select is(pg_temp.call('service_role', null, $$ select api.svc_turning18_scan(current_date + 10) ->> 'cases_opened' $$), '0', 'the same day again opens nothing');
select is((select count(*) from app.handover_notices), 2::bigint, 'and queues nothing twice');
select is(pg_temp.call('service_role', null, $$ select api.svc_turning18_scan(current_date + 40) ->> 'cases_opened' $$), '1', '40 days on, Bram''s case opens');
select is((select string_agg(n.audience || ':' || n.kind, ',') from app.handover_notices n join app.handover_cases c on c.id = n.case_id join app.leads l on l.id = c.lead_id where l.first_name = 'Bram'), 'parent:first', 'with no number of his own only the parent account is told');
select is(pg_temp.call('service_role', null, $$ select api.svc_turning18_scan(current_date + 46) ->> 'reminders' $$), '0', 'no reminder inside the window or in the week after it');
select is(pg_temp.call('service_role', null, $$ select api.svc_turning18_scan(current_date + 47) ->> 'reminders' $$), '1', 'a week after Asha''s window closed she and her parent are reminded');
select is((select string_agg(n.audience || ':' || n.kind, ',' order by n.audience) from app.handover_notices n where n.kind = 'reminder'), 'parent:reminder,student:reminder', 'both of them');
select is(pg_temp.call('service_role', null, $$ select api.svc_turning18_scan(current_date + 47) ->> 'reminders' $$), '0', 'the same day again reminds nobody twice');
select is(pg_temp.call('service_role', null, $$ select api.svc_turning18_scan(current_date + 53) ->> 'reminders' $$), '0', 'six days later, nobody');
select is(pg_temp.call('service_role', null, $$ select api.svc_turning18_scan(current_date + 54) ->> 'reminders' $$), '1', 'seven days later, once more');
select is((select count(*) from app.handover_cases), 2::bigint, 'two cases so far: Chitra and Dev are not 18');
create temp table pend as select pg_temp.call('service_role', null, $$ select api.svc_turning18_pending(100)::text $$)::jsonb as v;
select is((select jsonb_array_length(v) from pend), 7, 'the outbox lists every notice not yet delivered');
select is((select string_agg(distinct k, ',' order by k) from pend, jsonb_array_elements(v) e, jsonb_object_keys(e) k), 'audience,case_id,cleared,due_on,id,kind,lead_id', 'a notice names the case, the audience and the kind: no name and no contact');
select is((select v::text like '%Asha%' or v::text like '%98xx%' from pend), false, 'neither a name nor a number is in what the delivery channel is handed');
-- No notice may go out until the written clearance is recorded (gate item 5): every notice says so, and the list itself stays as it is.
select is((select count(*) from pend, jsonb_array_elements(v) e where e ->> 'cleared' = 'false'), 7::bigint, 'with no reference recorded, which is how a college starts, no notice is cleared to be sent');
select throws_ok($$ update app.settings set handover_notices_ref = '   ' $$, '23514', null, 'a blank reference is refused');
select lives_ok($$ update app.settings set handover_notices_ref = 'CLEARANCE-1' $$, 'the reference of the written clearance is recorded by hand');
select is((select count(*) from jsonb_array_elements(pg_temp.call('service_role', null, $$ select api.svc_turning18_pending(100)::text $$)::jsonb) e where e ->> 'cleared' = 'true'), 7::bigint, 'and with it recorded every notice is cleared');
select is(pg_temp.call('service_role', null, format($$ select api.svc_turning18_sent(%L::uuid) ->> 'status' $$, (select v -> 0 ->> 'id' from pend))), 'sent', 'a delivered notice is marked');
select is(pg_temp.call('service_role', null, format($$ select api.svc_turning18_sent(%L::uuid) ->> 'status' $$, (select v -> 0 ->> 'id' from pend))), 'sent', 'marking it again is harmless');
select is((select count(*) from app.handover_notices where sent_at is not null), 1::bigint, 'one is marked');
select is(pg_temp.call('service_role', null, $$ select api.svc_turning18_sent(gen_random_uuid()) ->> 'status' $$), 'not_found', 'an unknown notice is not found');
select is((select count(*) from jsonb_array_elements(pg_temp.call('service_role', null, $$ select api.svc_turning18_pending(100)::text $$)::jsonb)), 6::bigint, 'and is out of the list');

-- ---- B. the pause --------------------------------------------------------------------------------------------------
create temp table ids as select l.first_name, l.id from app.leads l where l.source = 'parent_start';
grant select on ids to public;
select is((select app.outreach_allowed((select id from ids where first_name = 'Asha'), 'counselling_contact')), true, 'while the claim is open the counselling contact continues');
select is((select app.outreach_allowed((select id from ids where first_name = 'Asha'), 'contact_child_directly')), false, 'every other purpose is paused, including the child''s own number');
select is((select app.outreach_allowed((select id from ids where first_name = 'Chitra'), 'contact_child_directly')), true, 'a child with no open claim is not paused');
select is((select app.outreach_allowed((select id from ids where first_name = 'Chitra'), 'marketing_email')), false, 'and a minor has no marketing consent, so none may be sent');

-- ---- C. the student's own account ----------------------------------------------------------------------------------
create temp table asha as select l.id as lead_id, l.enquiry_ref, l.dob_declared as dob from app.leads l where l.first_name = 'Asha';
grant select on asha to public;
select is(pg_temp.call('authenticated', '55555555-5555-4555-8555-000000000001', $$ select (select p ->> 'role' from jsonb_array_elements(api.my_profiles() -> 'profiles') p where p ->> 'first_name' = 'Asha') $$), 'owner', 'before the handover the parent owns Asha in the switcher');
select is(pg_temp.call('anon', null, $$ select api.svc_turning18_claim_start('66666666-6666-4666-8666-000000000001', 'NA-00-000000', current_date, 's***@x.example') ->> 'status' $$), 'error:42501', 'a visitor cannot start a claim: only the server, after a code on the student''s own contact');
select is(pg_temp.call('service_role', null, format($$ select api.svc_turning18_claim_start('66666666-6666-4666-8666-000000000001', 'NA-00-000000', %L::date, 's***@x.example') ->> 'status' $$, (select dob from asha))), 'not_found', 'a reference that is not a profile in a claim is not found');
select is(pg_temp.call('service_role', null, format($$ select api.svc_turning18_claim_start('66666666-6666-4666-8666-000000000001', %L, %L::date, 's***@x.example') ->> 'status' $$, (select enquiry_ref from asha), (select dob + 1 from asha))), 'not_found', 'the right reference with the wrong date of birth is also not found');
select is((select count(*) from app.audit_log where action = 'access_denied' and detail ->> 'kind' = 'turning18_claim' and detail ->> 'user' = '66666666-6666-4666-8666-000000000001'), 2::bigint, 'each wrong try is audited, naming the account');
select is(pg_temp.call('service_role', null, format($$ select api.svc_turning18_claim_start('44444444-4444-4444-8444-000000000001', %L, %L::date, 's***@x.example') ->> 'status' $$, (select enquiry_ref from asha), (select dob from asha))), 'taken', 'a staff member cannot claim a profile');
select is(pg_temp.call('service_role', null, format($$ select api.svc_turning18_claim_start('66666666-6666-4666-8666-000000000004', %L, %L::date, 's***@x.example') ->> 'status' $$, (select enquiry_ref from asha), (select dob from asha))), 'has_profile', 'an account that already owns a profile cannot claim a second');
select is(pg_temp.call('service_role', null, format($$ select api.svc_turning18_claim_start('66666666-6666-4666-8666-000000000001', %L, %L::date, '  ') ->> 'status' $$, (select enquiry_ref from asha), (select dob from asha))), 'error:22023', 'the masked contact the code went to is recorded');
select is(pg_temp.call('service_role', null, format($$ select api.svc_turning18_claim_start('66666666-6666-4666-8666-000000000001', %L, %L::date, 's***@x.example') ->> 'status' $$, (select enquiry_ref from asha), (select dob from asha))), 'started', 'the right reference, the right date and a code on the student''s own contact start the claim');
select is((select (student_account_id = '66666666-6666-4666-8666-000000000001')::text || ':' || (student_contact_verified_at is not null) || ':' || student_contact_masked || ':' || status from app.handover_cases where lead_id = (select lead_id from asha)), 'true:true:s***@x.example:open', 'the case now names the student''s account and the contact it was proved on');
select is((select count(*) from app.account_profile_links where account_holder_id = '66666666-6666-4666-8666-000000000001'), 0::bigint, 'the code alone gave the student no link to the profile');
select is((select owner::text || ':' || can_view::text || ':' || consent_giver::text from app.account_profile_links where lead_id = (select lead_id from asha) and account_holder_id = '55555555-5555-4555-8555-000000000001'), 'true:true:true', 'the parent still owns it');
select is((select dob_verified is null from app.leads where first_name = 'Asha'), true, 'and no date of birth was verified');
select is((select count(*) from app.consent_supersessions), 0::bigint, 'and no consent was retired');
-- Until that seal is made the claim has nothing to hand over, so neither way out is open: not the staff check, not DigiLocker.
select is(pg_temp.call('service_role', null, $$ select api.svc_turning18_request_recovery('66666666-6666-4666-8666-000000000001') ->> 'status' $$), 'not_started', 'a claim whose own contact is not sealed yet cannot ask for the staff check');
select is(pg_temp.call('service_role', null, format($$ select api.svc_turning18_claim_digilocker('66666666-6666-4666-8666-000000000001', 'tok-1', 'Asha Rao', %L::date) ->> 'status' $$, (select dob from asha))), 'not_started', 'and a DigiLocker match is not taken either');
-- The contact the code went to is sealed for the handover: one contact, with its blind index, mask and ciphertext, in the shapes the profile accepts.
select is(pg_temp.call('anon', null, $$ select api.svc_turning18_claim_seal('66666666-6666-4666-8666-000000000001', null, null, null, 'b', 's***@x***.example', decode('5e5e', 'hex')) ->> 'status' $$), 'error:42501', 'a visitor cannot seal a contact');
select is(pg_temp.call('service_role', null, $$ select api.svc_turning18_claim_seal('66666666-6666-4666-8666-000000000001', 'bp', '98xxxxxx01', decode('0a', 'hex'), 'b', 's***@x***.example', decode('5e5e', 'hex')) ->> 'status' $$), 'error:22023', 'one contact only: a phone and an email together are refused');
select is(pg_temp.call('service_role', null, $$ select api.svc_turning18_claim_seal('66666666-6666-4666-8666-000000000001', null, null, null, 'b', 's***@x.example', decode('5e5e', 'hex')) ->> 'status' $$), 'error:22023', 'a mask in a shape the profile does not accept is refused');
select is(pg_temp.call('service_role', null, $$ select api.svc_turning18_claim_seal('66666666-6666-4666-8666-000000000005', null, null, null, 'b', 's***@x***.example', decode('5e5e', 'hex')) ->> 'status' $$), 'not_started', 'an account with no claim has nothing to seal for');
select is(pg_temp.call('service_role', null, $$ select api.svc_turning18_claim_seal('66666666-6666-4666-8666-000000000001', null, null, null, 'bidx-s1', 's***@x***.example', decode('5e5e', 'hex')) ->> 'status' $$), 'sealed', 'the student''s own email is sealed against the profile');
select is((select l.phone_masked || ':' || coalesce(l.email_masked, 'none') from app.leads l where l.first_name = 'Asha'), '98xxxxxx01:none', 'and until the handover the profile''s contact is still the parent''s');

-- ---- D. the DigiLocker match ----------------------------------------------------------------------------------------
select is(pg_temp.call('service_role', null, $$ select api.svc_turning18_claim_digilocker('66666666-6666-4666-8666-000000000005', 'tok-x', 'Asha Rao', current_date) ->> 'status' $$), 'not_started', 'an account that has not started a claim cannot finish one');
select is(pg_temp.call('service_role', null, format($$ select api.svc_turning18_claim_digilocker('66666666-6666-4666-8666-000000000001', 'tok-1', 'Meera Rao', %L::date) ->> 'status' $$, (select dob from asha))), 'no_match', 'a verified name that is not the profile''s is no match');
select is(pg_temp.call('service_role', null, format($$ select api.svc_turning18_claim_digilocker('66666666-6666-4666-8666-000000000001', 'tok-1', 'Asha Rao', %L::date) ->> 'status' $$, (select dob + 1 from asha))), 'no_match', 'nor is a verified date of birth that differs');
select is(pg_temp.call('service_role', null, $$ select api.svc_turning18_claim_digilocker('66666666-6666-4666-8666-000000000001', 'tok-1', '   ', current_date) ->> 'status' $$), 'error:22023', 'a verification without a name is a bug in the caller');
select is((select owner::text || ':' || can_view::text from app.account_profile_links where lead_id = (select lead_id from asha) and account_holder_id = '55555555-5555-4555-8555-000000000001'), 'true:true', 'a miss moved nothing');
select is((select count(*) from app.audit_log where action = 'access_denied' and detail ->> 'kind' = 'turning18_claim' and detail ->> 'user' = '66666666-6666-4666-8666-000000000001'), 4::bigint, 'and each miss is audited');
select is(pg_temp.call('authenticated', '66666666-6666-4666-8666-000000000001', format($$ select api.svc_turning18_claim_digilocker('66666666-6666-4666-8666-000000000001', 'tok-1', 'Asha Rao', %L::date) ->> 'status' $$, (select dob from asha))), 'error:42501', 'the student''s own session cannot finish the claim: only the server, holding a DigiLocker answer');
select is(pg_temp.call('service_role', null, format($$ select api.svc_turning18_claim_digilocker('66666666-6666-4666-8666-000000000001', 'tok-1', 'Dr Asha Kumari Rao', %L::date) ->> 'status' $$, (select dob from asha))), 'claimed', 'the profile''s names all appear in the verified name and the date matches: ownership moves');
select is((select owner::text || ':' || can_view::text || ':' || consent_giver::text || ':' || can_pay::text from app.account_profile_links where lead_id = (select lead_id from asha) and account_holder_id = '55555555-5555-4555-8555-000000000001'), 'false:false:false:true', 'the parent''s link is now the adult-linked view: it can pay, and nothing more');
select is((select relation || ':' || owner::text || ':' || can_view::text || ':' || consent_giver::text from app.account_profile_links where lead_id = (select lead_id from asha) and account_holder_id = '66666666-6666-4666-8666-000000000001'), 'self:true:true:true', 'the student owns it through a self link');
select is((select count(*) from app.account_profile_links where lead_id = (select lead_id from asha) and owner), 1::bigint, 'still exactly one owner');
select is((select (dob_verified = dob_declared)::text || ':' || marketing_blocked::text from app.leads where first_name = 'Asha'), 'true:false', 'the date of birth is now verified and the minor''s marketing block is lifted');
select is((select (digilocker_ref = 'tok-1')::text || ':' || (digilocker_verified_at is not null)::text || ':' || name from app.account_holders where id = '66666666-6666-4666-8666-000000000001'), 'true:true:Dr Asha Kumari Rao', 'the student''s account carries the DigiLocker verification');
select is((select status || ':' || claimed_via || ':' || (claimed_at is not null)::text from app.handover_cases where lead_id = (select lead_id from asha)), 'claimed:digilocker:true', 'the case is closed as claimed through DigiLocker');
select is((select l.phone_masked is null and l.phone_bidx is null and l.email_masked = 's***@x***.example' and l.email_bidx = 'bidx-s1' from app.leads l where l.first_name = 'Asha'), true, 'the profile''s contact is now the student''s own: the parent''s number left it');
select is((select (c.email_enc = decode('5e5e', 'hex') and c.phone_enc is null and c.alt_phone_enc is null)::text from app.lead_contact c where c.lead_id = (select lead_id from asha)), 'true', 'and so did the sealed copy of it, and the number the parent gave for the child');
select is((select (student_email_enc is null and student_phone_enc is null and student_email_masked is null)::text from app.handover_cases where lead_id = (select lead_id from asha)), 'true', 'the case keeps no second copy once the handover is done');
select is(pg_temp.call('authenticated', '66666666-6666-4666-8666-000000000001', $$ select (api.my_profiles() -> 'profiles' -> 0 ->> 'contact_masked') $$), 's***@x***.example', 'the student sees their own address on their profile, not the parent''s');
select is(pg_temp.call('authenticated', '66666666-6666-4666-8666-000000000001', $$ select (api.my_enquiry() ->> 'parent_linked') $$), 'true', 'the student''s page can say that the parent keeps a name, a reference and the right to pay');
select is(pg_temp.call('authenticated', '55555555-5555-4555-8555-000000000001', $$ select (select (p ->> 'handed_over_at') is not null from jsonb_array_elements(api.my_profiles() -> 'profiles') p where p ->> 'first_name' = 'Asha') $$), 'true', 'the parent''s adult-linked view says when the student took over');
select is(pg_temp.call('authenticated', '66666666-6666-4666-8666-000000000001', $$ select (select q ->> 'superseded_at' from jsonb_array_elements(api.my_enquiry() -> 'consents') q where q ->> 'state' = 'superseded' limit 1) is not null $$), 'true', 'and a retired consent says on which day it ended');
select is((select count(*) from app.handover_notices n join app.handover_cases c on c.id = n.case_id where c.lead_id = (select lead_id from asha) and n.kind = 'claimed' and n.audience = 'parent'), 1::bigint, 'the parent account is told');
select is(pg_temp.call('service_role', null, format($$ select api.svc_turning18_claim_digilocker('66666666-6666-4666-8666-000000000001', 'tok-1', 'Asha Rao', %L::date) ->> 'status' $$, (select dob from asha))), 'not_started', 'claiming it again does nothing');
select is(pg_temp.call('authenticated', '55555555-5555-4555-8555-000000000001', $$ select (select p ->> 'role' from jsonb_array_elements(api.my_profiles() -> 'profiles') p where p ->> 'first_name' = 'Asha') $$), 'adult_linked', 'the parent can no longer open Asha''s profile: the switcher holds only the adult-linked view');
select is(pg_temp.call('authenticated', '55555555-5555-4555-8555-000000000001', $$ select count(*)::text from app.lead_contact $$), 'error:42501', 'and a holder never reads a contact table at all: only the api shows what a role may see');

-- ---- E. what the handover leaves ------------------------------------------------------------------------------------
select is((select count(*) from app.consent_supersessions where lead_id = (select lead_id from asha)), 2::bigint, 'both of the parent''s consents are retired by a row of their own');
select is((select count(*) from app.consents where lead_id = (select lead_id from asha) and given_at is not null and withdrawn_at is null), 2::bigint, 'and the ledger still holds them, unedited');
select is(pg_temp.call('service_role', null, $$ update app.consent_supersessions set superseded_by = null $$), 'error:42501', 'the service key cannot edit a supersession');
select throws_ok($$ update app.consent_supersessions set superseded_by = null $$, '23001', 'consent_supersessions is append-only: update is not allowed', 'nobody can edit a supersession, not even the migration role');
select throws_ok($$ delete from app.consent_supersessions $$, '23001', 'consent_supersessions is append-only: delete is not allowed', 'or delete one');
select is(pg_temp.call('authenticated', '66666666-6666-4666-8666-000000000001', $$ select (api.my_enquiry() -> 'consents' -> 0 ->> 'state') $$), 'superseded', 'the student''s account page shows the parent''s consents as superseded');
select is(pg_temp.call('authenticated', '66666666-6666-4666-8666-000000000001', $$ select (api.my_profiles() -> 'profiles' -> 0 ->> 'role') || ':' || (api.my_profiles() ->> 'kind') $$), 'owner:self', 'the student owns the profile in the switcher');
select is(pg_temp.call('authenticated', '55555555-5555-4555-8555-000000000001', $$ select string_agg(p ->> 'first_name' || ':' || (p ->> 'role'), ',' order by p ->> 'first_name') from jsonb_array_elements(api.my_profiles() -> 'profiles') p $$), 'Asha:adult_linked,Bram:owner,Chitra:owner,Dev:owner', 'the parent''s switcher keeps Asha as an adult-linked view and shows the other three');
select is(pg_temp.call('authenticated', '55555555-5555-4555-8555-000000000001', $$ select (select p::text from jsonb_array_elements(api.my_profiles() -> 'profiles') p where p ->> 'first_name' = 'Asha') $$) ~ 'contact|consent|dob', false, 'and nothing but a name, a reference and the right to pay is in the adult-linked view');
select is((select app.outreach_allowed((select lead_id from asha), 'counselling_contact', current_date + 10)), false, 'with the parent''s consents retired, nothing may be sent to Asha');
-- Time passes: the fixture moves her date of birth back by 10 days, because give_consent reads the real date.
update app.leads set dob_declared = dob_declared - 10, dob_verified = dob_verified - 10 where first_name = 'Asha';
select is(pg_temp.call('authenticated', '55555555-5555-4555-8555-000000000001', format($$ select api.give_consent(%L::uuid, (select id from notices where language = 'en' order by version limit 1), array['counselling_contact']) ->> 'status' $$, (select lead_id from asha))), 'denied', 'the parent can no longer give consent for Asha');
select is(pg_temp.call('authenticated', '66666666-6666-4666-8666-000000000001', format($$ select api.give_consent(%L::uuid, (select id from notices where language = 'en' order by version limit 1), array['contact_child_directly']) $$, (select lead_id from asha))), 'error:22023', 'a purpose the notice does not list for adults is refused');
select is(pg_temp.call('authenticated', '66666666-6666-4666-8666-000000000001', format($$ select api.give_consent(%L::uuid, (select id from notices where language = 'en' order by version limit 1), array[]::text[]) ->> 'status' $$, (select lead_id from asha))), 'nothing_chosen', 'a consent needs a choice');
select is(pg_temp.call('authenticated', '66666666-6666-4666-8666-000000000001', format($$ select api.give_consent(%L::uuid, (select id from notices where language = 'en' order by version limit 1), array['counselling_contact', 'marketing_email']) ->> 'status' $$, (select lead_id from asha))), 'given', 'the student gives consent of their own');
select is((select string_agg(purpose || ':' || given_by_relation || ':' || channel, ',' order by purpose) from app.consents where lead_id = (select lead_id from asha) and given_by = '66666666-6666-4666-8666-000000000001'), 'counselling_contact:self:portal,marketing_email:self:portal', 'recorded as their own, on the portal');
select is(app.consent_labels((select id from notices where language = 'en' order by version limit 1), 'counselling_contact', 'parent') ->> 'en', 'PEN counselling_contact', 'a consent a parent gave through a parent link reads in the parent''s words');
select is(app.consent_labels((select id from notices where language = 'en' order by version limit 1), 'counselling_contact', 'self') ->> 'en', 'EN counselling_contact', 'and one a person gave for themselves reads as their own, never as ''my child''s''');
select is(pg_temp.call('authenticated', '66666666-6666-4666-8666-000000000001', $$ select (select q -> 'label' ->> 'en' from jsonb_array_elements(api.my_profiles() -> 'profiles' -> 0 -> 'consents') q where q ->> 'purpose' = 'counselling_contact') $$), 'EN counselling_contact', 'so the student''s account page shows their own consent in their own words');
select is((select app.outreach_allowed((select lead_id from asha), 'marketing_email')), true, 'and now what they chose may be used');
select is((select app.outreach_allowed((select lead_id from asha), 'marketing_sms')), false, 'but nothing they did not choose');
select is((select app.outreach_allowed((select lead_id from asha), 'contact_child_directly')), false, 'least of all the parent''s old consent to the child''s own number');

-- ---- F. one transaction, and the way on without a match ------------------------------------------------------------------
select is(pg_temp.call('service_role', null, $$ select api.svc_turning18_scan(current_date + 100) ->> 'cases_opened' $$), '1', 'Dev''s case opens on his birthday');
create temp table dev as select l.id as lead_id, l.enquiry_ref, l.dob_declared as dob, c.id as case_id from app.leads l join app.handover_cases c on c.lead_id = l.id where l.first_name = 'Dev';
grant select on dev to public;
-- S4 already owns another profile, so the last step of the handover (the student's own link) cannot be made.
update app.handover_cases set student_account_id = '66666666-6666-4666-8666-000000000004' where id = (select case_id from dev);
select is(pg_temp.call('app_owner', null, format($$ select app.turning18_transfer_impl(%L::uuid, 'digilocker')::text $$, (select case_id from dev))), 'error:22023', 'a handover with no sealed contact of the student''s own refuses to start');
update app.handover_cases set student_email_bidx = 'bidx-s4', student_email_masked = 's***@x***.example', student_email_enc = decode('5e5f', 'hex') where id = (select case_id from dev);
select is(pg_temp.call('app_owner', null, format($$ select app.turning18_transfer_impl(%L::uuid, 'digilocker')::text $$, (select case_id from dev))), 'error:23505', 'a handover whose last step fails raises');
select is((select owner::text || ':' || can_view::text || ':' || consent_giver::text from app.account_profile_links where lead_id = (select lead_id from dev) and account_holder_id = '55555555-5555-4555-8555-000000000001'), 'true:true:true', 'and the parent''s link was not taken: nothing moved without the rest');
select is((select status from app.handover_cases where id = (select case_id from dev)), 'open', 'the case is still open');
select is((select count(*) from app.consent_supersessions where lead_id = (select lead_id from dev)), 0::bigint, 'and no consent was retired');
update app.handover_cases set student_account_id = null, student_email_bidx = null, student_email_masked = null, student_email_enc = null where id = (select case_id from dev);

select is(pg_temp.call('service_role', null, format($$ select api.svc_turning18_claim_start('66666666-6666-4666-8666-000000000002', %L, %L::date, 's2***@x.example') ->> 'status' $$, (select enquiry_ref from dev), (select dob from dev))), 'started', 'S2 proves a contact of their own for Dev''s profile');
select is(pg_temp.call('service_role', null, $$ select api.svc_turning18_claim_seal('66666666-6666-4666-8666-000000000002', null, null, null, 'bidx-s2', 's***@x***.example', decode('5e5e', 'hex')) ->> 'status' $$), 'sealed', 'S2''s own contact is sealed on the case; asking staff to check needs it');
select is((select count(*) from app.account_profile_links where account_holder_id = '66666666-6666-4666-8666-000000000002'), 0::bigint, 'a code alone does not move ownership');
select is(pg_temp.call('service_role', null, $$ select api.svc_turning18_request_recovery('66666666-6666-4666-8666-000000000005') ->> 'status' $$), 'not_started', 'an account with no claim cannot ask for help');
select is(pg_temp.call('service_role', null, $$ select api.svc_turning18_request_recovery('66666666-6666-4666-8666-000000000002') ->> 'status' $$), 'requested', 'without a DigiLocker match the claim goes to staff recovery');
select is((select status || ':' || (recovery_requested_at is not null)::text from app.handover_cases where id = (select case_id from dev)), 'recovery:true', 'the case is in recovery');
select is((select string_agg(audience || ':' || kind, ',') from app.handover_notices where case_id = (select case_id from dev) and kind = 'recovery_started'), 'parent:recovery_started', 'the parent account is told that a check was asked for');
select is(pg_temp.call('service_role', null, $$ select api.svc_turning18_request_recovery('66666666-6666-4666-8666-000000000002') ->> 'status' $$), 'requested', 'asking twice is the same request');
select is((select count(*) from app.handover_notices where case_id = (select case_id from dev) and kind = 'recovery_started'), 1::bigint, 'and tells the parent once');
select is(pg_temp.call('service_role', null, format($$ select api.svc_turning18_claim_start('66666666-6666-4666-8666-000000000003', %L, %L::date, 's3***@x.example') ->> 'status' $$, (select enquiry_ref from dev), (select dob from dev))), 'taken', 'while staff are checking one claimant, another account cannot attach');
select is((select owner::text || ':' || can_view::text from app.account_profile_links where lead_id = (select lead_id from dev) and account_holder_id = '55555555-5555-4555-8555-000000000001'), 'true:true', 'and ownership has not moved: only a DigiLocker match or two members of staff can move it');

-- Five wrong tries in an hour lock one account out, even for the right answer.
do $$ begin for i in 1..5 loop perform pg_temp.call('service_role', null, $x$ select api.svc_turning18_claim_start('66666666-6666-4666-8666-000000000003', 'NA-00-000000', current_date, 's3***@x.example') ->> 'status' $x$); end loop; end $$;
select is(pg_temp.call('service_role', null, format($$ select api.svc_turning18_claim_start('66666666-6666-4666-8666-000000000003', %L, %L::date, 's3***@x.example') ->> 'status' $$, (select enquiry_ref from asha), (select dob from asha))), 'rate_limited', 'five wrong tries in an hour end the guessing, whatever the sixth is');

-- A newer notice makes the old one stale for a new consent.
select is(pg_temp.call('service_role', null, $$ select api.svc_publish_consent_notice('{"title":"EN2","intro":"i","withdrawal":"w","fields":[{"key":"name","label":"Name"}],"purposes":[{"purpose":"counselling_contact","label":"l","detail":"d","required":true}]}'::jsonb, '{"title":"HI2","intro":"i","withdrawal":"w","fields":[{"key":"name","label":"Name"}],"purposes":[{"purpose":"counselling_contact","label":"l","detail":"d","required":true}]}'::jsonb) ->> 'version' $$), '2', 'a second notice is published');
select is(pg_temp.call('authenticated', '66666666-6666-4666-8666-000000000001', format($$ select api.give_consent(%L::uuid, (select id from notices where language = 'en' and version = 1), array['counselling_contact']) ->> 'status' $$, (select lead_id from asha))), 'notice_changed', 'a consent given under the old notice is refused: the person sees the new one first');

select * from finish();
rollback;
