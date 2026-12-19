-- R1-M6: the adult enquiry, the taken-contact answer (H4), the notice publisher and the withdrawal of a consent.
--   A. publishing notices: both languages, valid bodies, the same purposes, service role only.
--   B. api.svc_adult_enquiry: what it creates, what it refuses, and that a refusal writes nothing.
--   C. a taken contact gets one generic answer with no data.
--   D. api.my_enquiry and api.withdraw_consent: the account holder sees and withdraws only their own.
--   E. the audit rows name columns and never a contact.
begin;
select plan(75);

-- Call as a role with claims; returns the first column as text or 'error:<sqlstate>'.
create function pg_temp.call(p_role text, p_sub uuid, p_stmt text) returns text language plpgsql as $fn$
declare v text;
begin
  perform set_config('request.jwt.claims', jsonb_build_object('role', p_role, 'sub', p_sub)::text, true);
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

insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
insert into auth.users (id, email) values
  ('55555555-5555-4555-8555-000000000001', 'a@x.example'), ('55555555-5555-4555-8555-000000000002', 'b@x.example'),
  ('55555555-5555-4555-8555-000000000003', 'c@x.example'), ('55555555-5555-4555-8555-000000000004', 'd@x.example'),
  ('55555555-5555-4555-8555-000000000005', 'e@x.example'), ('55555555-5555-4555-8555-000000000006', 'f@x.example'),
  ('44444444-4444-4444-8444-000000000004', 'cns@college.example');
insert into app.staff_users (id, tenant_id, name, work_email) values ('44444444-4444-4444-8444-000000000004', '11111111-1111-4111-8111-000000000001', 'Counsellor', 'cns@college.example');
insert into app.programmes (id, tenant_id, name, name_hi, slug, level, summary, listed) values
  ('33333333-3333-4333-8333-000000000001', '11111111-1111-4111-8111-000000000001', 'BSc Computing', 'BSc Computing Hi', 'bsc-computing', 'UG', '{"en":"About","hi":"About hi"}', true),
  ('33333333-3333-4333-8333-000000000002', '11111111-1111-4111-8111-000000000001', 'MSc Hidden', null, null, 'PG', '{}', false);

-- ---- A. publishing ------------------------------------------------------------------------------------------------
select is(pg_temp.call('anon', null, $$ select api.svc_publish_consent_notice('{}', '{}')::text $$), 'error:42501', 'anon cannot publish a notice');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000004', $$ select api.svc_publish_consent_notice('{}', '{}')::text $$), 'error:42501', 'a signed-in user cannot publish a notice');
select is(pg_temp.call('service_role', null, $$ select api.svc_publish_consent_notice('{"title":"x"}', '{"title":"x"}')::text $$), 'error:22023', 'an invalid body is refused');
select is(
  pg_temp.call('service_role', null, format($$ select api.svc_publish_consent_notice(%L::jsonb, %L::jsonb)::text $$,
    pg_temp.body('EN', array['counselling_contact', 'marketing_email']), pg_temp.body('HI', array['counselling_contact', 'marketing_sms']))),
  'error:22023', 'English and Hindi listing different purposes are refused');
select is(
  pg_temp.call('service_role', null, format($$ select api.svc_publish_consent_notice(%L::jsonb, %L::jsonb) ->> 'version' $$,
    pg_temp.body('EN1', array['counselling_contact', 'marketing_email', 'marketing_sms']), pg_temp.body('HI1', array['counselling_contact', 'marketing_email', 'marketing_sms']))),
  '1', 'the first publication is version 1');
select is((select count(*) from app.consent_notices), 2::bigint, 'one row per language');
create temp table notice_v1 as select id, language from app.consent_notices where version = 1;
grant select on notice_v1 to public;

-- ---- B. the enquiry ----------------------------------------------------------------------------------------------
create function pg_temp.enquire(
  p_user text, p_lead text, p_first text default 'Asha', p_dob date default (current_date - interval '25 years')::date,
  p_purposes text[] default array['counselling_contact', 'marketing_email'], p_phone text default 'bidx-phone-1', p_email text default null,
  p_source text default 'web_enquiry', p_programmes uuid[] default array['33333333-3333-4333-8333-000000000001']::uuid[], p_lang text default 'en'
) returns text language plpgsql as $fn$
begin
  return pg_temp.call('service_role', null, format(
    $$ select api.svc_adult_enquiry(%L::uuid, %L::uuid, %L, 'Rao', 'Telangana', %L::uuid[], %L::date, %L, (select id from notice_v1 where language = %L), %L::text[],
         %L, %L, case when %L is null then null else decode('0a0b', 'hex') end, %L, %L, case when %L is null then null else decode('0c0d', 'hex') end)::text $$,
    p_user, p_lead, p_first, p_programmes, p_dob, p_source, p_lang, p_purposes,
    p_phone, case when p_phone is null then null else '98xxxxxx01' end, p_phone,
    p_email, case when p_email is null then null else 'a***@x***.example' end, p_email));
end $fn$;

select is(pg_temp.call('anon', null, $$ select api.svc_adult_enquiry(null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null)::text $$), 'error:42501', 'anon cannot call the enquiry function');
select is(pg_temp.call('authenticated', '55555555-5555-4555-8555-000000000001', $$ select api.svc_adult_enquiry(null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null)::text $$), 'error:42501', 'a signed-in user cannot call it either');

create temp table r1 as select pg_temp.enquire('55555555-5555-4555-8555-000000000001', '77777777-7777-4777-8777-000000000001')::jsonb as j;
select is((select j ->> 'status' from r1), 'created', 'an adult enquiry is created');
select matches((select j ->> 'enquiry_ref' from r1), '^NA-[0-9]{2}-[0-9]{6}$', 'the reference is issued and returned');
select is((select kind || ':' || name from app.account_holders where id = '55555555-5555-4555-8555-000000000001'), 'self:Asha Rao', 'one account holder of kind self');
select is((select count(*) from app.account_holders), 1::bigint, 'and only one');
select is((select count(*) from app.leads), 1::bigint, 'one profile');
select is(
  (select dob_declared::text || ':' || (verified_at is not null)::text || ':' || source || ':' || coalesce(phone_masked, '') || ':' || coalesce(email_bidx, 'none') || ':' || stage from app.leads),
  (current_date - interval '25 years')::date::text || ':true:web_enquiry:98xxxxxx01:none:new', 'dob_declared recorded, verified now, source web_enquiry, phone masked copy only, stage new');
select is((select interested_programme_ids from app.leads), array['33333333-3333-4333-8333-000000000001']::uuid[], 'programme interest recorded');
select is((select count(*) from app.lead_contact where lead_id = '77777777-7777-4777-8777-000000000001' and phone_enc is not null and email_enc is null), 1::bigint, 'ciphertext stored for the one contact');
select is((select relation || ':' || owner::text || ':' || consent_giver::text from app.account_profile_links), 'self:true:true', 'the account holder owns the profile as itself and may consent');
select is((select string_agg(purpose, ',' order by purpose) from app.consents where lead_id = '77777777-7777-4777-8777-000000000001'), 'counselling_contact,marketing_email', 'consent rows exist only for the ticked purposes');
select is((select count(*) from app.consents where lead_id = '77777777-7777-4777-8777-000000000001' and purpose = 'marketing_sms'), 0::bigint, 'no row for a purpose that was not ticked');
select is((select count(distinct notice_id) from app.consents), 1::bigint, 'every row carries the notice version it was given under');
select is((select min(notice_id::text) from app.consents), (select id::text from notice_v1 where language = 'en'), 'the English notice the person saw');
select is((select string_agg(distinct channel || ':' || given_by_relation, ',') from app.consents), 'web_enquiry:self', 'channel and relation recorded');
select is((select marketing_blocked from app.leads), false, 'marketing is not blocked: the person consented');

-- Email instead of phone, and the widget channel.
create temp table r2 as select pg_temp.enquire('55555555-5555-4555-8555-000000000002', '77777777-7777-4777-8777-000000000002', p_phone => null, p_email => 'bidx-email-2', p_source => 'widget', p_purposes => array['counselling_contact'], p_lang => 'hi')::jsonb as j;
select is((select j ->> 'status' from r2), 'created', 'an email enquiry from the widget is created');
select is((select channel from app.consents where lead_id = '77777777-7777-4777-8777-000000000002'), 'widget', 'the widget channel is on the consent row');
select is((select notice_id::text from app.consents where lead_id = '77777777-7777-4777-8777-000000000002'), (select id::text from notice_v1 where language = 'hi'), 'a Hindi enquiry names the Hindi notice');
select is((select count(*) from app.consents where lead_id = '77777777-7777-4777-8777-000000000002'), 1::bigint, 'only counselling was ticked, so only one row');
select isnt((select j ->> 'enquiry_ref' from r1), (select j ->> 'enquiry_ref' from r2), 'each profile has its own reference');

-- Refusals that write nothing.
select is(pg_temp.enquire('55555555-5555-4555-8555-000000000003', '77777777-7777-4777-8777-000000000003', p_dob => (current_date - interval '17 years 11 months')::date, p_phone => 'bidx-phone-3'), '{"status": "not_adult"}', 'under 18 is refused: not_adult');
select is(pg_temp.enquire('55555555-5555-4555-8555-000000000003', '77777777-7777-4777-8777-000000000003', p_dob => null, p_phone => 'bidx-phone-3'), '{"status": "not_adult"}', 'no date of birth is refused: not_adult');
select is(pg_temp.enquire('55555555-5555-4555-8555-000000000003', '77777777-7777-4777-8777-000000000003', p_dob => (current_date + 5), p_phone => 'bidx-phone-3'), '{"status": "not_adult"}', 'a date in the future is refused: not_adult');
select is(pg_temp.enquire('55555555-5555-4555-8555-000000000003', '77777777-7777-4777-8777-000000000003', p_dob => (current_date - interval '18 years')::date, p_phone => 'bidx-phone-3')::jsonb ->> 'status', 'created', 'turning 18 today is an adult');
select is(pg_temp.enquire('55555555-5555-4555-8555-000000000004', '77777777-7777-4777-8777-000000000004', p_purposes => array['marketing_email'], p_phone => 'bidx-phone-4'), '{"status": "counselling_required"}', 'marketing alone is refused: the counselling contact must be ticked');
select is(pg_temp.enquire('55555555-5555-4555-8555-000000000004', '77777777-7777-4777-8777-000000000004', p_purposes => array[]::text[], p_phone => 'bidx-phone-4'), '{"status": "counselling_required"}', 'no purposes at all is refused');
select is(pg_temp.enquire('55555555-5555-4555-8555-000000000004', '77777777-7777-4777-8777-000000000004', p_purposes => array['counselling_contact', 'sharing_with_partner'], p_phone => 'bidx-phone-4'), 'error:22023', 'a purpose the notice does not list is an error');
select is(pg_temp.enquire('55555555-5555-4555-8555-000000000004', '77777777-7777-4777-8777-000000000004', p_phone => null, p_email => null), 'error:22023', 'no contact is an error');
select is(pg_temp.enquire('55555555-5555-4555-8555-000000000004', '77777777-7777-4777-8777-000000000004', p_phone => 'bidx-phone-4', p_email => 'bidx-email-4'), 'error:22023', 'two contacts are an error: one verified contact per enquiry');
select is(pg_temp.enquire('55555555-5555-4555-8555-000000000004', '77777777-7777-4777-8777-000000000004', p_source => 'staff', p_phone => 'bidx-phone-4'), 'error:22023', 'an unknown source is an error');
select is(pg_temp.enquire('55555555-5555-4555-8555-000000000004', '77777777-7777-4777-8777-000000000004', p_first => '  ', p_phone => 'bidx-phone-4'), 'error:22023', 'a blank name is an error');
select is(pg_temp.enquire('55555555-5555-4555-8555-0000000000ff', '77777777-7777-4777-8777-000000000004', p_phone => 'bidx-phone-4'), 'error:22023', 'a user id that does not exist is an error');
select is(pg_temp.enquire('55555555-5555-4555-8555-000000000004', '77777777-7777-4777-8777-000000000004', p_programmes => array['33333333-3333-4333-8333-000000000002']::uuid[], p_phone => 'bidx-phone-4'), '{"status": "programme_unavailable"}', 'an unlisted programme is not offered');
select is((select count(*) from app.account_holders where id = '55555555-5555-4555-8555-000000000004'), 0::bigint, 'none of the refusals above created an account holder');
select is((select count(*) from app.leads where id = '77777777-7777-4777-8777-000000000004'), 0::bigint, 'nor a profile');

-- A newer notice makes the old one stale.
select is(
  pg_temp.call('service_role', null, format($$ select api.svc_publish_consent_notice(%L::jsonb, %L::jsonb) ->> 'version' $$,
    pg_temp.body('EN2', array['counselling_contact', 'marketing_email', 'marketing_sms']), pg_temp.body('HI2', array['counselling_contact', 'marketing_email', 'marketing_sms']))),
  '2', 'a second publication is version 2');
select is(pg_temp.enquire('55555555-5555-4555-8555-000000000004', '77777777-7777-4777-8777-000000000004', p_phone => 'bidx-phone-4'), '{"status": "notice_changed"}', 'consent under a notice that has been replaced is refused: notice_changed');
select is((select count(*) from app.consent_notices where version = 2), 2::bigint, 'the new version exists in both languages');

-- ---- C. a taken contact -------------------------------------------------------------------------------------------
select is(pg_temp.enquire('55555555-5555-4555-8555-000000000001', '77777777-7777-4777-8777-0000000000a1', p_phone => 'bidx-phone-1'), '{"status": "notice_changed"}', 'the stale notice is checked before the taken answer, and neither writes');
create temp table notice_v2 as select id, language from app.consent_notices where version = 2;
grant select on notice_v2 to public;
create function pg_temp.enquire2(p_user text, p_lead text, p_phone text, p_email text default null) returns text language plpgsql as $fn$
begin
  return pg_temp.call('service_role', null, format(
    $$ select api.svc_adult_enquiry(%L::uuid, %L::uuid, 'Zed', 'Rao', 'Kerala', '{}'::uuid[], %L::date, 'web_enquiry', (select id from notice_v2 where language = 'en'), array['counselling_contact']::text[],
         %L, %L, case when %L is null then null else decode('0a0b', 'hex') end, %L, %L, case when %L is null then null else decode('0c0d', 'hex') end)::text $$,
    p_user, p_lead, (current_date - interval '30 years')::date,
    p_phone, case when p_phone is null then null else '97xxxxxx02' end, p_phone,
    p_email, case when p_email is null then null else 'z***@x***.example' end, p_email));
end $fn$;
-- The same person again, a new person with a phone that is on someone's profile, and a staff member who tries to enquire.
select is(pg_temp.enquire2('55555555-5555-4555-8555-000000000001', '77777777-7777-4777-8777-0000000000a1', 'bidx-phone-9'), '{"status": "taken"}', 'a user who already has an account gets taken');
select is(pg_temp.enquire2('55555555-5555-4555-8555-000000000005', '77777777-7777-4777-8777-0000000000a2', 'bidx-phone-1'), '{"status": "taken"}', 'a phone already on a profile gets the same answer');
select is(pg_temp.enquire2('55555555-5555-4555-8555-000000000005', '77777777-7777-4777-8777-0000000000a2', null, 'bidx-email-2'), '{"status": "taken"}', 'an email already on a profile gets the same answer');
select is(pg_temp.enquire2('44444444-4444-4444-8444-000000000004', '77777777-7777-4777-8777-0000000000a3', 'bidx-phone-8'), '{"status": "taken"}', 'a staff member gets the same answer and no account');
select is((select count(*) from app.account_holders), 3::bigint, 'taken wrote no account holder');
select is((select count(*) from app.leads), 3::bigint, 'taken wrote no profile');
select is(pg_temp.enquire2('55555555-5555-4555-8555-000000000006', '77777777-7777-4777-8777-0000000000a4', 'bidx-phone-new')::jsonb ->> 'status', 'created', 'a fresh phone on the newest notice is created');
select is(
  (select count(*) from jsonb_object_keys(pg_temp.enquire2('55555555-5555-4555-8555-000000000005', '77777777-7777-4777-8777-0000000000a2', 'bidx-phone-1')::jsonb)),
  1::bigint, 'the taken answer has one key: no name, no reference, no id');

-- ---- D. my enquiry and the withdrawal -----------------------------------------------------------------------------
select is(pg_temp.call('authenticated', '55555555-5555-4555-8555-000000000001', $$ select api.my_enquiry() ->> 'enquiry_ref' $$), (select j ->> 'enquiry_ref' from r1), 'an account holder reads their own enquiry');
select is(pg_temp.call('authenticated', '55555555-5555-4555-8555-000000000001', $$ select jsonb_array_length(api.my_enquiry() -> 'consents')::text $$), '2', 'with its two consents');
select is(pg_temp.call('authenticated', '55555555-5555-4555-8555-000000000001', $$ select (api.my_enquiry() -> 'consents' -> 0 -> 'label' ->> 'hi') is not null $$), 'true', 'each consent carries its label in both languages');
select is(pg_temp.call('authenticated', '55555555-5555-4555-8555-000000000005', $$ select coalesce(api.my_enquiry()::text, 'null') $$), 'null', 'someone with no profile gets nothing');
select is(pg_temp.call('anon', null, $$ select coalesce(api.my_enquiry()::text, 'null') $$), 'error:42501', 'anon cannot call my_enquiry');
select is(pg_temp.call('authenticated', '55555555-5555-4555-8555-000000000002', $$ select api.my_enquiry() ->> 'enquiry_ref' $$), (select j ->> 'enquiry_ref' from r2), 'a second holder sees their own, not the first');

select is(pg_temp.call('authenticated', '55555555-5555-4555-8555-000000000002', $$ select api.withdraw_consent('77777777-7777-4777-8777-000000000001', 'marketing_email') ->> 'status' $$), 'denied', 'another account holder cannot withdraw this person''s consent');
select is((select count(*) from app.audit_log where action = 'access_denied' and detail ->> 'kind' = 'consent_withdraw' and actor_id = '55555555-5555-4555-8555-000000000002'), 1::bigint, 'the refusal is audited');
select is(pg_temp.call('anon', null, $$ select api.withdraw_consent('77777777-7777-4777-8777-000000000001', 'marketing_email') ->> 'status' $$), 'error:42501', 'anon cannot call withdraw');
select is(pg_temp.call('authenticated', '55555555-5555-4555-8555-000000000001', $$ select api.withdraw_consent('77777777-7777-4777-8777-000000000001', 'marketing_email') ->> 'status' $$), 'withdrawn', 'the person withdraws marketing email');
select is((select count(*) from app.consents where lead_id = '77777777-7777-4777-8777-000000000001'), 3::bigint, 'the withdrawal is a third row');
select is((select count(*) from app.consents where lead_id = '77777777-7777-4777-8777-000000000001' and purpose = 'marketing_email' and given_at is not null), 1::bigint, 'the given row is still there');
select is((select notice_id::text from app.consents where lead_id = '77777777-7777-4777-8777-000000000001' and withdrawn_at is not null), (select id::text from notice_v1 where language = 'en'), 'the withdrawal names the notice version it withdraws');
select is(pg_temp.call('authenticated', '55555555-5555-4555-8555-000000000001', $$ select (select c ->> 'state' from jsonb_array_elements(api.my_enquiry() -> 'consents') c where c ->> 'purpose' = 'marketing_email') $$), 'withdrawn', 'my_enquiry shows the latest state');
select is(pg_temp.call('authenticated', '55555555-5555-4555-8555-000000000001', $$ select api.withdraw_consent('77777777-7777-4777-8777-000000000001', 'marketing_email') ->> 'status' $$), 'not_given', 'withdrawing twice is not_given');
select is(pg_temp.call('authenticated', '55555555-5555-4555-8555-000000000001', $$ select api.withdraw_consent('77777777-7777-4777-8777-000000000001', 'marketing_sms') ->> 'status' $$), 'not_given', 'a purpose never given is not_given');

-- ---- E. audit ----------------------------------------------------------------------------------------------------
select ok((select count(*) from app.audit_log where table_name = 'leads' and action = 'insert' and actor_label = 'system:enquiry') >= 3, 'profile creation is audited, as the enquiry job');
select ok((select count(*) from app.audit_log where table_name = 'consents' and action = 'insert' and actor_label = 'system:enquiry') >= 5, 'every consent row is audited');
select is((select count(*) from app.audit_log where detail::text like '%bidx-phone%' or detail::text like '%bidx-email%' or reason like '%bidx%' or row_id like '%bidx%' or array_to_string(fields, ',') like '%bidx-%'), 0::bigint, 'no audit row holds a contact value');
select is((select count(*) from app.audit_log where table_name = 'lead_contact' and action = 'insert' and 'phone_enc' = any (fields)), 3::bigint, 'each contact insert (three profiles have a phone) names the column, not the value');

select * from finish();
rollback;
