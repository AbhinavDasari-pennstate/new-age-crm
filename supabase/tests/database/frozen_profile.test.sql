-- R1-M7: the frozen profile and what may be sent to a profile (blueprint 7.0, C-2).
--   A. a verified date of birth under 18 on a profile no parent owns freezes it, and sets its erasure 15 days out.
--   B. a frozen profile is hidden from staff everywhere (the lists, the export, the contact, the reveal) and still seen by its owner.
--   C. the daily erasure removes it on the 15th day, keeps the consent evidence, and spares a profile on legal hold.
--   D. app.outreach_allowed, the one question every send, campaign, export and agent tool asks: a truth table.
begin;
select plan(69);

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
  ('44444444-4444-4444-8444-000000000001', 'dir@college.example'), ('44444444-4444-4444-8444-000000000002', 'adm@college.example'),
  ('55555555-5555-4555-8555-000000000001', 'parent@x.example'),
  ('66666666-6666-4666-8666-000000000001', 'a1@x.example'), ('66666666-6666-4666-8666-000000000002', 'a2@x.example'), ('66666666-6666-4666-8666-000000000003', 'a3@x.example');
insert into app.staff_users (id, tenant_id, name, work_email) values
  ('44444444-4444-4444-8444-000000000001', '11111111-1111-4111-8111-000000000001', 'Director', 'dir@college.example'),
  ('44444444-4444-4444-8444-000000000002', '11111111-1111-4111-8111-000000000001', 'Admin', 'adm@college.example');
insert into app.memberships (tenant_id, staff_user_id, role_id) values
  ('11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000001', (select id from app.roles where code = 'DIR')),
  ('11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000002', (select id from app.roles where code = 'ADM'));
insert into app.programmes (id, tenant_id, name, name_hi, slug, level, summary, listed) values
  ('33333333-3333-4333-8333-000000000001', '11111111-1111-4111-8111-000000000001', 'BSc One', 'BSc One Hi', 'prog-one', 'UG', '{"en":"About","hi":"About hi"}', true);
select is(pg_temp.call('service_role', null, format($$ select api.svc_publish_consent_notice(%L::jsonb, %L::jsonb) ->> 'version' $$,
  pg_temp.body('EN', array['counselling_contact', 'marketing_email', 'marketing_sms']) || jsonb_build_object('parent', pg_temp.body('PEN', array['counselling_contact', 'contact_child_directly'])),
  pg_temp.body('HI', array['counselling_contact', 'marketing_email', 'marketing_sms']) || jsonb_build_object('parent', pg_temp.body('PHI', array['counselling_contact', 'contact_child_directly'])))), '1', 'the notice is published');
create temp table notices as select id, language, version from app.consent_notices;
grant select on notices to public;

-- F: an applicant who declared herself an adult. N: a real adult. M: a child of a verified parent.
-- F2: like F but on legal hold. A1 owns F, A2 owns N, A3 owns F2.
insert into app.account_holders (id, tenant_id, kind, name) values
  ('66666666-6666-4666-8666-000000000001', '11111111-1111-4111-8111-000000000001', 'self', 'Applicant One'),
  ('66666666-6666-4666-8666-000000000002', '11111111-1111-4111-8111-000000000001', 'self', 'Applicant Two'),
  ('66666666-6666-4666-8666-000000000003', '11111111-1111-4111-8111-000000000001', 'self', 'Applicant Three');
insert into app.leads (id, tenant_id, first_name, dob_declared, source, legal_hold) values
  ('77777777-7777-4777-8777-0000000000f1', '11111111-1111-4111-8111-000000000001', 'Fatima', (current_date - interval '25 years')::date, 'web_enquiry', false),
  ('77777777-7777-4777-8777-0000000000f2', '11111111-1111-4111-8111-000000000001', 'Fiona', (current_date - interval '25 years')::date, 'web_enquiry', true),
  ('77777777-7777-4777-8777-0000000000a1', '11111111-1111-4111-8111-000000000001', 'Nadia', (current_date - interval '25 years')::date, 'web_enquiry', false);
insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view, can_pay, consent_giver) values
  ('11111111-1111-4111-8111-000000000001', '66666666-6666-4666-8666-000000000001', '77777777-7777-4777-8777-0000000000f1', 'self', true, true, true, true),
  ('11111111-1111-4111-8111-000000000001', '66666666-6666-4666-8666-000000000003', '77777777-7777-4777-8777-0000000000f2', 'self', true, true, true, true),
  ('11111111-1111-4111-8111-000000000001', '66666666-6666-4666-8666-000000000002', '77777777-7777-4777-8777-0000000000a1', 'self', true, true, true, true);
insert into app.lead_contact (lead_id, tenant_id, phone_enc) values
  ('77777777-7777-4777-8777-0000000000f1', '11111111-1111-4111-8111-000000000001', decode('0102', 'hex')),
  ('77777777-7777-4777-8777-0000000000f2', '11111111-1111-4111-8111-000000000001', decode('0304', 'hex')),
  ('77777777-7777-4777-8777-0000000000a1', '11111111-1111-4111-8111-000000000001', decode('0506', 'hex'));
insert into app.guardians (tenant_id, lead_id, relation, phone_enc, email_enc) values
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-0000000000f1', 'mother', decode('0102', 'hex'), decode('0102', 'hex'));
-- The consent evidence of F, which must outlive her profile.
insert into app.consents (tenant_id, lead_id, purpose, given_at, notice_id, channel, given_by, given_by_relation)
  select '11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-0000000000f1', 'counselling_contact', now(), id, 'web_enquiry', '66666666-6666-4666-8666-000000000001', 'self' from notices where language = 'en';
select pg_temp.call('service_role', null, $$ select api.svc_parent_begin('55555555-5555-4555-8555-000000000001') ->> 'status' $$);
select pg_temp.call('service_role', null, $$ select api.svc_parent_verify('55555555-5555-4555-8555-000000000001', 'interim_declaration', null, 'Meera Rao', (current_date - interval '40 years')::date) ->> 'status' $$);
select is(pg_temp.call('service_role', null, $$ select api.svc_parent_create_child('55555555-5555-4555-8555-000000000001', '77777777-7777-4777-8777-0000000000b1', null, 'Mohan', 'Rao', 'Telangana',
  array['33333333-3333-4333-8333-000000000001']::uuid[], (current_date - interval '10 years')::date, 'parent', (select id from notices where language = 'en' order by version limit 1), array['counselling_contact'],
  'bidx-m', '98xxxxxx01', decode('0708', 'hex'), null, null, null, null) ->> 'status' $$), 'created', 'Mohan is a child of a verified parent');

-- ---- B (control). before anything is frozen, the Director sees all four ------------------------------------------------
select is(pg_temp.call('app_owner', '44444444-4444-4444-8444-000000000001', $$ select count(*)::text from app.leads $$, 'aal2'), '4', 'control: the Director sees four profiles');
select is(pg_temp.call('app_owner', '44444444-4444-4444-8444-000000000001', $$ select count(*)::text from app.lead_contact $$, 'aal2'), '4', 'control: and four contacts');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', $$ select count(*)::text from api.list_leads(100, 0) $$, 'aal2'), '4', 'control: the list has four');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', $$ select jsonb_array_length(api.export_leads_masked() -> 'rows')::text $$, 'aal2'), '4', 'control: the masked export has four');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', $$ select code from api.reveal('phone', '77777777-7777-4777-8777-0000000000f1', 'verifying the applicant on a call') $$, 'aal2'), 'ok', 'control: the Director can reveal the contact of Fatima');

-- ---- A. the freeze ------------------------------------------------------------------------------------------------
select is(pg_temp.call('anon', null, $$ select api.svc_record_verified_dob('77777777-7777-4777-8777-0000000000f1', (current_date - interval '16 years')::date, current_date) ->> 'status' $$), 'error:42501', 'a visitor cannot record a verified date of birth');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', $$ select api.svc_record_verified_dob('77777777-7777-4777-8777-0000000000f1', (current_date - interval '16 years')::date, current_date) ->> 'status' $$, 'aal2'), 'error:42501', 'nor can staff: only the server, holding a verified document');
select is(pg_temp.call('service_role', null, $$ select api.svc_record_verified_dob('77777777-7777-4777-8777-0000000000f1', null, current_date) ->> 'status' $$), 'error:22023', 'a verified date needs a date');
select is(pg_temp.call('service_role', null, $$ select api.svc_record_verified_dob('77777777-7777-4777-8777-0000000000f1', current_date + 1, current_date) ->> 'status' $$), 'error:22023', 'not one in the future');
select is(pg_temp.call('service_role', null, $$ select api.svc_record_verified_dob(gen_random_uuid(), (current_date - interval '16 years')::date, current_date) ->> 'status' $$), 'not_found', 'an unknown profile is not found');
select is(pg_temp.call('service_role', null, $$ select api.svc_record_verified_dob('77777777-7777-4777-8777-0000000000a1', (current_date - interval '26 years')::date, current_date) ->> 'status' $$), 'recorded', 'a verified date that agrees she is an adult is only recorded');
select is((select (frozen_at is null)::text || ':' || (dob_verified = (current_date - interval '26 years')::date)::text || ':' || erasure_state from app.leads where first_name = 'Nadia'), 'true:true:none', 'Nadia is not frozen');
select is(pg_temp.call('service_role', null, $$ select api.svc_record_verified_dob('77777777-7777-4777-8777-0000000000b1', (current_date - interval '10 years')::date, current_date) ->> 'status' $$), 'recorded', 'a verified date under 18 on a profile a parent owns is only recorded');
select is((select (frozen_at is null)::text || ':' || erasure_state from app.leads where first_name = 'Mohan'), 'true:none', 'Mohan is not frozen: his parent owns him');
select is(pg_temp.call('service_role', null, $$ select api.svc_record_verified_dob('77777777-7777-4777-8777-0000000000f1', (current_date - interval '16 years')::date, current_date) ->> 'status' $$), 'frozen', 'a verified date of 16 on a profile with no parent freezes it');
select is((select (frozen_at is not null)::text || ':' || (erase_after = current_date + 15)::text || ':' || erasure_state || ':' || (dob_verified = (current_date - interval '16 years')::date)::text from app.leads where first_name = 'Fatima'), 'true:true:restricted:true', 'frozen, restricted, erasure set 15 days out, the date recorded');
select is((select (phone_enc is not null)::text || ':' || (email_enc is not null)::text from app.guardians where lead_id = '77777777-7777-4777-8777-0000000000f1'), 'true:true', 'a freeze is not a restriction: the guardian contact stays, for a parent who may still claim the profile');
select is(pg_temp.call('service_role', null, $$ select api.svc_record_verified_dob('77777777-7777-4777-8777-0000000000f1', (current_date - interval '16 years')::date, current_date + 5) ->> 'status' $$), 'frozen', 'a second verified date does not extend the 15 days');
select is((select (erase_after = current_date + 15)::text from app.leads where first_name = 'Fatima'), 'true', 'the erasure date stands');
select is(pg_temp.call('service_role', null, $$ select api.svc_record_verified_dob('77777777-7777-4777-8777-0000000000f2', (current_date - interval '15 years')::date, current_date) ->> 'status' $$), 'frozen', 'Fiona, on legal hold, is frozen too');

-- ---- B. hidden from staff ------------------------------------------------------------------------------------------
select is(pg_temp.call('app_owner', '44444444-4444-4444-8444-000000000001', $$ select count(*)::text from app.leads $$, 'aal2'), '2', 'the Director now sees two profiles: the two frozen ones are gone');
select is(pg_temp.call('app_owner', '44444444-4444-4444-8444-000000000001', $$ select count(*)::text from app.leads where id = '77777777-7777-4777-8777-0000000000f1' $$, 'aal2'), '0', 'asking for Fatima by id finds nothing');
select is(pg_temp.call('app_owner', '44444444-4444-4444-8444-000000000001', $$ select count(*)::text from app.lead_contact $$, 'aal2'), '2', 'her contact is hidden with her');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', $$ select count(*)::text from api.list_leads(100, 0) $$, 'aal2'), '2', 'the lead list leaves her out');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', $$ select jsonb_array_length(api.export_leads_masked() -> 'rows')::text $$, 'aal2'), '2', 'the export leaves her out');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', $$ select code from api.reveal('phone', '77777777-7777-4777-8777-0000000000f1', 'verifying the applicant on a call') $$, 'aal2'), 'no_access', 'her number cannot be revealed, even to the Director with a reason');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000002', $$ select code from api.reveal('phone', '77777777-7777-4777-8777-0000000000f1', 'verifying the applicant on a call') $$, 'aal2'), 'no_access', 'nor to an administrator');
select is(pg_temp.call('app_owner', '44444444-4444-4444-8444-000000000001', $$ with u as (update app.leads set first_name = 'X' where id = '77777777-7777-4777-8777-0000000000f1' returning 1) select count(*)::text from u $$, 'aal2'), '0', 'and staff cannot write to it either');
select is((select count(*) from (select 1 from app.leads where first_name = 'Fatima') x), 1::bigint, 'she is still there for the job that erases her');
select is(pg_temp.call('authenticated', '66666666-6666-4666-8666-000000000001', $$ select (api.my_enquiry() -> 'frozen' ->> 'erase_on')::date = current_date + 15 $$), 'true', 'her own account page still shows her profile, with the day it will be erased');
select is(pg_temp.call('authenticated', '66666666-6666-4666-8666-000000000001', $$ select (api.my_profiles() -> 'profiles' -> 0 -> 'frozen' ->> 'erase_on')::date = current_date + 15 $$), 'true', 'and so does the switcher');
select is(app.outreach_allowed('77777777-7777-4777-8777-0000000000f1', 'counselling_contact')::text, 'false', 'nothing may be sent to a frozen profile');

-- ---- C. the daily erasure ----------------------------------------------------------------------------------------------
select is(pg_temp.call('anon', null, $$ select api.svc_erase_frozen(current_date + 15) ->> 'erased' $$), 'error:42501', 'a visitor cannot erase');
select is(pg_temp.call('service_role', null, $$ select api.svc_erase_frozen(null) ->> 'erased' $$), 'error:22023', 'the job names the day');
select is(pg_temp.call('service_role', null, $$ select api.svc_erase_frozen(current_date + 14) ->> 'erased' $$), '0', 'on day 14 nothing is erased');
select is((select count(*) from app.leads where first_name = 'Fatima'), 1::bigint, 'she is still there');
select is(pg_temp.call('service_role', null, $$ select api.svc_erase_frozen(current_date + 15) ->> 'erased' $$), '1', 'on day 15 the profile is erased');
select is((select count(*) from app.leads where first_name = 'Fatima'), 0::bigint, 'Fatima is gone');
select is((select count(*) from app.lead_contact where lead_id = '77777777-7777-4777-8777-0000000000f1'), 0::bigint, 'her contact is gone');
select is((select count(*) from app.account_profile_links where lead_id = '77777777-7777-4777-8777-0000000000f1'), 0::bigint, 'and her link');
select is((select (deleted_at is not null)::text from app.account_holders where id = '66666666-6666-4666-8666-000000000001'), 'true', 'her account is closed');
select is((select count(*) from app.consents where lead_id = '77777777-7777-4777-8777-0000000000f1'), 1::bigint, 'the consent evidence outlives her profile');
select is((select count(*) from app.leads where first_name = 'Fiona'), 1::bigint, 'Fiona, on legal hold, is not erased');
select is((select count(*) from app.leads where first_name in ('Nadia', 'Mohan')), 2::bigint, 'nor is anyone who was not frozen');
select is(pg_temp.call('service_role', null, $$ select api.svc_erase_frozen(current_date + 15) ->> 'erased' $$), '0', 'running it again erases nothing more');
select is((select count(*) from app.audit_log where table_name = 'leads' and action = 'delete'), 1::bigint, 'the erasure is an audit row');
select is((select count(*) from app.audit_log a where a::text ~* '(fatima|fiona|nadia|mohan)'), 0::bigint, 'and no audit row carries a name');

-- ---- D. what may be sent -------------------------------------------------------------------------------------------------
-- One profile per row. consent: m = marketing_email given, c = counselling_contact given, w = marketing withdrawn after, s = marketing superseded.
create temp table tt (name text, dob date, flags text, consent text, id uuid default gen_random_uuid());
insert into tt (name, dob, flags, consent) values
  ('adult_ok', (current_date - interval '30 years')::date, '', 'mc'),
  ('adult_none', (current_date - interval '30 years')::date, '', ''),
  ('adult_withdrawn', (current_date - interval '30 years')::date, '', 'mcw'),
  ('adult_superseded', (current_date - interval '30 years')::date, '', 'mcs'),
  ('adult_blocked', (current_date - interval '30 years')::date, 'b', 'mc'),
  ('adult_deleted', (current_date - interval '30 years')::date, 'd', 'mc'),
  ('adult_restricted', (current_date - interval '30 years')::date, 'r', 'mc'),
  ('adult_frozen', (current_date - interval '30 years')::date, 'f', 'mc'),
  ('adult_case', (current_date - interval '30 years')::date, 'k', 'mc'),
  ('minor_with_row', (current_date - interval '12 years')::date, '', 'mc'),
  ('turns_in_5', (current_date - interval '18 years' + interval '5 days')::date, '', 'mc');
insert into app.leads (id, tenant_id, first_name, dob_declared, source, marketing_blocked, deleted_at, erasure_state, frozen_at, restricted_at)
  select id, '11111111-1111-4111-8111-000000000001', name, dob, 'staff', flags like '%b%', case when flags like '%d%' then now() end, case when flags like '%r%' then 'restricted' else 'none' end, case when flags like '%f%' then now() end, case when flags like '%r%' then now() end from tt;
insert into app.consents (tenant_id, lead_id, purpose, given_at, notice_id, channel)
  select '11111111-1111-4111-8111-000000000001', t.id, p.purpose, now(), (select id from notices where language = 'en' order by version limit 1), 'staff'
  from tt t cross join (values ('marketing_email', 'm'), ('counselling_contact', 'c')) p (purpose, flag) where t.consent like '%' || p.flag || '%';
insert into app.consents (tenant_id, lead_id, purpose, withdrawn_at, notice_id, channel)
  select '11111111-1111-4111-8111-000000000001', t.id, 'marketing_email', now(), (select id from notices where language = 'en' order by version limit 1), 'staff' from tt t where t.consent like '%w%';
insert into app.consent_supersessions (consent_id, tenant_id, lead_id)
  select c.id, c.tenant_id, c.lead_id from app.consents c join tt t on t.id = c.lead_id where t.consent like '%s%' and c.purpose = 'marketing_email';
insert into auth.users (id, email) values ('55555555-5555-4555-8555-000000000009', 'case@x.example');
insert into app.account_holders (id, tenant_id, kind, name) values ('55555555-5555-4555-8555-000000000009', '11111111-1111-4111-8111-000000000001', 'parent', 'Case parent');
insert into app.handover_cases (tenant_id, lead_id, parent_account_id, opened_on, window_ends_on)
  select '11111111-1111-4111-8111-000000000001', id, '55555555-5555-4555-8555-000000000009', current_date, current_date + 30 from tt where flags like '%k%';

create function pg_temp.out(p_name text, p_purpose text, p_off int default 0) returns boolean language sql as $fn$
  select app.outreach_allowed((select id from tt where name = p_name), p_purpose, current_date + p_off)
$fn$;
grant execute on function pg_temp.out(text, text, int) to public;
select is(pg_temp.out('adult_ok', 'marketing_email'), true, 'an adult with a consent in force: allowed');
select is(pg_temp.out('adult_ok', 'marketing_sms'), false, 'but not for a purpose they did not choose');
select is(pg_temp.out('adult_none', 'marketing_email'), false, 'no consent, no send');
select is(pg_temp.out('adult_none', 'counselling_contact'), false, 'not even the counselling contact');
select is(pg_temp.out('adult_withdrawn', 'marketing_email'), false, 'a withdrawn consent stops the send');
select is(pg_temp.out('adult_withdrawn', 'counselling_contact'), true, 'and only that purpose');
select is(pg_temp.out('adult_superseded', 'marketing_email'), false, 'a superseded consent is not in force');
select is(pg_temp.out('adult_superseded', 'counselling_contact'), true, 'one that was not retired is');
select is(pg_temp.out('adult_blocked', 'marketing_email'), false, 'a profile blocked for marketing is not sent marketing');
select is(pg_temp.out('adult_blocked', 'counselling_contact'), true, 'but can be called');
select is(pg_temp.out('adult_deleted', 'counselling_contact'), false, 'a deleted profile receives nothing');
select is(pg_temp.out('adult_restricted', 'counselling_contact'), false, 'a profile under restriction of processing receives nothing');
select is(pg_temp.out('adult_frozen', 'counselling_contact'), false, 'a frozen profile receives nothing');
select is(pg_temp.out('adult_case', 'marketing_email'), false, 'an open turning-18 claim pauses the optional purposes');
select is(pg_temp.out('adult_case', 'counselling_contact'), true, 'and the counselling contact continues');
select is(pg_temp.out('minor_with_row', 'marketing_email'), false, 'a minor is never sent marketing, even with a marketing row in the ledger');
select is(pg_temp.out('minor_with_row', 'counselling_contact'), true, 'but the counselling contact their parent allowed is fine');
select is(pg_temp.out('turns_in_5', 'marketing_email'), false, 'a child who turns 18 in 5 days is not sent marketing today');
select is(pg_temp.out('turns_in_5', 'marketing_email', 5), true, 'and is on the day');
select is(app.outreach_allowed(gen_random_uuid(), 'counselling_contact'), false, 'an unknown profile receives nothing');

select * from finish();
rollback;
