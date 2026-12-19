-- R1-M7: the staff-assisted recovery for a student with no DigiLocker match (roadmap R1-M7 acceptance "staff-recovery").
--   A. the queue: who sees it.
--   B. recording the check: the method and the type of document from fixed lists, never a number.
--   C. approving it: a different person, the right role, and then ownership moves in one transaction.
--   D. declining it.
--   E. every step is in the audit log, with no document and no name in it.
begin;
select plan(67);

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
  select jsonb_build_object('title', p_label, 'intro', 'Why we ask', 'withdrawal', 'Withdraw any time on your account page',
    'fields', jsonb_build_array(jsonb_build_object('key', 'name', 'label', 'Name')),
    'purposes', (select jsonb_agg(jsonb_build_object('purpose', p, 'label', p_label || ' ' || p, 'detail', 'Detail of ' || p, 'required', p = 'counselling_contact')) from unnest(p_purposes) p))
$fn$;
grant execute on function pg_temp.call(text, uuid, text, text), pg_temp.body(text, text[]) to public;

insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id, parent_path_signoff_ref) values (true, '11111111-1111-4111-8111-000000000001', 'LAW-1');
insert into auth.users (id, email) values
  ('44444444-4444-4444-8444-000000000001', 'cns1@college.example'), ('44444444-4444-4444-8444-000000000002', 'cns2@college.example'), ('44444444-4444-4444-8444-000000000003', 'tl1@college.example'),
  ('44444444-4444-4444-8444-000000000004', 'dir@college.example'), ('44444444-4444-4444-8444-000000000005', 'adm@college.example'),
  ('55555555-5555-4555-8555-000000000001', 'parent@x.example'),
  ('66666666-6666-4666-8666-000000000001', 's1@x.example'), ('66666666-6666-4666-8666-000000000002', 's2@x.example'), ('66666666-6666-4666-8666-000000000003', 's3@x.example'), ('66666666-6666-4666-8666-000000000004', 's4@x.example');
insert into app.staff_users (id, tenant_id, name, work_email) values
  ('44444444-4444-4444-8444-000000000001', '11111111-1111-4111-8111-000000000001', 'Counsellor One', 'cns1@college.example'),
  ('44444444-4444-4444-8444-000000000002', '11111111-1111-4111-8111-000000000001', 'Counsellor Two', 'cns2@college.example'),
  ('44444444-4444-4444-8444-000000000003', '11111111-1111-4111-8111-000000000001', 'Team Lead', 'tl1@college.example'),
  ('44444444-4444-4444-8444-000000000004', '11111111-1111-4111-8111-000000000001', 'Director', 'dir@college.example'),
  ('44444444-4444-4444-8444-000000000005', '11111111-1111-4111-8111-000000000001', 'Admin', 'adm@college.example');
insert into app.memberships (tenant_id, staff_user_id, role_id) values
  ('11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000001', (select id from app.roles where code = 'CNS')),
  ('11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000002', (select id from app.roles where code = 'CNS')),
  ('11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000003', (select id from app.roles where code = 'TL')),
  ('11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000004', (select id from app.roles where code = 'DIR')),
  ('11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000005', (select id from app.roles where code = 'ADM'));
insert into app.programmes (id, tenant_id, name, name_hi, slug, level, summary, listed) values
  ('33333333-3333-4333-8333-000000000001', '11111111-1111-4111-8111-000000000001', 'BSc One', 'BSc One Hi', 'prog-one', 'UG', '{"en":"About","hi":"About hi"}', true);

select is(pg_temp.call('service_role', null, format($$ select api.svc_publish_consent_notice(%L::jsonb, %L::jsonb) ->> 'version' $$,
  pg_temp.body('EN', array['counselling_contact']) || jsonb_build_object('parent', pg_temp.body('PEN', array['counselling_contact'])),
  pg_temp.body('HI', array['counselling_contact']) || jsonb_build_object('parent', pg_temp.body('PHI', array['counselling_contact'])))), '1', 'the notice is published');
create temp table notices as select id, language, version from app.consent_notices;
grant select on notices to public;
select pg_temp.call('service_role', null, $$ select api.svc_parent_begin('55555555-5555-4555-8555-000000000001') ->> 'status' $$);
select pg_temp.call('service_role', null, $$ select api.svc_parent_verify('55555555-5555-4555-8555-000000000001', 'interim_declaration', null, 'Meera Rao', (current_date - interval '40 years')::date) ->> 'status' $$);
-- Four children, all 18 in 10 days.
do $$
declare n int := 0; f text;
begin
  foreach f in array array['Asha', 'Bram', 'Cleo', 'Dev'] loop
    n := n + 1;
    perform pg_temp.call('service_role', null, format(
      $x$ select api.svc_parent_create_child('55555555-5555-4555-8555-000000000001'::uuid, %L::uuid, null, %L, 'Rao', 'Telangana', array['33333333-3333-4333-8333-000000000001']::uuid[], %L::date, 'parent',
           (select id from notices where language = 'en' order by version limit 1), array['counselling_contact'], %L, '98xxxxxx01', decode('0a0b', 'hex'), null, null, null, null) ->> 'status' $x$,
      ('77777777-7777-4777-8777-00000000000' || n)::uuid, f, (current_date - interval '18 years' + interval '10 days')::date, 'bidx-' || f));
  end loop;
end $$;
select is((select count(*) from app.leads where source = 'parent_start'), 4::bigint, 'four children of a verified parent');
select is(pg_temp.call('service_role', null, $$ select api.svc_turning18_scan(current_date + 10) ->> 'cases_opened' $$), '4', 'all four turn 18: four cases');
create temp table kids as
  select l.first_name, l.id as lead_id, l.enquiry_ref, l.dob_declared as dob, c.id as case_id, ('6666666666666666'::text) as x
  from app.leads l join app.handover_cases c on c.lead_id = l.id;
grant select on kids to public;
-- Each child's own account proves a contact and starts the claim; three ask for the staff check.
do $$
declare r record; n int := 0;
begin
  for r in select * from kids order by first_name loop
    n := n + 1;
    perform pg_temp.call('service_role', null, format($x$ select api.svc_turning18_claim_start(%L::uuid, %L, %L::date, 's***@x.example') ->> 'status' $x$, ('66666666-6666-4666-8666-00000000000' || n)::uuid, r.enquiry_ref, r.dob));
    -- The contact the code went to is sealed too: the handover makes it the profile's own.
    perform pg_temp.call('service_role', null, format($x$ select api.svc_turning18_claim_seal(%L::uuid, null, null, null, %L, 's***@x***.example', decode('5e5e', 'hex')) ->> 'status' $x$, ('66666666-6666-4666-8666-00000000000' || n)::uuid, 'bidx-r' || n));
    if n <= 3 then
      perform pg_temp.call('service_role', null, format($x$ select api.svc_turning18_request_recovery(%L::uuid) ->> 'status' $x$, ('66666666-6666-4666-8666-00000000000' || n)::uuid));
    end if;
  end loop;
end $$;
select is((select string_agg(first_name || ':' || status, ',' order by first_name) from kids k join app.handover_cases c on c.id = k.case_id), 'Asha:recovery,Bram:recovery,Cleo:recovery,Dev:open', 'three claims wait for a person, one is still only a code');

-- ---- A. the queue --------------------------------------------------------------------------------------------------
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', $$ select jsonb_array_length(api.list_identity_checks())::text $$, 'aal2'), '3', 'a counsellor at aal2 sees the three claims waiting');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', $$ select (select string_agg(distinct k, ',' order by k) from jsonb_array_elements(api.list_identity_checks()) e, jsonb_object_keys(e) k) $$, 'aal2'),
  'can_approve,can_record,case_id,claimant_contact,dob,enquiry_ref,first_name,last_name,recorded,requested_at', 'each row has what the counsellor compares with the document, and what they may do');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', $$ select (select string_agg(distinct (e ->> 'can_record') || ':' || (e ->> 'can_approve'), ',') from jsonb_array_elements(api.list_identity_checks()) e) $$, 'aal2'), 'true:false', 'a counsellor may record and nothing is theirs to approve yet');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000005', $$ select jsonb_array_length(api.list_identity_checks())::text $$, 'aal2'), '0', 'an administrator has no business with identity: an empty queue');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', $$ select jsonb_array_length(api.list_identity_checks())::text $$, 'aal1'), 'error:42501', 'a counsellor without a second factor sees nothing');
select is(pg_temp.call('authenticated', '55555555-5555-4555-8555-000000000001', $$ select jsonb_array_length(api.list_identity_checks())::text $$), 'error:42501', 'a parent account is not staff');
select is(pg_temp.call('anon', null, $$ select jsonb_array_length(api.list_identity_checks())::text $$), 'error:42501', 'a visitor neither');

-- ---- B. recording the check ----------------------------------------------------------------------------------------
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000005', format($$ select api.record_identity_check(%L::uuid, 'in_person', 'passport') ->> 'status' $$, (select case_id from kids where first_name = 'Asha')), 'aal2'), 'denied', 'an administrator cannot record an identity check');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', format($$ select api.record_identity_check(%L::uuid, 'in_person', 'passport') ->> 'status' $$, (select case_id from kids where first_name = 'Asha')), 'aal1'), 'denied', 'nor a counsellor without a second factor');
select is(pg_temp.call('anon', null, format($$ select api.record_identity_check(%L::uuid, 'in_person', 'passport') ->> 'status' $$, (select case_id from kids where first_name = 'Asha'))), 'error:42501', 'nor a visitor');
select is((select count(*) from app.audit_log where action = 'access_denied' and detail ->> 'kind' = 'turning18_record'), 2::bigint, 'the two refusals are audited');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', format($$ select api.record_identity_check(%L::uuid, 'phone_call', 'passport') ->> 'status' $$, (select case_id from kids where first_name = 'Asha')), 'aal2'), 'error:22023', 'the method is in person or on video');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', format($$ select api.record_identity_check(%L::uuid, 'in_person', '123456789012') ->> 'status' $$, (select case_id from kids where first_name = 'Asha')), 'aal2'), 'error:22023', 'a document number is refused: only a type from the list');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', format($$ select api.record_identity_check(%L::uuid, 'in_person', 'aadhaar_number') ->> 'status' $$, (select case_id from kids where first_name = 'Asha')), 'aal2'), 'error:22023', 'and an Aadhaar number is not a type of document');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', format($$ select api.record_identity_check(%L::uuid, 'in_person', 'passport') ->> 'status' $$, (select case_id from kids where first_name = 'Dev')), 'aal2'), 'not_in_recovery', 'a claim nobody asked staff to check cannot be recorded');
select is((select count(*) from app.handover_cases where recovery_recorded_by is not null), 0::bigint, 'none of that recorded anything');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', format($$ select api.record_identity_check(%L::uuid, 'video_call', 'aadhaar_card') ->> 'status' $$, (select case_id from kids where first_name = 'Asha')), 'aal2'), 'recorded', 'a counsellor records that they looked at an Aadhaar card on a video call');
select is((select recovery_method || ':' || recovery_document_type || ':' || (recovery_recorded_by = '44444444-4444-4444-8444-000000000001')::text || ':' || (recovery_recorded_at is not null)::text from app.handover_cases where id = (select case_id from kids where first_name = 'Asha')), 'video_call:aadhaar_card:true:true', 'the method, the type and who and when are all it holds');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000002', format($$ select api.record_identity_check(%L::uuid, 'in_person', 'passport') ->> 'status' $$, (select case_id from kids where first_name = 'Asha')), 'aal2'), 'already_recorded', 'a second counsellor does not overwrite it');
select is((select recovery_document_type from app.handover_cases where id = (select case_id from kids where first_name = 'Asha')), 'aadhaar_card', 'it stands');
select is((select count(*) from information_schema.columns where table_schema = 'app' and table_name = 'handover_cases' and column_name ~ 'number|aadhaar|card_no|document_no|id_no|doc_no'), 0::bigint, 'there is no column that could hold a document number');
select throws_ok($$ update app.handover_cases set recovery_document_type = '123456789012' $$, '23514', null, 'and the type column refuses anything outside the list, even from the migration role');
select is((select count(*) from app.audit_log where detail::text ~ '[0-9]{12}'), 0::bigint, 'no audit row holds a twelve digit number');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', $$ select (select string_agg((e ->> 'first_name') || ':' || (e -> 'recorded' ->> 'by_me'), ',') from jsonb_array_elements(api.list_identity_checks()) e where e ->> 'first_name' = 'Asha') $$, 'aal2'), 'Asha:true', 'the queue shows the recorder that the check is theirs');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', $$ select (select (e ->> 'can_record') || ':' || (e ->> 'can_approve') from jsonb_array_elements(api.list_identity_checks()) e where e ->> 'first_name' = 'Asha') $$, 'aal2'), 'false:false', 'and neither record nor approve is left to them for it');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000003', $$ select (select (e ->> 'can_record') || ':' || (e ->> 'can_approve') from jsonb_array_elements(api.list_identity_checks()) e where e ->> 'first_name' = 'Asha') $$, 'aal2'), 'false:true', 'a team lead may approve it');

-- ---- C. approving it -----------------------------------------------------------------------------------------------
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', format($$ select api.approve_identity_check(%L::uuid) ->> 'status' $$, (select case_id from kids where first_name = 'Asha')), 'aal2'), 'denied', 'the counsellor who recorded it cannot finish it: a counsellor has no approval');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000002', format($$ select api.approve_identity_check(%L::uuid) ->> 'status' $$, (select case_id from kids where first_name = 'Asha')), 'aal2'), 'denied', 'nor can any other counsellor');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000005', format($$ select api.approve_identity_check(%L::uuid) ->> 'status' $$, (select case_id from kids where first_name = 'Asha')), 'aal2'), 'denied', 'nor an administrator');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000003', format($$ select api.approve_identity_check(%L::uuid) ->> 'status' $$, (select case_id from kids where first_name = 'Asha')), 'aal1'), 'denied', 'nor a team lead without a second factor');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000003', format($$ select api.approve_identity_check(%L::uuid) ->> 'status' $$, (select case_id from kids where first_name = 'Bram')), 'aal2'), 'nothing_to_approve', 'a claim nobody recorded has nothing to approve');
select is((select status from app.handover_cases where id = (select case_id from kids where first_name = 'Asha')), 'recovery', 'after all those, Asha''s claim is still waiting: a counselling record alone cannot finish it');
select is((select owner::text from app.account_profile_links where lead_id = (select lead_id from kids where first_name = 'Asha') and account_holder_id = '55555555-5555-4555-8555-000000000001'), 'true', 'and the parent still owns the profile');
select is((select count(*) from app.audit_log where action = 'access_denied' and detail ->> 'kind' = 'turning18_approve'), 4::bigint, 'the refusals are audited');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000003', format($$ select api.approve_identity_check(%L::uuid) ->> 'status' $$, (select case_id from kids where first_name = 'Asha')), 'aal2'), 'approved', 'a team lead approves a check somebody else recorded');
select is((select status || ':' || claimed_via || ':' || (recovery_approved_by = '44444444-4444-4444-8444-000000000003')::text from app.handover_cases where id = (select case_id from kids where first_name = 'Asha')), 'claimed:staff_recovery:true', 'the claim is closed as a staff recovery, naming the approver');
select is((select owner::text || ':' || can_view::text || ':' || consent_giver::text || ':' || can_pay::text from app.account_profile_links where lead_id = (select lead_id from kids where first_name = 'Asha') and account_holder_id = '55555555-5555-4555-8555-000000000001'), 'false:false:false:true', 'the parent keeps the adult-linked view');
select is((select owner::text || ':' || relation from app.account_profile_links where lead_id = (select lead_id from kids where first_name = 'Asha') and account_holder_id = '66666666-6666-4666-8666-000000000001'), 'true:self', 'and the student owns the profile');
select is((select count(*) from app.consent_supersessions where lead_id = (select lead_id from kids where first_name = 'Asha')), 1::bigint, 'the parent''s consent is retired');
select is((select string_agg(kind, ',' order by kind) from app.handover_notices where case_id = (select case_id from kids where first_name = 'Asha') and audience = 'parent'), 'claimed,first,recovery_approved,recovery_started', 'and the parent account was told at the start and at the end');
select is((select dob_verified is null from app.leads where first_name = 'Asha'), true, 'a staff check does not mark the date of birth verified: only a verified document does');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000003', format($$ select api.approve_identity_check(%L::uuid) ->> 'status' $$, (select case_id from kids where first_name = 'Asha')), 'aal2'), 'nothing_to_approve', 'approving again does nothing');
-- A team lead cannot approve their own record.
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000003', format($$ select api.record_identity_check(%L::uuid, 'in_person', 'school_id') ->> 'status' $$, (select case_id from kids where first_name = 'Bram')), 'aal2'), 'recorded', 'a team lead records a check themselves');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000003', format($$ select api.approve_identity_check(%L::uuid) ->> 'status' $$, (select case_id from kids where first_name = 'Bram')), 'aal2'), 'same_person', 'but cannot approve it');
select is((select count(*) from app.audit_log where action = 'access_denied' and detail ->> 'code' = 'same_person'), 1::bigint, 'that is audited as such');
select is((select status from app.handover_cases where id = (select case_id from kids where first_name = 'Bram')), 'recovery', 'and the claim waits for a second person');
select throws_ok(format($$ update app.handover_cases set recovery_approved_by = recovery_recorded_by, recovery_approved_at = now() where id = %L $$, (select case_id from kids where first_name = 'Bram')), '23514', null, 'even a direct write cannot make the recorder the approver: the table refuses it');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000004', format($$ select api.approve_identity_check(%L::uuid) ->> 'status' $$, (select case_id from kids where first_name = 'Bram')), 'aal2'), 'approved', 'the director approves it');

-- ---- D. declining it ---------------------------------------------------------------------------------------------
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', format($$ select api.record_identity_check(%L::uuid, 'in_person', 'voter_id') ->> 'status' $$, (select case_id from kids where first_name = 'Cleo')), 'aal2'), 'recorded', 'a counsellor records Cleo''s check');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', format($$ select api.reject_identity_check(%L::uuid) ->> 'status' $$, (select case_id from kids where first_name = 'Cleo')), 'aal2'), 'denied', 'a counsellor cannot decline it');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000003', format($$ select api.reject_identity_check(%L::uuid) ->> 'status' $$, (select case_id from kids where first_name = 'Cleo')), 'aal2'), 'rejected', 'a team lead declines it');
select is((select status || ':' || (recovery_method is null)::text || ':' || (recovery_recorded_by is null)::text from app.handover_cases where id = (select case_id from kids where first_name = 'Cleo')), 'open:true:true', 'the claim returns to open and the record is cleared');
select is((select owner::text from app.account_profile_links where lead_id = (select lead_id from kids where first_name = 'Cleo') and account_holder_id = '55555555-5555-4555-8555-000000000001'), 'true', 'nothing moved');
select is((select count(*) from app.handover_notices where case_id = (select case_id from kids where first_name = 'Cleo') and kind = 'recovery_rejected'), 1::bigint, 'the parent account is told');
select is(pg_temp.call('service_role', null, format($$ select api.svc_turning18_request_recovery('66666666-6666-4666-8666-000000000003') ->> 'status' $$)), 'requested', 'the student can ask again');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000003', format($$ select api.reject_identity_check(%L::uuid) ->> 'status' $$, (select case_id from kids where first_name = 'Dev')), 'aal2'), 'nothing_to_reject', 'a claim that was never in recovery has nothing to decline');

-- ---- E. the audit log --------------------------------------------------------------------------------------------
select is((select count(*) from app.audit_log where table_name = 'handover_cases' and action = 'update' and actor_id = '44444444-4444-4444-8444-000000000001' and 'recovery_recorded_by' = any (fields)), 2::bigint, 'each record is an audit row naming the counsellor and the columns it changed (Asha and Cleo)');
select is((select count(*) from app.audit_log where table_name = 'handover_cases' and action = 'update' and actor_id = '44444444-4444-4444-8444-000000000003' and 'recovery_approved_by' = any (fields)), 1::bigint, 'the approval is one naming the team lead');
select is((select count(*) from app.audit_log where table_name = 'handover_cases' and action = 'update' and actor_id = '44444444-4444-4444-8444-000000000004' and 'recovery_approved_by' = any (fields)), 1::bigint, 'and the director''s');
select is((select count(*) from app.audit_log where table_name = 'account_profile_links' and action = 'update' and actor_id in ('44444444-4444-4444-8444-000000000003', '44444444-4444-4444-8444-000000000004')), 2::bigint, 'the change of the parent''s link is audited under whoever approved');
select is((select count(*) from app.audit_log where table_name = 'account_profile_links' and action = 'insert' and actor_id in ('44444444-4444-4444-8444-000000000003', '44444444-4444-4444-8444-000000000004')), 2::bigint, 'and so is the student''s new link');
select is((select count(*) from app.audit_log a where a::text ~* '(aadhaar|passport|school_id|voter_id|video_call|in_person)' and a.action <> 'access_denied'), 0::bigint, 'no audit row holds a document type or a method: only column names');
select is((select count(*) from app.audit_log a where a::text ~* '(asha|bram|cleo|meera)'), 0::bigint, 'and no name');

select * from finish();
rollback;
