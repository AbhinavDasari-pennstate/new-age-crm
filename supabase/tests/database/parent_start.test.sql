-- R1-M7: the parent start, from the share link to the child's profile, and the completion KPI.
--   A. the link: a row of nothing but a random id, written when a parent asks for a code.
--   B. the parent's account, and who may not become one.
--   C. verification: the method of the day, the sign-off reference copied from Setup, never from the caller.
--   D. every refusal of the child step writes nothing.
--   E. the child step: profile, contact, owner link and the parent's consent exist together, with the verification on them.
--   F. the guard: no profile of the parent path commits without a verified owner and a verified consent.
--   G. the completion KPI on a fixture with a known answer.
--   H. a new notice, a notice without parent wording, a parent with ten children, and a path that closes after the fact.
begin;
select plan(87);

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

-- A notice for adults and the section for parents, in both languages, published through the service function.
create function pg_temp.publish(p_with_parent boolean) returns text language sql as $fn$
  select pg_temp.call('service_role', null, format($$ select api.svc_publish_consent_notice(%L::jsonb, %L::jsonb) ->> 'version' $$,
    pg_temp.body('EN', array['counselling_contact', 'marketing_email']) || case when p_with_parent then jsonb_build_object('parent', pg_temp.body('PEN', array['counselling_contact', 'contact_child_directly'])) else '{}'::jsonb end,
    pg_temp.body('HI', array['counselling_contact', 'marketing_email']) || case when p_with_parent then jsonb_build_object('parent', pg_temp.body('PHI', array['counselling_contact', 'contact_child_directly'])) else '{}'::jsonb end))
$fn$;

insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id, parent_path_signoff_ref) values (true, '11111111-1111-4111-8111-000000000001', 'LAW-1');
insert into auth.users (id, email) values
  ('44444444-4444-4444-8444-000000000001', 'adm@college.example'), ('44444444-4444-4444-8444-000000000002', 'dir@college.example'), ('44444444-4444-4444-8444-000000000003', 'cns@college.example'),
  ('55555555-5555-4555-8555-000000000001', 'p1@x.example'), ('55555555-5555-4555-8555-000000000002', 'p2@x.example'), ('55555555-5555-4555-8555-000000000003', 'p3@x.example'),
  ('55555555-5555-4555-8555-000000000004', 'p4@x.example'), ('55555555-5555-4555-8555-000000000005', 'p5@x.example');
insert into app.staff_users (id, tenant_id, name, work_email) values
  ('44444444-4444-4444-8444-000000000001', '11111111-1111-4111-8111-000000000001', 'Admin', 'adm@college.example'),
  ('44444444-4444-4444-8444-000000000002', '11111111-1111-4111-8111-000000000001', 'Director', 'dir@college.example'),
  ('44444444-4444-4444-8444-000000000003', '11111111-1111-4111-8111-000000000001', 'Counsellor', 'cns@college.example');
insert into app.memberships (tenant_id, staff_user_id, role_id) values
  ('11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000001', (select id from app.roles where code = 'ADM')),
  ('11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000002', (select id from app.roles where code = 'DIR')),
  ('11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000003', (select id from app.roles where code = 'CNS'));
insert into app.programmes (id, tenant_id, name, name_hi, slug, level, summary, listed) values
  ('33333333-3333-4333-8333-000000000001', '11111111-1111-4111-8111-000000000001', 'BSc One', 'BSc One Hi', 'prog-one', 'UG', '{"en":"About","hi":"About hi"}', true),
  ('33333333-3333-4333-8333-000000000002', '11111111-1111-4111-8111-000000000001', 'BSc Two', 'BSc Two Hi', 'prog-two', 'UG', '{"en":"About","hi":"About hi"}', true),
  ('33333333-3333-4333-8333-000000000003', '11111111-1111-4111-8111-000000000001', 'BSc Hidden', null, 'prog-hidden', 'UG', '{}', false);
-- P2 is an adult applicant's account and P3 a parent who never got verified.
insert into app.account_holders (id, tenant_id, kind, name) values
  ('55555555-5555-4555-8555-000000000002', '11111111-1111-4111-8111-000000000001', 'self', 'Applicant'),
  ('55555555-5555-4555-8555-000000000003', '11111111-1111-4111-8111-000000000001', 'parent', 'Unverified');

select is(pg_temp.publish(true), '1', 'a notice with the parent wording is published');
create temp table notices as select id, language, version from app.consent_notices;
grant select on notices to public;

-- Shorthands. create_child returns the status; the child is Zebra unless named.
create function pg_temp.child(
  p_user text, p_lead uuid, p_link text, p_first text, p_dob date, p_purposes text[], p_relation text default 'parent', p_programmes uuid[] default array['33333333-3333-4333-8333-000000000001']::uuid[],
  p_alt boolean default null, p_notice uuid default null, p_phone text default 'bidx-family', p_email text default null
) returns text language plpgsql as $fn$
declare v_alt boolean := coalesce(p_alt, 'contact_child_directly' = any (p_purposes));
begin
  return pg_temp.call('service_role', null, format(
    $$ select api.svc_parent_create_child(%L::uuid, %L::uuid, %L, %L, 'Rao', 'Telangana', %L::uuid[], %L::date, %L, coalesce(%L::uuid, (select id from notices where language = 'en' order by version limit 1)), %L::text[],
         %L, case when %L is null then null else '98xxxxxx01' end, case when %L is null then null else decode('0a0b', 'hex') end,
         %L, case when %L is null then null else 'a***@x***.example' end, case when %L is null then null else decode('0c0d', 'hex') end, case when %L then decode('0e0f', 'hex') else null end) ->> 'status' $$,
    p_user, p_lead, p_link, p_first, p_programmes, p_dob, p_relation, p_notice, p_purposes, p_phone, p_phone, p_phone, p_email, p_email, p_email, v_alt));
end $fn$;
create function pg_temp.dob(p_years int) returns date language sql as $fn$ select (current_date - make_interval(years => p_years) - interval '30 days')::date $fn$;
grant execute on function pg_temp.child(text, uuid, text, text, date, text[], text, uuid[], boolean, uuid, text, text), pg_temp.dob(int), pg_temp.publish(boolean), pg_temp.call(text, uuid, text, text), pg_temp.body(text, text[]) to public;

-- ---- A. the link -------------------------------------------------------------------------------------------------
select is(pg_temp.call('service_role', null, $$ select api.svc_parent_link_open('not-a-ref', null) ->> 'status' $$), 'error:22023', 'a link reference is 16 hexadecimal characters');
select is(pg_temp.call('anon', null, $$ select api.svc_parent_link_open('0123456789abcdef', null) ->> 'status' $$), 'error:42501', 'a visitor cannot write a link row: only the server can');
select is(pg_temp.call('service_role', null, $$ select api.svc_parent_link_open('1111111111111111', 'prog-one') ->> 'status' $$), 'opened', 'a link opens');
select is(pg_temp.call('service_role', null, $$ select api.svc_parent_link_open('1111111111111111', 'prog-two') ->> 'status' $$), 'opened', 'opening it again is the same link');
select is((select count(*) from app.parent_starts), 1::bigint, 'one row for one link');
select is((select programme_hint from app.parent_starts), 'prog-one', 'the first hint stays');
select is(pg_temp.call('service_role', null, $$ select api.svc_parent_link_open('2222222222222222', 'prog-hidden') ->> 'status' $$), 'opened', 'a link naming an unlisted programme opens');
select is((select programme_hint from app.parent_starts where link_ref = '2222222222222222'), null, 'and keeps no hint');
select pg_temp.call('service_role', null, $$ select api.svc_parent_link_open('3333333333333333', null) ->> 'status' $$);
select pg_temp.call('service_role', null, $$ select api.svc_parent_link_open('4444444444444444', 'no-such') ->> 'status' $$);
select pg_temp.call('service_role', null, $$ select api.svc_parent_link_open('5555555555555555', null) ->> 'status' $$);
select is(
  (select string_agg(column_name, ',' order by ordinal_position) from information_schema.columns where table_schema = 'app' and table_name = 'parent_starts'),
  'id,tenant_id,link_ref,programme_hint,opened_at,completed_at,created_at,updated_at', 'the row holds a random id, the programme hint and two times: nothing about anyone (P1)');

-- ---- B. the parent's account -------------------------------------------------------------------------------------
select is(pg_temp.call('service_role', null, $$ select api.svc_parent_begin(null) ->> 'status' $$), 'error:22023', 'a parent account needs a user');
select is(pg_temp.call('service_role', null, $$ select api.svc_parent_begin('99999999-9999-4999-8999-999999999999') ->> 'status' $$), 'error:22023', 'a user that does not exist is a bug in the caller');
select is(pg_temp.call('service_role', null, $$ select api.svc_parent_begin('44444444-4444-4444-8444-000000000003') ->> 'status' $$), 'taken', 'a staff member cannot become a parent');
select is(pg_temp.call('service_role', null, $$ select api.svc_parent_begin('55555555-5555-4555-8555-000000000002') ->> 'status' $$), 'taken', 'nor can an applicant''s account');
select is(pg_temp.call('anon', null, $$ select api.svc_parent_begin('55555555-5555-4555-8555-000000000001') ->> 'status' $$), 'error:42501', 'a visitor cannot make a parent account');
select is(pg_temp.call('service_role', null, $$ select api.svc_parent_begin('55555555-5555-4555-8555-000000000001') ->> 'status' || ':' || (api.svc_parent_begin('55555555-5555-4555-8555-000000000001') ->> 'verified') $$), 'ready:false', 'a new parent account is ready and not verified, and asking twice is the same');
select is((select count(*) from app.account_holders where kind = 'parent' and id = '55555555-5555-4555-8555-000000000001'), 1::bigint, 'one account');

-- ---- C. verification ---------------------------------------------------------------------------------------------
select is(pg_temp.child('55555555-5555-4555-8555-000000000001', gen_random_uuid(), null, 'Zebra', pg_temp.dob(10), array['counselling_contact']), 'not_verified', 'an unverified parent cannot add a child');
select is(pg_temp.child('55555555-5555-4555-8555-000000000003', gen_random_uuid(), null, 'Zebra', pg_temp.dob(10), array['counselling_contact']), 'not_verified', 'nor can a parent account that never began verification');
select is(pg_temp.call('service_role', null, $$ select api.svc_parent_verify('55555555-5555-4555-8555-000000000001', 'digilocker', 'tok-1', 'Meera Rao', (current_date - interval '40 years')::date) ->> 'status' $$), 'method_unavailable', 'DigiLocker is not the method while no approval is recorded');
select is(pg_temp.call('service_role', null, $$ select api.svc_parent_verify('55555555-5555-4555-8555-000000000001', 'interim_declaration', null, 'Meera Rao', (current_date - interval '16 years')::date) ->> 'status' $$), 'not_adult', 'a parent under 18 is not verified');
select is(pg_temp.call('service_role', null, $$ select api.svc_parent_verify('55555555-5555-4555-8555-000000000002', 'interim_declaration', null, 'Applicant', (current_date - interval '40 years')::date) ->> 'status' $$), 'not_ready', 'an account that is not a parent account is not verified as one');
select is(pg_temp.call('service_role', null, $$ select api.svc_parent_verify('55555555-5555-4555-8555-000000000001', 'interim_declaration', null, '  ', (current_date - interval '40 years')::date) ->> 'status' $$), 'error:22023', 'a verification needs the parent''s name');
select is((select count(*) from app.account_holders where id = '55555555-5555-4555-8555-000000000001' and interim_verified_at is not null), 0::bigint, 'none of that verified anyone');
select is(pg_temp.call('service_role', null, $$ select api.svc_parent_verify('55555555-5555-4555-8555-000000000001', 'interim_declaration', 'attacker-ref', 'Meera Rao', (current_date - interval '40 years')::date) ->> 'status' $$), 'verified', 'the interim declaration verifies the parent');
select is((select interim_ref from app.account_holders where id = '55555555-5555-4555-8555-000000000001'), 'LAW-1', 'it is recorded under the sign-off reference from Setup, not the one the caller sent');
select is((select digilocker_ref from app.account_holders where id = '55555555-5555-4555-8555-000000000001'), null, 'and no DigiLocker token');
create temp table verified_at as select interim_verified_at as at from app.account_holders where id = '55555555-5555-4555-8555-000000000001';
select is(pg_temp.call('service_role', null, $$ select api.svc_parent_verify('55555555-5555-4555-8555-000000000001', 'interim_declaration', null, 'Meera Rao', (current_date - interval '40 years')::date) ->> 'status' $$), 'verified', 'verifying again is harmless');
select is((select interim_verified_at from app.account_holders where id = '55555555-5555-4555-8555-000000000001'), (select at from verified_at), 'and does not move the time');
select is((select count(*) from app.audit_log a where a::text like '%Meera%'), 0::bigint, 'no audit row carries the parent''s name');
select pg_temp.call('service_role', null, $$ select api.svc_parent_begin('55555555-5555-4555-8555-000000000004') ->> 'status' $$);
select pg_temp.call('service_role', null, $$ select api.svc_parent_verify('55555555-5555-4555-8555-000000000004', 'interim_declaration', null, 'Second Parent', (current_date - interval '45 years')::date) ->> 'status' $$);
select is((select count(*) from app.account_holders where kind = 'parent' and interim_verified_at is not null), 2::bigint, 'two verified parents so far');

-- ---- D. every refusal writes nothing -----------------------------------------------------------------------------
select is(pg_temp.child('55555555-5555-4555-8555-000000000001', gen_random_uuid(), null, 'Zebra', pg_temp.dob(20), array['counselling_contact']), 'child_is_adult', 'a child who is already 18 is the adult path''s');
select is(pg_temp.child('55555555-5555-4555-8555-000000000001', gen_random_uuid(), null, 'Zebra', pg_temp.dob(10), array['counselling_contact'], 'uncle'), 'error:22023', 'the relation is a parent or a legal guardian');
select is(pg_temp.child('55555555-5555-4555-8555-000000000001', gen_random_uuid(), null, 'Zebra', pg_temp.dob(10), array['contact_child_directly']), 'counselling_required', 'the counselling contact is required');
select is(pg_temp.child('55555555-5555-4555-8555-000000000001', gen_random_uuid(), null, 'Zebra', pg_temp.dob(10), array['counselling_contact', 'marketing_email']), 'error:22023', 'marketing is not a purpose a parent can give for a child');
select is(pg_temp.child('55555555-5555-4555-8555-000000000001', gen_random_uuid(), null, 'Zebra', pg_temp.dob(10), array['counselling_contact'], 'parent', array['33333333-3333-4333-8333-000000000001']::uuid[], true), 'error:22023', 'the child''s own number needs the consent to use it');
select is(pg_temp.child('55555555-5555-4555-8555-000000000001', gen_random_uuid(), null, 'Zebra', pg_temp.dob(10), array['counselling_contact', 'contact_child_directly'], 'parent', array['33333333-3333-4333-8333-000000000001']::uuid[], false), 'error:22023', 'and the consent needs the number');
select is(pg_temp.child('55555555-5555-4555-8555-000000000001', gen_random_uuid(), null, 'Zebra', pg_temp.dob(10), array['counselling_contact'], 'parent', array['33333333-3333-4333-8333-000000000003']::uuid[]), 'programme_unavailable', 'an unlisted programme is refused');
select is(pg_temp.child('55555555-5555-4555-8555-000000000001', gen_random_uuid(), null, 'Zebra', pg_temp.dob(10), array['counselling_contact'], 'parent', array['33333333-3333-4333-8333-000000000001', '33333333-3333-4333-8333-000000000002', '33333333-3333-4333-8333-000000000001', '33333333-3333-4333-8333-000000000002']::uuid[]), 'programme_unavailable', 'more than three programmes are refused');
select is(pg_temp.child('55555555-5555-4555-8555-000000000001', gen_random_uuid(), null, 'Zebra', pg_temp.dob(10), array['counselling_contact'], 'parent', array['33333333-3333-4333-8333-000000000001']::uuid[], null, null, null, null), 'error:22023', 'a profile needs a family contact');
select is(pg_temp.child('55555555-5555-4555-8555-000000000001', gen_random_uuid(), null, 'Zebra', pg_temp.dob(10), array['counselling_contact'], 'parent', array['33333333-3333-4333-8333-000000000001']::uuid[], null, null, 'bidx-family', 'bidx-mail'), 'error:22023', 'and exactly one');
select is(pg_temp.child('55555555-5555-4555-8555-000000000001', gen_random_uuid(), null, 'Zebra', pg_temp.dob(10), array['counselling_contact'], 'parent', array['33333333-3333-4333-8333-000000000001']::uuid[], null, gen_random_uuid()), 'error:22023', 'an unknown notice is a bug in the caller');
select is(pg_temp.child('55555555-5555-4555-8555-000000000005', gen_random_uuid(), null, 'Zebra', pg_temp.dob(10), array['counselling_contact']), 'not_verified', 'a user with no parent account is not a parent');
select is((select (select count(*) from app.leads) + (select count(*) from app.consents) + (select count(*) from app.account_profile_links) + (select count(*) from app.lead_contact)), 0::bigint, 'every refusal wrote nothing: no profile, no contact, no link, no consent');

-- ---- E. the child step -------------------------------------------------------------------------------------------
select is(pg_temp.child('55555555-5555-4555-8555-000000000001', '77777777-7777-4777-8777-000000000001', '1111111111111111', 'Zebra', pg_temp.dob(10), array['counselling_contact', 'contact_child_directly']), 'created', 'a verified parent adds a child');
select is((select source || ':' || marketing_blocked || ':' || (verified_at is not null) || ':' || stage || ':' || coalesce(dob_verified::text, '-') from app.leads where id = '77777777-7777-4777-8777-000000000001'), 'parent_start:true:true:new:-', 'the profile is of the parent path, closed to marketing, with no verified date of birth yet');
select is((select enquiry_ref ~ '^NA-[0-9]{2}-[0-9]{6}$' from app.leads where id = '77777777-7777-4777-8777-000000000001'), true, 'and has its enquiry reference');
select is((select (phone_enc is not null) || ':' || (alt_phone_enc is not null) from app.lead_contact where lead_id = '77777777-7777-4777-8777-000000000001'), 'true:true', 'the family contact and the child''s own number are stored as ciphertext');
select is((select relation || ':' || owner || ':' || can_view || ':' || can_pay || ':' || consent_giver from app.account_profile_links where lead_id = '77777777-7777-4777-8777-000000000001' and account_holder_id = '55555555-5555-4555-8555-000000000001'), 'parent:true:true:true:true', 'the parent owns it');
select is((select count(*) from app.consents where lead_id = '77777777-7777-4777-8777-000000000001' and channel = 'parent_start' and given_by = '55555555-5555-4555-8555-000000000001' and given_by_relation = 'parent'
           and verification_method = 'interim_declaration' and verification_ref = 'LAW-1' and verified_at is not null and given_at is not null), 2::bigint, 'two consent rows by the parent, each carrying the method, the reference and the time of the verification');
select is((select string_agg(purpose, ',' order by purpose) from app.consents where lead_id = '77777777-7777-4777-8777-000000000001'), 'contact_child_directly,counselling_contact', 'exactly the purposes ticked');
select is((select completed_at is not null from app.parent_starts where link_ref = '1111111111111111'), true, 'the link is completed');
create temp table first_done as select completed_at as at from app.parent_starts where link_ref = '1111111111111111';
select is(pg_temp.child('55555555-5555-4555-8555-000000000001', '77777777-7777-4777-8777-000000000002', '1111111111111111', 'Yak', pg_temp.dob(8), array['counselling_contact']), 'created', 'the same link adds a second child');
select is((select completed_at from app.parent_starts where link_ref = '1111111111111111'), (select at from first_done), 'the link keeps its first completion time');
select is(pg_temp.child('55555555-5555-4555-8555-000000000001', gen_random_uuid(), null, 'ZEBRA', pg_temp.dob(10), array['counselling_contact']), 'already_added', 'the same child twice is one profile');
select is(pg_temp.child('55555555-5555-4555-8555-000000000001', '77777777-7777-4777-8777-000000000003', '2222222222222222', 'Xerus', pg_temp.dob(6), array['counselling_contact']), 'created', 'a third child through another link');
select is(pg_temp.child('55555555-5555-4555-8555-000000000001', '77777777-7777-4777-8777-000000000004', '3333333333333333', 'Wombat', pg_temp.dob(15), array['counselling_contact'], 'legal_guardian'), 'created', 'a legal guardian adds a child');
select is((select relation from app.account_profile_links where lead_id = '77777777-7777-4777-8777-000000000004'), 'legal_guardian', 'under that relation');
select is((select count(*) from app.account_profile_links where account_holder_id = '55555555-5555-4555-8555-000000000001' and owner), 4::bigint, 'one verified parent owns several profiles');
select is((select alt_phone_enc is null from app.lead_contact where lead_id = '77777777-7777-4777-8777-000000000002'), true, 'a child with no number consented keeps none');
select is((select count(*) from app.audit_log a where a::text ilike '%zebra%' or a::text like '%bidx-family%'), 0::bigint, 'no audit row carries a child''s name or a contact');

-- ---- F. the guard ------------------------------------------------------------------------------------------------
create function pg_temp.probe(p_variant text) returns text language plpgsql as $fn$
declare v_lead uuid := gen_random_uuid();
begin
  insert into app.leads (id, tenant_id, first_name, dob_declared, source)
  values (v_lead, '11111111-1111-4111-8111-000000000001', 'Probe', case when p_variant = 'adult' then (current_date - interval '30 years')::date else (current_date - interval '10 years')::date end, 'parent_start');
  if p_variant <> 'consent_no_link' and p_variant <> 'lead_only' then
    insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view, can_pay, consent_giver)
    values ('11111111-1111-4111-8111-000000000001', case when p_variant = 'unverified_owner' then '55555555-5555-4555-8555-000000000003'::uuid else '55555555-5555-4555-8555-000000000001'::uuid end, v_lead, 'parent', true, true, true, true);
  end if;
  if p_variant in ('full', 'consent_no_link', 'adult', 'other_parent_consent') then
    insert into app.consents (tenant_id, lead_id, purpose, given_at, notice_id, channel, given_by, given_by_relation, verification_method, verification_ref, verified_at)
    values ('11111111-1111-4111-8111-000000000001', v_lead, 'counselling_contact', now(), (select id from notices where language = 'en' order by version limit 1), 'parent_start',
            case when p_variant = 'other_parent_consent' then '55555555-5555-4555-8555-000000000004'::uuid else '55555555-5555-4555-8555-000000000001'::uuid end, 'parent', 'interim_declaration', 'LAW-1', now());
  end if;
  set constraints all immediate;
  raise exception 'probe is fine' using errcode = 'ZZ001';
exception when sqlstate 'ZZ001' then return 'ok'; when others then return sqlstate;
end $fn$;
select is(pg_temp.probe('full'), 'ok', 'control: a profile with a verified owner and the parent''s consent commits');
select is(pg_temp.probe('lead_only'), '23514', 'a profile of the parent path with no owner and no consent cannot commit');
select is(pg_temp.probe('link_no_consent'), '23514', 'an owner without a consent cannot commit');
select is(pg_temp.probe('consent_no_link'), '23514', 'a consent without an owner cannot commit');
select is(pg_temp.probe('other_parent_consent'), '23514', 'a consent by someone other than the owner does not count');
select is(pg_temp.probe('unverified_owner'), '23514', 'an unverified parent cannot own it');
select is(pg_temp.probe('adult'), '23514', 'nor can an adult''s profile be made through the parent path');

-- ---- G. the completion KPI ---------------------------------------------------------------------------------------
-- Five links opened. Three completed (1111 gave two profiles, 2222 and 3333 one each): four profiles. Hours from the link to
-- the consent: 2, 6 and 4, so the median is 4.
update app.parent_starts set opened_at = completed_at - interval '2 hours' where link_ref = '1111111111111111';
update app.parent_starts set opened_at = completed_at - interval '6 hours' where link_ref = '2222222222222222';
update app.parent_starts set opened_at = completed_at - interval '4 hours' where link_ref = '3333333333333333';
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000002', $$ select (api.parent_start_kpi(current_date - 3, current_date + 1) ->> 'links_opened') || ':' || (api.parent_start_kpi(current_date - 3, current_date + 1) ->> 'links_completed') || ':' || (api.parent_start_kpi(current_date - 3, current_date + 1) ->> 'profiles_created') $$, 'aal2'), '5:3:4', 'five links opened, three completed, four profiles');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000002', $$ select api.parent_start_kpi(current_date - 3, current_date + 1) ->> 'completion_rate' $$, 'aal2'), '0.8000', 'completion is profiles over links opened');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000002', $$ select api.parent_start_kpi(current_date - 3, current_date + 1) ->> 'median_hours_to_consent' $$, 'aal2'), '4.00', 'the median hours from link to consent');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000002', $$ select (api.parent_start_kpi(date '2020-01-01', date '2020-01-31') ->> 'links_opened') || ':' || coalesce(api.parent_start_kpi(date '2020-01-01', date '2020-01-31') ->> 'completion_rate', 'none') $$, 'aal2'), '0:none', 'a range with no links has no rate rather than a made-up one');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000003', $$ select api.parent_start_kpi(current_date - 3, current_date + 1) ->> 'status' $$, 'aal2'), 'denied', 'a counsellor does not see the aggregate');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000002', $$ select api.parent_start_kpi(current_date - 3, current_date + 1) ->> 'status' $$, 'aal1'), 'denied', 'the director without the second factor does not either');
select is(pg_temp.call('anon', null, $$ select api.parent_start_kpi(current_date - 3, current_date + 1) ->> 'status' $$), 'error:42501', 'a visitor cannot call it');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000002', $$ select api.parent_start_kpi(current_date, current_date - 1) ->> 'status' $$, 'aal2'), 'error:22023', 'an upside-down range is a bug in the caller');

-- ---- H. later changes --------------------------------------------------------------------------------------------
select is(pg_temp.publish(true), '2', 'a college publishes a new notice');
select is(pg_temp.child('55555555-5555-4555-8555-000000000001', gen_random_uuid(), null, 'Vole', pg_temp.dob(9), array['counselling_contact'], 'parent', array['33333333-3333-4333-8333-000000000001']::uuid[], null, (select id from notices where language = 'en' and version = 1)), 'notice_changed', 'consent under the old wording is refused');
select is(pg_temp.child('55555555-5555-4555-8555-000000000001', '77777777-7777-4777-8777-000000000005', null, 'Vole', pg_temp.dob(9), array['counselling_contact'], 'parent', array['33333333-3333-4333-8333-000000000001']::uuid[], null, (select id from app.consent_notices where language = 'en' and version = 2)), 'created', 'and under the new wording is accepted');
select is((select n.version from app.consents c join app.consent_notices n on n.id = c.notice_id where c.lead_id = '77777777-7777-4777-8777-000000000005'), 2, 'the consent names the notice version it was given under');
select is(pg_temp.publish(false), '3', 'a notice with no parent wording follows');
select is(pg_temp.child('55555555-5555-4555-8555-000000000001', gen_random_uuid(), null, 'Gnu', pg_temp.dob(9), array['counselling_contact'], 'parent', array['33333333-3333-4333-8333-000000000001']::uuid[], null, (select id from app.consent_notices where language = 'en' and version = 3)), 'closed', 'with no parent wording there is nothing to consent to: the path is closed');

-- Ten children is the most one parent adds.
select is(pg_temp.publish(true), '4', 'a notice with parent wording again');
select is((select string_agg(distinct pg_temp.child('55555555-5555-4555-8555-000000000004', gen_random_uuid(), null, 'Kid' || g, pg_temp.dob(5 + g % 5), array['counselling_contact'], 'parent', array['33333333-3333-4333-8333-000000000001']::uuid[], null, (select id from app.consent_notices where language = 'en' and version = 4)), ',') from generate_series(1, 10) g), 'created', 'a second parent adds ten children');
select is(pg_temp.child('55555555-5555-4555-8555-000000000004', gen_random_uuid(), null, 'Kid11', pg_temp.dob(7), array['counselling_contact'], 'parent', array['33333333-3333-4333-8333-000000000001']::uuid[], null, (select id from app.consent_notices where language = 'en' and version = 4)), 'too_many', 'and not an eleventh');

update app.settings set parent_path_signoff_ref = null;
select is(pg_temp.child('55555555-5555-4555-8555-000000000001', gen_random_uuid(), null, 'Hare', pg_temp.dob(9), array['counselling_contact'], 'parent', array['33333333-3333-4333-8333-000000000001']::uuid[], null, (select id from app.consent_notices where language = 'en' and version = 4)), 'closed', 'when the sign-off is withdrawn, no further child is added');
select is((select count(*) from app.account_profile_links where account_holder_id = '55555555-5555-4555-8555-000000000001' and owner), 5::bigint, 'the profiles that exist stay');

select * from finish();
rollback;
