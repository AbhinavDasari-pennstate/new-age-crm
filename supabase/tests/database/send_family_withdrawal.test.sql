-- R1 gate follow-up: messaging honours a withdrawal written on a merged duplicate (plan/followups.md "From R1-M12 build" item 11).
-- app.send_block_reason (R1-M10, last redefined in 20261219690100) read the latest counselling_contact row of the ONE profile it was asked about.
-- A person who enquired on the web (B) and was later merged into a walk-in lead (A) withdraws on their Privacy and consent page, which lists B, so
-- the withdrawal sits under B's id; A has its own given row, and a counselling template to A still went. The guard now first asks
-- app.consent_withdrawn_at, which reads the ledger over the whole family (app.privacy_family), and refuses with 'withdrawn'. The per-profile
-- lookup stays for the opt-in and the number the consent was given for.
--   A. withdraw after the merge: the guard, the staff queue (api.queue_message), and the other purposes that still go
--   B. withdraw before the merge: the survivor is refused, and a fresh consent given on it opens it again
--   C. a send already waiting is stopped by the cancel step (app.cancel_blocked_sends_impl), with the reason 'withdrawn'
--   D. a person with no family is untouched
begin;
select plan(21);

create function pg_temp.val(p_sub uuid, p_aal text, p_stmt text) returns text
language plpgsql as $fn$
declare v text; v_state text;
begin
  perform set_config('request.jwt.claims', jsonb_strip_nulls(jsonb_build_object('role', 'authenticated', 'sub', p_sub, 'aal', p_aal))::text, true);
  begin
    execute 'set local role authenticated';
    execute p_stmt into v;
    reset role;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate;
    perform set_config('request.jwt.claims', '', true);
    return 'error:' || v_state;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v;
end
$fn$;

insert into auth.users (id, email) values ('44444444-4444-4444-8444-000000000001', 'dir@sf.invalid');
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
insert into app.staff_users (id, tenant_id, name) values ('44444444-4444-4444-8444-000000000001', '11111111-1111-4111-8111-000000000001', 'Dir');
insert into app.memberships (tenant_id, staff_user_id, role_id, team_id, programme_ids, queue_stages)
values ('11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000001', (select id from app.roles where code = 'DIR'), null, '{}', '{}');
insert into app.stages (tenant_id, code, name_en, name_hi, position, kind) values
  ('11111111-1111-4111-8111-000000000001', 'new', 'New', 'New', 10, 'open'),
  ('11111111-1111-4111-8111-000000000001', 'lost', 'Lost', 'Lost', 30, 'closed');

-- Seven adults with a number each. 1 and 2, 3 and 4, 5 and 6 are three people, each a walk-in lead (the odd one, which survives) and a web enquiry
-- (the even one, merged into it). 7 is a person with no family.
insert into app.leads (id, tenant_id, enquiry_ref, first_name, phone_bidx, phone_masked, stage, interested_programme_ids, dob_declared)
select ('77777777-7777-4777-8777-00000000000' || n)::uuid, '11111111-1111-4111-8111-000000000001', 'NA-27-SF000' || n, 'Lead' || n, 'p-' || n, '98xxxxxx0' || n, 'new', '{}', '2000-01-01'
from generate_series(1, 7) n;
insert into app.consent_notices (id, tenant_id, version, language, body) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000001', '11111111-1111-4111-8111-000000000001', 1, 'en',
   '{"title":"t","intro":"i","withdrawal":"w","fields":[{"key":"name","label":"Name"}],"purposes":[{"purpose":"counselling_contact","label":"l","detail":"d","required":true},{"purpose":"application_processing","label":"l","detail":"d","required":false},{"purpose":"marketing_whatsapp","label":"l","detail":"d","required":false},{"purpose":"marketing_sms","label":"l","detail":"d","required":false},{"purpose":"marketing_email","label":"l","detail":"d","required":false}]}');
create function pg_temp.given(p_lead int, p_purpose text) returns void language sql as $fn$
  insert into app.consents (tenant_id, lead_id, purpose, given_at, notice_id, channel)
  values ('11111111-1111-4111-8111-000000000001', ('77777777-7777-4777-8777-00000000000' || p_lead)::uuid, p_purpose, now(), 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'staff')
$fn$;
create function pg_temp.withdrawn(p_lead int, p_purpose text) returns void language sql as $fn$
  insert into app.consents (tenant_id, lead_id, purpose, withdrawn_at, notice_id, channel)
  values ('11111111-1111-4111-8111-000000000001', ('77777777-7777-4777-8777-00000000000' || p_lead)::uuid, p_purpose, now(), 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'portal')
$fn$;
-- The walk-in leads (odd) have their own given rows; the web enquiries (even) gave counselling when they enquired.
select pg_temp.given(n, 'counselling_contact') from generate_series(1, 7) n;
select pg_temp.given(n, 'marketing_whatsapp') from unnest(array[1, 3]) n;

insert into app.templates (id, tenant_id, code, name, channel, language, category, subject, body, variable_count, consent_purpose, dlt_template_id, dlt_header, dlt_category, wa_template_name, wa_approval_status, active) values
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000001', '11111111-1111-4111-8111-000000000001', 'wa_update', 'Update', 'whatsapp', 'en', 'utility', null, 'Hi {{1}}, an update.', 1, 'counselling_contact', null, null, null, 'wa_update', 'approved', true),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000002', '11111111-1111-4111-8111-000000000001', 'wa_offer', 'Offer', 'whatsapp', 'en', 'marketing', null, 'Hi {{1}}, an offer.', 1, 'marketing_whatsapp', null, null, null, 'wa_offer', 'approved', true);

create function pg_temp.guard(p_lead int, p_template int) returns text language sql as $fn$
  select coalesce(app.send_block_reason(('77777777-7777-4777-8777-00000000000' || p_lead)::uuid, ('bbbbbbbb-bbbb-4bbb-8bbb-00000000000' || p_template)::uuid), 'allowed')
$fn$;
create function pg_temp.queue(p_lead int, p_template int) returns text language sql as $fn$
  select pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', format($$select (api.queue_message(%L::uuid, %L::uuid, decode('0a0b', 'hex'), 1))::text$$, '77777777-7777-4777-8777-00000000000' || p_lead, 'bbbbbbbb-bbbb-4bbb-8bbb-00000000000' || p_template))
$fn$;
create function pg_temp.merge(p_survivor int, p_duplicate int) returns text language sql as $fn$
  select pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', format($$select (api.merge_leads(%L::uuid, %L::uuid, '{}'::jsonb))->>'merged'$$, '77777777-7777-4777-8777-00000000000' || p_survivor, '77777777-7777-4777-8777-00000000000' || p_duplicate))
$fn$;

-- ---- A. the web enquiry is merged into the walk-in lead, then the person withdraws on it -----------------------------------------------------
select is(pg_temp.guard(1, 1), 'allowed', 'before anything: the walk-in lead has its own given row and may be sent a counselling template');
select is(pg_temp.merge(1, 2), 'true', 'the director merges the web enquiry (2) into it');
select is(pg_temp.guard(1, 1), 'allowed', 'merged, nothing withdrawn: still allowed');
select pg_temp.withdrawn(2, 'counselling_contact');
select is(pg_temp.guard(1, 1), 'withdrawn', 'the person withdraws on the enquiry (the page that lists it): the survivor is refused, though its own row is a given one');
select is(pg_temp.guard(1, 2), 'allowed', 'a marketing template under another purpose still goes: the withdrawal is for the counselling contact only');
select is(pg_temp.queue(1, 1)::jsonb ->> 'code', 'withdrawn', 'the staff queue refuses it with the same code');
select is((select count(*) from app.message_sends where lead_id = '77777777-7777-4777-8777-000000000001'), 0::bigint, 'and writes no send');
select is((select count(*) from app.audit_log where detail ->> 'kind' = 'send_refused' and detail ->> 'code' = 'withdrawn'), 1::bigint, 'it leaves a refusal row that names the code');
select is(pg_temp.queue(1, 2)::jsonb ->> 'queued', 'true', 'while the marketing template under the other purpose is queued');
select pg_temp.withdrawn(2, 'marketing_sms');
select is(pg_temp.guard(1, 2), 'allowed', 'and a purpose the person withdraws on the enquiry that this template does not use changes nothing');

-- ---- B. the web enquiry withdrew first, and is merged after ------------------------------------------------------------------------------
select pg_temp.withdrawn(4, 'counselling_contact');
select is(pg_temp.guard(3, 1), 'allowed', 'before the merge the walk-in lead (3) is a profile of its own and is sent to');
select is(pg_temp.merge(3, 4), 'true', 'the director merges the withdrawn enquiry (4) into it');
select is(pg_temp.guard(3, 1), 'withdrawn', 'withdrawn first, merged after: the survivor is refused');
select is(pg_temp.queue(3, 1)::jsonb ->> 'code', 'withdrawn', 'also at the staff queue');
select pg_temp.given(3, 'counselling_contact');
select is(pg_temp.guard(3, 1), 'allowed', 'a fresh consent given on the survivor is the latest row of the family: it may be sent to again');

-- ---- C. a send that was waiting when the person withdrew ----------------------------------------------------------------------------------
select is(pg_temp.queue(5, 1)::jsonb ->> 'queued', 'true', 'a counselling template is queued to the walk-in lead (5)');
select is(pg_temp.merge(5, 6), 'true', 'the web enquiry (6) is merged into it');
select is(app.cancel_blocked_sends_impl(now()) ->> 'cancelled', '0', 'the cancel step has nothing to stop while nobody has withdrawn');
select pg_temp.withdrawn(6, 'counselling_contact');
select is(app.cancel_blocked_sends_impl(now()) ->> 'cancelled', '1', 'the person withdraws on the enquiry: the cancel step stops the send waiting for the survivor');
select is((select status || ':' || coalesce(cancel_code, '') from app.message_sends where lead_id = '77777777-7777-4777-8777-000000000005'), 'cancelled:withdrawn', 'and says why');

-- ---- D. a person with no family ----------------------------------------------------------------------------------------------------------
select is(pg_temp.guard(7, 1), 'allowed', 'a profile that was never merged is sent to, whatever happened to the others');

select * from finish();
rollback;
