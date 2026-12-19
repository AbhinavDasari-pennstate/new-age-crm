-- R1-M7 meets R1-M10: after the handover at 18 the adult's consents and contact are the ones messaging uses, and the parent's are not.
-- The send guard (app.send_block_reason) is read by the staff queue, the cancel step and the check just before a send leaves.
--   A. before the handover the parent's consent lets a message go to the parent's number (the counselling contact continues).
--   B. after it, with a different number: the parent's consent is retired, a queued message is cancelled, and the adult's own consent opens it again.
--   C. after it, with the SAME number as the parent's: the parent's consent still does not open it (the number matches, the consent is retired).
--   D. a withdrawal by the adult after the handover stops it, as for anyone.
begin;
select plan(15);

insert into auth.users (id, email) values
  ('55555555-5555-4555-8555-000000000001', 'parent@hm.invalid'),
  ('66666666-6666-4666-8666-000000000001', 's1@hm.invalid'), ('66666666-6666-4666-8666-000000000002', 's2@hm.invalid');
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id, parent_path_signoff_ref) values (true, '11111111-1111-4111-8111-000000000001', 'LAW-1');
insert into app.account_holders (id, tenant_id, kind, name, interim_ref, interim_verified_at) values
  ('55555555-5555-4555-8555-000000000001', '11111111-1111-4111-8111-000000000001', 'parent', 'Parent', 'LAW-1', now()),
  ('66666666-6666-4666-8666-000000000001', '11111111-1111-4111-8111-000000000001', 'self', 'Student One', null, null),
  ('66666666-6666-4666-8666-000000000002', '11111111-1111-4111-8111-000000000001', 'self', 'Student Two', null, null);
-- Two children of one parent, both on the parent's number 'pp'. They are 17 when linked; the daily job opens a case on the 18th birthday, so they are 19 by the time
-- of the handover below (a parent link on an adult profile can only pay).
insert into app.leads (id, tenant_id, enquiry_ref, first_name, phone_bidx, phone_masked, dob_declared, source) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'NA-27-HM0001', 'Asha', 'pp', '98xxxxxx01', (current_date - interval '17 years')::date, 'web_enquiry'),
  ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000001', 'NA-27-HM0002', 'Bram', 'pp', '98xxxxxx01', (current_date - interval '17 years')::date, 'web_enquiry');
insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view, can_pay, consent_giver)
select '11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000001', x.id::uuid, 'parent', true, true, true, true
from unnest(array['77777777-7777-4777-8777-000000000001', '77777777-7777-4777-8777-000000000002']) x(id);
insert into app.consent_notices (id, tenant_id, version, language, body) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000001', '11111111-1111-4111-8111-000000000001', 1, 'en',
   '{"title":"t","intro":"i","withdrawal":"w","fields":[{"key":"name","label":"Name"}],"purposes":[{"purpose":"counselling_contact","label":"l","detail":"d","required":true},{"purpose":"marketing_sms","label":"l","detail":"d","required":false}],"parent":{"title":"t","intro":"i","withdrawal":"w","fields":[{"key":"name","label":"Name"}],"purposes":[{"purpose":"counselling_contact","label":"l","detail":"d","required":true}]}}');
update app.leads set dob_declared = (current_date - interval '19 years')::date where id in ('77777777-7777-4777-8777-000000000001', '77777777-7777-4777-8777-000000000002');
-- The parent consented to counselling for each child, on their number.
insert into app.consents (tenant_id, lead_id, purpose, given_at, notice_id, channel, given_by, given_by_relation, verification_method, verification_ref, verified_at)
select '11111111-1111-4111-8111-000000000001', x.id::uuid, 'counselling_contact', now(), 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'parent_start',
       '55555555-5555-4555-8555-000000000001', 'parent', 'interim_declaration', 'LAW-1', now()
from unnest(array['77777777-7777-4777-8777-000000000001', '77777777-7777-4777-8777-000000000002']) x(id);
insert into app.templates (id, tenant_id, code, name, channel, language, category, subject, body, variable_count, consent_purpose, dlt_template_id, dlt_header, dlt_category, wa_template_name, wa_approval_status, active) values
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000001', '11111111-1111-4111-8111-000000000001', 'sms_service', 'Service', 'sms', 'en', 'utility', null, 'Dear {#var#}', 1, 'counselling_contact', '1107170000000000002', 'NEWAGE', 'service_implicit', null, null, true);

create function pg_temp.guard(p_lead text) returns text language sql as $fn$
  select coalesce(app.send_block_reason(('77777777-7777-4777-8777-00000000000' || p_lead)::uuid, 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001'::uuid), 'allowed')
$fn$;
-- A queued message for a profile, to the number it holds now.
create function pg_temp.queue(p_lead text) returns uuid language sql as $fn$
  insert into app.message_sends (tenant_id, lead_id, channel, template_id, var_count, purpose, dest_bidx)
  select l.tenant_id, l.id, 'sms', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001', 1, 'counselling_contact', l.phone_bidx from app.leads l where l.id = ('77777777-7777-4777-8777-00000000000' || p_lead)::uuid
  returning id
$fn$;
-- The student's own contact sealed on the case, and the handover completed, as the claim does it.
create function pg_temp.handover(p_lead text, p_student uuid, p_bidx text) returns void language plpgsql as $fn$
declare v_case uuid;
begin
  insert into app.handover_cases (tenant_id, lead_id, parent_account_id, opened_on, window_ends_on, student_account_id, student_phone_bidx, student_phone_masked, student_phone_enc)
  values ('11111111-1111-4111-8111-000000000001', ('77777777-7777-4777-8777-00000000000' || p_lead)::uuid, '55555555-5555-4555-8555-000000000001', current_date - 1, current_date + 29, p_student, p_bidx, '97xxxxxx02', decode('0a0b', 'hex'))
  returning id into v_case;
  perform app.turning18_transfer_impl(v_case, 'staff_recovery');
end
$fn$;

-- A. before the handover.
select is(pg_temp.guard('1'), 'allowed', 'A: the parent''s consent lets a service message go to the number on the profile before the handover');

-- B. a different number.
create temp table q as select pg_temp.queue('1') as id;
select pg_temp.handover('1', '66666666-6666-4666-8666-000000000001', 'ps1');
select is((select phone_bidx from app.leads where id = '77777777-7777-4777-8777-000000000001'), 'ps1', 'B: the profile now holds the student''s own number');
select is(pg_temp.guard('1'), 'no_opt_in', 'B: the parent''s consent is retired, so there is no opt-in for the adult yet');
select is((select (app.cancel_blocked_sends_impl(now()) ->> 'cancelled')), '1', 'B: the cancel step stops the message queued on the parent''s consent');
select is((select s.status || ':' || coalesce(s.cancel_code, '') from app.message_sends s where s.id = (select id from q)), 'cancelled:no_opt_in', 'B: and says why');
insert into app.consents (tenant_id, lead_id, purpose, given_at, notice_id, channel)
values ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'counselling_contact', now(), 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'portal');
select is(pg_temp.guard('1'), 'allowed', 'B: the adult''s own consent, bound to their own number, opens it');
select is((select phone_bidx from app.consents where lead_id = '77777777-7777-4777-8777-000000000001' order by seq desc limit 1), 'ps1', 'B: the new consent is bound to the adult''s number, not the parent''s');
select is((select count(*) from app.consent_supersessions where lead_id = '77777777-7777-4777-8777-000000000001'), 1::bigint, 'B: the parent''s consent is retired in its own table, the ledger itself is not edited');

-- C. the same number as the parent's.
create temp table q2 as select pg_temp.queue('2') as id;
select pg_temp.handover('2', '66666666-6666-4666-8666-000000000002', 'pp');
select is((select phone_bidx from app.leads where id = '77777777-7777-4777-8777-000000000002'), 'pp', 'C: the student proved the very number the parent used');
select is((select phone_bidx from app.consents where lead_id = '77777777-7777-4777-8777-000000000002' order by seq desc limit 1), 'pp', 'C: so the parent''s consent matches that number');
select is(pg_temp.guard('2'), 'no_opt_in', 'C: and still does not open it: the number matches, the consent is the parent''s and retired');
select is((select (app.cancel_blocked_sends_impl(now()) ->> 'cancelled')), '1', 'C: the message queued on it is cancelled too');
insert into app.consents (tenant_id, lead_id, purpose, given_at, notice_id, channel)
values ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000002', 'counselling_contact', now(), 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'portal');
select is(pg_temp.guard('2'), 'allowed', 'C: the adult''s own consent opens it');

-- D. the adult withdraws.
insert into app.consents (tenant_id, lead_id, purpose, withdrawn_at, notice_id, channel)
values ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000002', 'counselling_contact', now(), 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'portal');
select is(pg_temp.guard('2'), 'withdrawn', 'D: a withdrawal by the adult stops it, as for anyone');
select is((select count(*) from app.message_sends where status = 'sent' or status = 'sending'), 0::bigint, 'nothing was sent or claimed at any step');

select * from finish();
rollback;
