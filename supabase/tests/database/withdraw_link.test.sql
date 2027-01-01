-- R1-M12: one-tap withdrawal from a message footer, and the DPO's figures (blueprint 7.30, C-1).
--   A. the link's function: marketing purposes only, the service role only, on every profile of the person, once.
--   B. the figures: who may read them, and each one computed from what is in the tables.
--   C. "withdrawals not yet applied": a withdrawal older than one job cycle with a message still queued for that person and purpose counts
--      (once, however many messages are queued), a fresh one, a consent still given or a message already sent does not. The queue is
--      R1-M10's (app.message_sends); the cancel step of the messaging job is what brings the figure back to zero.
begin;
select plan(35);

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

insert into auth.users (id, email) values
  ('44444444-4444-4444-8444-000000000001', 'dir@wl.invalid'), ('44444444-4444-4444-8444-000000000003', 'dpo@wl.invalid'), ('55555555-5555-4555-8555-000000000001', 'h@wl.invalid');
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
insert into app.staff_users (id, tenant_id, name) values
  ('44444444-4444-4444-8444-000000000001', '11111111-1111-4111-8111-000000000001', 'Dir'), ('44444444-4444-4444-8444-000000000003', '11111111-1111-4111-8111-000000000001', 'Dpo');
insert into app.memberships (tenant_id, staff_user_id, role_id)
select '11111111-1111-4111-8111-000000000001', v.sid::uuid, (select id from app.roles where code = v.role)
from (values ('44444444-4444-4444-8444-000000000001', 'DIR'), ('44444444-4444-4444-8444-000000000003', 'DPO')) as v(sid, role);
insert into app.leads (id, tenant_id, enquiry_ref, first_name, stage, duplicate_of) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'NA-27-WL0001', 'Asha', 'new', null),
  ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000001', 'NA-27-WL0002', 'Asha', 'new', '77777777-7777-4777-8777-000000000001'),
  ('77777777-7777-4777-8777-000000000003', '11111111-1111-4111-8111-000000000001', 'NA-27-WL0003', 'Bela', 'new', null);
insert into app.consent_notices (id, tenant_id, version, language, body) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000001', '11111111-1111-4111-8111-000000000001', 1, 'en',
   '{"title":"t","intro":"i","withdrawal":"w","fields":[{"key":"name","label":"Name"}],"purposes":[{"purpose":"counselling_contact","label":"c","detail":"d","required":true},{"purpose":"marketing_whatsapp","label":"m","detail":"d","required":false},{"purpose":"marketing_email","label":"e","detail":"d","required":false}]}');
-- Lead 1 and its merged duplicate 2 both gave WhatsApp marketing; lead 1 gave email marketing; lead 3 gave WhatsApp marketing.
insert into app.consents (tenant_id, lead_id, purpose, given_at, notice_id, channel) values
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'counselling_contact', now() - interval '5 days', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'web_enquiry'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'marketing_whatsapp', now() - interval '5 days', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'web_enquiry'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000002', 'marketing_whatsapp', now() - interval '4 days', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'web_enquiry'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'marketing_email', now() - interval '5 days', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'web_enquiry'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000003', 'marketing_whatsapp', now() - interval '5 days', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'web_enquiry');
create temp table marks as select count(*) as n from app.consents;

-- ---- A. the link's function ---------------------------------------------------------------------------------------------------------
select is(pg_temp.val(null, null, $$select (api.svc_withdraw_by_link('NA-27-WL0001', 'marketing_whatsapp'))->>'status'$$), 'error:42501', 'a request with no sign-in cannot call it');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (api.svc_withdraw_by_link('NA-27-WL0001', 'marketing_whatsapp'))->>'status'$$), 'error:42501', 'nor a signed-in user: the web server calls it after checking the link');
select is(pg_temp.svc($$select (api.svc_withdraw_by_link('NA-27-WL0001', 'counselling_contact'))->>'status'$$), 'bad_purpose', 'the counselling contact is not withdrawn by a footer link');
select is(pg_temp.svc($$select (api.svc_withdraw_by_link('NA-27-WL0001', 'sharing_with_partner'))->>'status'$$), 'bad_purpose', 'nor is any purpose that is not marketing');
select is(pg_temp.svc($$select (api.svc_withdraw_by_link('NA-27-NOPE', 'marketing_whatsapp'))->>'status'$$), 'unknown', 'an unknown reference changes nothing');
select is((select count(*) from app.consents), (select n from marks), 'and none of those wrote a ledger row');
select is(pg_temp.svc($$select (api.svc_withdraw_by_link('NA-27-WL0001', 'marketing_whatsapp'))->>'status'$$), 'withdrawn', 'one tap withdraws WhatsApp marketing');
select is((select count(*) from app.consents where channel = 'link'), 2::bigint, 'on both profiles of the person: the one named and the one merged into it');
select is((select string_agg(lead_id::text, ',' order by lead_id) from app.consents where channel = 'link'), '77777777-7777-4777-8777-000000000001,77777777-7777-4777-8777-000000000002', 'those two');
select is((select count(*) from app.consents where lead_id = '77777777-7777-4777-8777-000000000003' and withdrawn_at is not null), 0::bigint, 'another person''s consent is untouched');
select is((select count(*) from app.consents where lead_id = '77777777-7777-4777-8777-000000000001' and purpose = 'marketing_email' and withdrawn_at is not null), 0::bigint, 'so is the same person''s consent to email marketing');
select is(pg_temp.svc($$select (api.svc_withdraw_by_link('NA-27-WL0001', 'marketing_whatsapp'))->>'status'$$), 'not_given', 'the same tap again changes nothing');
select is(pg_temp.svc($$select (api.svc_withdraw_by_link('NA-27-WL0002', 'marketing_whatsapp'))->>'status'$$), 'not_given', 'nor from the merged profile''s reference');
select is((select count(*) from app.consents) - (select n from marks), 2::bigint, 'two ledger rows in all, and the earlier rows are as they were');
select is((select count(*) from app.consents where given_at is not null), 5::bigint, 'the five rows of consent given are all still there');
select is((select count(*) from app.audit_log a where a::text ~* '(NA-27-WL|Asha)'), 0::bigint, 'and no audit row carries a reference or a name');

-- ---- B. the figures ---------------------------------------------------------------------------------------------------------------------
insert into app.privacy_requests (tenant_id, kind, lead_id, enquiry_ref, raised_by, verification_method, received_at, due_at, status, closed_at, outcome, created_by) values
  ('11111111-1111-4111-8111-000000000001', 'access', '77777777-7777-4777-8777-000000000001', 'NA-27-WL0001', 'dpo', 'enquiry_ref_otp', now() - interval '100 days', now() - interval '10 days', 'open', null, null, '44444444-4444-4444-8444-000000000003'),
  ('11111111-1111-4111-8111-000000000001', 'grievance', '77777777-7777-4777-8777-000000000001', 'NA-27-WL0001', 'dpo', 'enquiry_ref_otp', now() - interval '80 days', now() + interval '10 days', 'open', null, null, '44444444-4444-4444-8444-000000000003'),
  ('11111111-1111-4111-8111-000000000001', 'correction', '77777777-7777-4777-8777-000000000003', 'NA-27-WL0003', 'dpo', 'enquiry_ref_otp', now() - interval '60 days', now() + interval '30 days', 'open', null, null, '44444444-4444-4444-8444-000000000003'),
  ('11111111-1111-4111-8111-000000000001', 'nomination', '77777777-7777-4777-8777-000000000003', 'NA-27-WL0003', 'dpo', 'enquiry_ref_otp', now() - interval '20 days', now() + interval '70 days', 'completed', now() - interval '10 days', 'recorded', '44444444-4444-4444-8444-000000000003'),
  ('11111111-1111-4111-8111-000000000001', 'access', '77777777-7777-4777-8777-000000000003', 'NA-27-WL0003', 'dpo', 'enquiry_ref_otp', now() - interval '30 days', now() + interval '60 days', 'completed', now() - interval '20 days', 'fulfilled', '44444444-4444-4444-8444-000000000003');
insert into app.privacy_requests (tenant_id, kind, lead_id, enquiry_ref, raised_by, verification_method, due_at, status, first_approver_id, created_by) values
  ('11111111-1111-4111-8111-000000000001', 'erasure', '77777777-7777-4777-8777-000000000003', 'NA-27-WL0003', 'dpo', 'enquiry_ref_otp', now() + interval '80 days', 'awaiting_second', '44444444-4444-4444-8444-000000000003', '44444444-4444-4444-8444-000000000003');
-- Parents who opened a start: 6 days ago, 8 days ago, and 8 days ago but finished since. Only the second is "not completed".
insert into app.parent_starts (tenant_id, link_ref, opened_at, completed_at) values
  ('11111111-1111-4111-8111-000000000001', '0000000000000006', now() - interval '6 days', null),
  ('11111111-1111-4111-8111-000000000001', '0000000000000008', now() - interval '8 days', null),
  ('11111111-1111-4111-8111-000000000001', '0000000000000009', now() - interval '8 days', now() - interval '1 day');
-- Lead 4 is frozen under 18; lead 5 is held for an approved erasure (restricted, not frozen); lead 6 was frozen and its 15 days are over.
insert into app.leads (id, tenant_id, enquiry_ref, first_name, stage, erasure_state, frozen_at, restricted_at, erase_after) values
  ('77777777-7777-4777-8777-000000000004', '11111111-1111-4111-8111-000000000001', 'NA-27-WL0004', 'Chitra', 'new', 'restricted', now() - interval '1 day', null, current_date + 14),
  ('77777777-7777-4777-8777-000000000005', '11111111-1111-4111-8111-000000000001', 'NA-27-WL0005', 'Dev', 'new', 'restricted', null, now() - interval '1 day', current_date + 30),
  ('77777777-7777-4777-8777-000000000006', '11111111-1111-4111-8111-000000000001', 'NA-27-WL0006', 'Ela', 'new', 'restricted', now() - interval '16 days', null, current_date - 1);
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.privacy_kpis())->>'code'$$), 'not_permitted', 'the director does not read the DPO''s figures');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal1', $$select (api.privacy_kpis())->>'code'$$), 'not_permitted', 'the DPO needs a second factor');
select is(pg_temp.val(null, null, $$select (api.privacy_kpis())->>'code'$$), 'error:42501', 'a request with no sign-in cannot call it');
select is((select count(*) from app.audit_log where action = 'access_denied' and detail ->> 'kind' = 'privacy_kpis'), 2::bigint, 'the two refusals are in the audit log');
create temp table k as select pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (api.privacy_kpis())->'kpis'$$)::jsonb as j;
select is((select j ->> 'open_requests' from k), '4', 'open requests: the access (overdue), the grievance, the correction and the erasure awaiting its second person');
select is((select j ->> 'overdue' from k), '1', 'overdue: the access request, 100 days old');
select is((select j ->> 'due_in_14_days' from k), '1', 'due in 14 days: the grievance');
select is((select j ->> 'median_days_to_close' from k), '10.0', 'median days to close: 10 days (nomination 10 days after receipt... closed 10 days ago, received 20: 10; access: 10)');
select is((select j -> 'withdrawals_by_purpose' ->> 'marketing_whatsapp' from k), '2', 'withdrawals by purpose: two WhatsApp withdrawals (one per profile of the person)');
select is((select j ->> 'erasures_awaiting_second' from k), '1', 'erasures awaiting second approval: one');
select is((select j -> 'withdrawals_not_applied' from k)::text, '0', 'withdrawals not yet applied: measured against the real queue, which is empty');
select is((select j -> 'parent_starts_not_completed' from k)::text, '1', 'parent starts not completed: the one opened 8 days ago, not the one of 6 days and not the finished one');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (api.privacy_kpis(now() - interval '1 day'))->'kpis'->>'parent_starts_not_completed'$$), '1', 'whatever period is asked for');
select is((select j -> 'profiles_frozen_by_verified_dob' from k)::text, '2', 'profiles frozen by a verified date of birth: the two frozen ones, not the one held for an approved erasure');
select pg_temp.svc($$select (api.svc_erase_frozen(current_date))::text$$);
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (api.privacy_kpis())->'kpis'->>'profiles_frozen_by_verified_dob'$$), '1', 'a frozen profile that has been erased since is no longer counted');

-- ---- C. withdrawals not yet applied ------------------------------------------------------------------------------------------------------
-- The queue (R1-M10): two WhatsApp marketing messages for lead 1 (just withdrawn), one for lead 3 (consent still given), one email for lead 1 (consent still
-- given) and one WhatsApp message already sent to lead 1.
insert into app.templates (id, tenant_id, code, name, channel, language, category, subject, body, variable_count, consent_purpose, wa_template_name, wa_approval_status) values
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000001', '11111111-1111-4111-8111-000000000001', 'wa_offer', 'Offer', 'whatsapp', 'en', 'marketing', null, 'Hi {{1}}, an offer.', 1, 'marketing_whatsapp', 'wa_offer', 'approved'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000002', '11111111-1111-4111-8111-000000000001', 'em_offer', 'Offer', 'email', 'en', 'marketing', 'An offer', 'Dear {{1}}', 1, 'marketing_email', null, null);
insert into app.message_sends (tenant_id, lead_id, channel, template_id, vars_enc, var_count, purpose, dest_bidx, status, sent_at) values
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'whatsapp', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001', decode('01', 'hex'), 1, 'marketing_whatsapp', 'd1', 'queued', null),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'whatsapp', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001', decode('02', 'hex'), 1, 'marketing_whatsapp', 'd1', 'queued', null),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000003', 'whatsapp', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001', decode('03', 'hex'), 1, 'marketing_whatsapp', 'd3', 'queued', null),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'email', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000002', decode('04', 'hex'), 1, 'marketing_email', 'e1', 'queued', null),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'whatsapp', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001', decode('05', 'hex'), 1, 'marketing_whatsapp', 'd1', 'sent', now() - interval '3 hours');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (api.privacy_kpis())->'kpis'->>'withdrawals_not_applied'$$), '0', 'a withdrawal a moment old is inside the job cycle: not counted, though messages are still queued');
-- A withdrawal an hour old (the ledger is append-only, so it is added as a back-dated row, and it is the latest for that person and purpose).
insert into app.consents (tenant_id, lead_id, purpose, withdrawn_at, notice_id, channel)
values ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'marketing_whatsapp', now() - interval '1 hour', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'portal');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (api.privacy_kpis())->'kpis'->>'withdrawals_not_applied'$$), '1', 'a withdrawal an hour old with messages still queued for it is one not applied, once for the two messages (lead 3''s and the email are for consents still given, the sent one is gone: not counted)');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (api.privacy_kpis())->'kpis'->>'erasures_awaiting_second'$$), '1', 'and the other figures are unchanged');
-- What the messaging job's cancel step does with them is R1-M10's own test; here the queue is brought to the state that step leaves.
update app.message_sends set status = 'cancelled', cancel_code = 'withdrawn' where lead_id = '77777777-7777-4777-8777-000000000001' and purpose = 'marketing_whatsapp' and status = 'queued';
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (api.privacy_kpis())->'kpis'->>'withdrawals_not_applied'$$), '0', 'and once the messages are cancelled the figure is back to 0');

select * from finish();
rollback;
