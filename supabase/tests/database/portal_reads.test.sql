-- R2-M3 T2: what an applicant reads of their own. The status that is told, the dates of the steps, and the messages of their profile
-- (and no note, call, unsent message, sibling's line or staff name).
begin;
select plan(16);

create function pg_temp.val(p_sub uuid, p_stmt text) returns text language plpgsql as $fn$
declare v text;
begin
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', p_sub, 'aal', 'aal1')::text, true);
  begin
    set local role authenticated;
    execute p_stmt into v;
    reset role;
  exception when others then
    reset role;
    v := 'error:' || sqlstate;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v;
end $fn$;

insert into auth.users (id, email) values ('55555555-5555-4555-8555-000000000001', 'a@x.example'), ('55555555-5555-4555-8555-000000000002', 'b@x.example'),
  ('44444444-4444-4444-8444-000000000005', 'cns@x.example');
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
insert into app.staff_users (id, tenant_id, name) values ('44444444-4444-4444-8444-000000000005', '11111111-1111-4111-8111-000000000001', 'Zed Counsellor');
insert into app.programmes (id, tenant_id, name, level) values ('33333333-3333-4333-8333-000000000001', '11111111-1111-4111-8111-000000000001', 'BSc Computing', 'UG');
insert into app.account_holders (id, tenant_id, kind) values ('55555555-5555-4555-8555-000000000001', '11111111-1111-4111-8111-000000000001', 'self'), ('55555555-5555-4555-8555-000000000002', '11111111-1111-4111-8111-000000000001', 'self');
-- L1 is the applicant; L3 is a duplicate merged into L1; L2 is another person's.
insert into app.leads (id, tenant_id, enquiry_ref, first_name, dob_declared, created_at, verified_at, duplicate_of) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'NA-27-PO0001', 'Ana', '2000-01-01', now() - interval '30 days', now() - interval '29 days', null),
  ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000001', 'NA-27-PO0002', 'Ben', '2000-01-01', now() - interval '30 days', null, null),
  ('77777777-7777-4777-8777-000000000003', '11111111-1111-4111-8111-000000000001', 'NA-27-PO0003', 'Ana', '2000-01-01', now() - interval '30 days', null, '77777777-7777-4777-8777-000000000001');
insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view, consent_giver) values
  ('11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000001', '77777777-7777-4777-8777-000000000001', 'self', true, true, true),
  ('11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000002', '77777777-7777-4777-8777-000000000002', 'self', true, true, true);
insert into app.fee_schedules (id, tenant_id, name) values ('f5f5f5f5-0000-4000-8000-000000000001', '11111111-1111-4111-8111-000000000001', 's');
insert into app.fee_items (tenant_id, fee_schedule_id, kind, amount_paise) values ('11111111-1111-4111-8111-000000000001', 'f5f5f5f5-0000-4000-8000-000000000001', 'application_fee', 50000);
insert into app.intakes (id, tenant_id, academic_year, opens_on, fee_schedule_id) values
  ('eeeeeeee-eeee-4eee-8eee-000000000001', '11111111-1111-4111-8111-000000000001', '2027-28', current_date - 1, 'f5f5f5f5-0000-4000-8000-000000000001'),
  ('eeeeeeee-eeee-4eee-8eee-000000000002', '11111111-1111-4111-8111-000000000001', '2028-29', current_date - 1, null);
insert into app.applications (id, tenant_id, lead_id, intake_id, programme_ids, status, application_number, submitted_at, updated_at) values
  ('abababab-abab-4bab-8bab-000000000001', '11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'eeeeeeee-eeee-4eee-8eee-000000000001',
   array['33333333-3333-4333-8333-000000000001']::uuid[], 'rejected', 'NA-A27-000001', now() - interval '10 days', now() - interval '1 hour'),
  ('abababab-abab-4bab-8bab-000000000002', '11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'eeeeeeee-eeee-4eee-8eee-000000000002',
   array['33333333-3333-4333-8333-000000000001']::uuid[], 'draft', null, null, now() - interval '2 hours');
insert into app.application_status_history (tenant_id, application_id, from_status, to_status, created_at) values
  ('11111111-1111-4111-8111-000000000001', 'abababab-abab-4bab-8bab-000000000001', 'under_scrutiny', 'docs_verified', now() - interval '5 days');
insert into app.payments (tenant_id, application_id, payer, purpose, amount_paise, status, captured_at) values
  ('11111111-1111-4111-8111-000000000001', 'abababab-abab-4bab-8bab-000000000001', 'applicant', 'application_fee', 50000, 'captured', now() - interval '9 days');

-- ---- the status told ----------------------------------------------------------------------------------------------------------
select is((select string_agg(app.applicant_status(s), ',' order by n) from unnest(array['draft', 'submitted', 'fee_paid', 'under_scrutiny', 'docs_verified', 'under_review',
  'shortlisted', 'offer_issued', 'accepted', 'fee_received', 'checks_complete', 'admission_confirmed', 'erp_handover_acknowledged', 'withdrawn', 'rejected', 'waitlisted']) with ordinality u(s, n)),
  'draft,submitted,fee_paid,under_scrutiny,docs_verified,under_review,under_review,offer_issued,accepted,fee_received,checks_complete,admission_confirmed,erp_handover_acknowledged,withdrawn,under_review,under_review',
  'a decision is not told before the college publishes it');

create temp table mine as select pg_temp.val('55555555-5555-4555-8555-000000000001', 'select api.my_applications()::text')::jsonb as j;
select is((select string_agg((a ->> 'status') || ':' || (a ->> 'fee_charged'), ',' order by a ->> 'status') from mine, jsonb_array_elements(j) a), 'draft:false,under_review:true', 'the status told, and whether a fee is charged');
select is((select string_agg(k, ',' order by k) from mine, jsonb_array_elements(j) a, jsonb_object_keys(a -> 'dates') k where a ->> 'status' = 'draft'),
  'accepted_at,checks_at,confirmed_at,documents_at,enquired_at,fee_paid_at,fee_received_at,offer_at,offer_expires_at,submitted_at,verified_at,withdrawn_at', 'every step has a date, or none yet');
select is((select concat_ws(',', (a -> 'dates' ->> 'enquired_at' is not null)::text, (a -> 'dates' ->> 'verified_at' is not null)::text, (a -> 'dates' ->> 'submitted_at' is not null)::text,
  (a -> 'dates' ->> 'fee_paid_at' is not null)::text, (a -> 'dates' ->> 'documents_at' is not null)::text, (a -> 'dates' ->> 'offer_at')::text is null) from mine, jsonb_array_elements(j) a where a ->> 'status' = 'under_review'),
  'true,true,true,true,true,t', 'the dates from the profile, the application, the payments and the history');
select is(pg_temp.val('55555555-5555-4555-8555-000000000001', $$select api.get_my_application('abababab-abab-4bab-8bab-000000000001') -> 'application' ->> 'status'$$), 'under_review', 'the application page is told the same');
select is(pg_temp.val('55555555-5555-4555-8555-000000000001', $$select (api.get_my_application('abababab-abab-4bab-8bab-000000000001'))::text like '%rejected%'$$), 'false', 'and the decision is nowhere in it');

-- ---- messages -------------------------------------------------------------------------------------------------------------------
insert into app.conversations (id, tenant_id, channel, phone_bidx, phone_masked, phone_enc, account_holder_id, first_inbound_at, last_inbound_at) values
  ('c0c0c0c0-0000-4000-8000-000000000001', '11111111-1111-4111-8111-000000000001', 'whatsapp', 'p1', '98xxxxxx01', decode('0a', 'hex'), '55555555-5555-4555-8555-000000000001', now(), now()),
  ('c0c0c0c0-0000-4000-8000-000000000002', '11111111-1111-4111-8111-000000000001', 'whatsapp', 'p2', '97xxxxxx02', decode('0a', 'hex'), '55555555-5555-4555-8555-000000000002', now(), now());
insert into app.interactions (tenant_id, lead_id, conversation_id, kind, direction, outcome, body_enc, delivery_status, failure_code, actor_kind, actor_id, occurred_at) values
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'c0c0c0c0-0000-4000-8000-000000000001', 'whatsapp', 'inbound', null, '\x01', null, null, 'system', null, now() - interval '9 hours'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'c0c0c0c0-0000-4000-8000-000000000001', 'whatsapp', 'outbound', null, '\x02', 'read', null, 'staff', '44444444-4444-4444-8444-000000000005', now() - interval '8 hours'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', null, 'email', 'outbound', null, '\x03', 'delivered', null, 'system', null, now() - interval '7 hours'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000003', null, 'sms', 'outbound', null, '\x04', 'sent', null, 'system', null, now() - interval '6 hours'),
  ('11111111-1111-4111-8111-000000000001', null, 'c0c0c0c0-0000-4000-8000-000000000001', 'whatsapp', 'inbound', null, '\x05', null, null, 'system', null, now() - interval '5 hours'),
  -- Never: a counsellor's note, a call, a message logged by hand, a failed or queued send, a sibling's line, another account's unfiled line.
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', null, 'note', null, null, '\xf1', null, null, 'staff', '44444444-4444-4444-8444-000000000005', now() - interval '4 hours'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', null, 'call', 'outbound', 'connected', '\xf2', null, null, 'staff', '44444444-4444-4444-8444-000000000005', now() - interval '4 hours'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', null, 'whatsapp', 'inbound', null, '\xf3', null, null, 'staff', '44444444-4444-4444-8444-000000000005', now() - interval '4 hours'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', null, 'sms', 'outbound', null, '\xf4', 'failed', 'dnd', 'system', null, now() - interval '4 hours'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', null, 'sms', 'outbound', null, '\xf5', 'queued', null, 'system', null, now() - interval '4 hours'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000002', 'c0c0c0c0-0000-4000-8000-000000000001', 'whatsapp', 'inbound', null, '\xf6', null, null, 'system', null, now() - interval '4 hours'),
  ('11111111-1111-4111-8111-000000000001', null, 'c0c0c0c0-0000-4000-8000-000000000002', 'whatsapp', 'inbound', null, '\xf7', null, null, 'system', null, now() - interval '4 hours');

create temp table msgs as select pg_temp.val('55555555-5555-4555-8555-000000000001', $$select api.my_messages('77777777-7777-4777-8777-000000000001')::text$$)::jsonb as j;
select is((select string_agg(m ->> 'body_enc', ',' order by n) from msgs, jsonb_array_elements(j -> 'messages') with ordinality x(m, n)), '\x01,\x02,\x03,\x04,\x05', 'the messages of the profile and its duplicate, oldest first');
select is((select string_agg(distinct (select string_agg(k, ',' order by k) from jsonb_object_keys(m) k), ';') from msgs, jsonb_array_elements(j -> 'messages') m), 'body_enc,delivery_status,direction,id,kind,occurred_at,subject_id', 'no staff name, template, failure code or note');
select is((select string_agg(m ->> 'subject_id', ',' order by n) from msgs, jsonb_array_elements(j -> 'messages') with ordinality x(m, n)),
  'c0c0c0c0-0000-4000-8000-000000000001,c0c0c0c0-0000-4000-8000-000000000001,77777777-7777-4777-8777-000000000001,77777777-7777-4777-8777-000000000003,c0c0c0c0-0000-4000-8000-000000000001',
  'each line names what its words are bound to: the conversation, or else its own profile');
select is((select (j ->> 'granted') from msgs), 'true', 'granted');
select is(pg_temp.val('55555555-5555-4555-8555-000000000001', $$select jsonb_path_query_array(api.my_messages('77777777-7777-4777-8777-000000000001', 2), '$.messages[*].body_enc') #>> '{}'$$), '["\\x04", "\\x05"]', 'a limit keeps the newest');
select is(pg_temp.val('55555555-5555-4555-8555-000000000002', $$select api.my_messages('77777777-7777-4777-8777-000000000001') ->> 'code'$$), 'no_access', 'another account is refused');
select is((select count(*) from app.audit_log where action = 'access_denied' and detail ->> 'kind' = 'my_messages'), 1::bigint, 'and audited');
update app.leads set erasure_state = 'restricted', restricted_at = now() where id = '77777777-7777-4777-8777-000000000003';
select is(pg_temp.val('55555555-5555-4555-8555-000000000001', $$select (select count(*)::text from jsonb_array_elements(api.my_messages('77777777-7777-4777-8777-000000000001') -> 'messages') m where m ->> 'body_enc' is null)$$), '1', 'a line filed on a profile held for erasure gives no words');
update app.leads set erasure_state = 'restricted', restricted_at = now() where id = '77777777-7777-4777-8777-000000000001';
select is(pg_temp.val('55555555-5555-4555-8555-000000000001', $$select api.my_messages('77777777-7777-4777-8777-000000000001') ->> 'code'$$), 'no_access', 'a restricted profile reads nothing');
select is(pg_temp.val('55555555-5555-4555-8555-000000000001', $$select api.my_applications()::text$$), '[]', 'and no application');

select * from finish();
rollback;
