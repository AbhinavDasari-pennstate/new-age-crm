-- R2-M2: sending an application. An incomplete one is refused with the exact list of what is missing, as is every other
-- reason, and then the one checked transition, draft to submitted: one number, one history row, hidden answers removed, the
-- form versions kept. After it, what the person's later drafts may and may not change, and who may not submit at all.
begin;
select plan(36);

-- Runs one statement as an account holder (or anon) and returns its one value.
create function pg_temp.val(p_sub uuid, p_stmt text) returns text
language plpgsql as $fn$
declare v text; v_state text; v_role text := case when p_sub is null then 'anon' else 'authenticated' end;
begin
  perform set_config('request.jwt.claims', jsonb_strip_nulls(jsonb_build_object('role', v_role, 'sub', p_sub))::text, true);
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

create function pg_temp.lead(n integer) returns uuid language sql immutable as $$ select ('77777777-7777-4777-8777-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.holder(n integer) returns uuid language sql immutable as $$ select ('55555555-5555-4555-8555-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.prog(n integer) returns uuid language sql immutable as $$ select ('33333333-3333-4333-8333-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.intake(n integer) returns uuid language sql immutable as $$ select ('eeeeeeee-eeee-4eee-8eee-' || lpad(n::text, 12, '0'))::uuid $$;

insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id, parent_path_signoff_ref) values (true, '11111111-1111-4111-8111-000000000001', 'LAW-1');
insert into auth.users (id, email) select pg_temp.holder(n), 'h' || n || '@save.invalid' from generate_series(1, 8) n;
insert into app.account_holders (id, tenant_id, kind, interim_ref, interim_verified_at)
select pg_temp.holder(n), '11111111-1111-4111-8111-000000000001', case when n = 7 then 'parent' else 'self' end, case when n = 7 then 'LAW-1' end, case when n = 7 then now() end
from generate_series(1, 8) n;
insert into app.leads (id, tenant_id, enquiry_ref, first_name, dob_declared)
select pg_temp.lead(n), '11111111-1111-4111-8111-000000000001', 'NA-27-SV' || lpad(n::text, 4, '0'), 'L' || n, case when n = 7 then (current_date - interval '12 years')::date else date '2000-01-01' end from generate_series(1, 7) n;
insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, consent_giver, can_view)
select '11111111-1111-4111-8111-000000000001', pg_temp.holder(n), pg_temp.lead(n), case when n = 7 then 'parent' else 'self' end, true, true, true from generate_series(1, 7) n;

-- 1 and 2 are listed with a published form, 3 is listed with no form, 4 has a form and is not listed.
insert into app.programmes (id, tenant_id, name, name_hi, level, slug, summary, listed)
select pg_temp.prog(n), '11111111-1111-4111-8111-000000000001', 'P' || n, 'हिं' || n, 'UG', 'p' || n, '{"en":"s","hi":"सा"}', n <> 4
from generate_series(1, 4) n;
-- 1 open, 2 closed yesterday, 3 opens tomorrow, 4 open (no closing date).
insert into app.intakes (id, tenant_id, academic_year, opens_on, closes_on)
select pg_temp.intake(n), '11111111-1111-4111-8111-000000000001', y, current_date + o, current_date + c
from (values (1, '2027-28', -10, 10), (2, '2026-27', -10, -2), (3, '2028-29', 2, 30), (4, '2029-30', -10, null)) v(n, y, o, c);

create function pg_temp.t(p text) returns jsonb language sql as $$ select jsonb_build_object('en', p, 'hi', 'हिं') $$;
create function pg_temp.f(p_key text, p_required boolean default false, p_extra jsonb default '{}') returns jsonb
language sql as $$ select jsonb_build_object('key', p_key, 'required', p_required, 'label', pg_temp.t(p_key)) || p_extra $$;
create function pg_temp.when_(p_field text, p_value text) returns jsonb language sql as $$ select jsonb_build_object('show_if', jsonb_build_object('field', p_field, 'value', p_value)) $$;
create function pg_temp.sec(p_id text, variadic p jsonb[]) returns jsonb
language sql as $$ select jsonb_build_object('id', p_id, 'title', pg_temp.t(p_id), 'fields', to_jsonb(p)) $$;

create temp table forms (name text primary key, def jsonb);
insert into forms values ('p1', jsonb_build_object('sections', jsonb_build_array(
  pg_temp.sec('about', pg_temp.f('legal_name', true), pg_temp.f('gender', true), pg_temp.f('quota', true), pg_temp.f('domicile_state')),
  pg_temp.sec('family', pg_temp.f('father_name', true), pg_temp.f('father_phone'), pg_temp.f('mother_occupation')),
  pg_temp.sec('marks', pg_temp.f('class12_percentage', true), pg_temp.f('class12_year'), pg_temp.f('class12_subjects'), pg_temp.f('class10_board'), pg_temp.f('test_score')),
  pg_temp.sec('category', pg_temp.f('category', true), pg_temp.f('category_certificate_no', true, pg_temp.when_('category', 'sc')), pg_temp.f('religion'),
    pg_temp.f('accessibility_support'), pg_temp.f('pwd_type', true, pg_temp.when_('accessibility_support', 'yes')), pg_temp.f('apaar_id')),
  pg_temp.sec('nri', pg_temp.f('passport_no', true, pg_temp.when_('quota', 'nri'))),
  pg_temp.sec('choices',
    pg_temp.f('q_essay000', true, '{"type":"long_text"}'),
    pg_temp.f('q_hostel00', false, '{"type":"choice","options":[{"value":"ac","en":"AC","hi":"एसी"},{"value":"none","en":"None","hi":"नहीं"}]}'),
    pg_temp.f('q_sports00', false, '{"type":"yesno"}'), pg_temp.f('q_since000', false, '{"type":"date"}'), pg_temp.f('q_sibling0', false, '{"type":"number"}'))))),
  ('p2', jsonb_build_object('sections', jsonb_build_array(
  pg_temp.sec('about', pg_temp.f('gender'), pg_temp.f('father_name'), pg_temp.f('nationality', true)),
  pg_temp.sec('more', pg_temp.f('legal_name'), pg_temp.f('father_income'), pg_temp.f('q_whyus000', true, '{"type":"text"}'),
    pg_temp.f('passport_no', false)))));
insert into app.application_forms (tenant_id, programme_id, version, status, definition, published_at)
select '11111111-1111-4111-8111-000000000001', pg_temp.prog(p), 1, 'published', def, now()
from (values (1, 'p1'), (2, 'p2'), (4, 'p1')) v(p, f) join forms on name = f;

insert into app.consent_notices (id, tenant_id, version, language, body) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000001', '11111111-1111-4111-8111-000000000001', 1, 'en',
   '{"title":"t","intro":"i","withdrawal":"w","fields":[{"key":"name","label":"Name"}],"purposes":[{"purpose":"counselling_contact","label":"c","detail":"d","required":true},{"purpose":"application_processing","label":"a","detail":"d","required":false}]}');
create function pg_temp.consent(n integer, p_given boolean default true) returns void language sql as $$
  insert into app.consents (tenant_id, lead_id, purpose, given_at, withdrawn_at, notice_id, channel)
  values ('11111111-1111-4111-8111-000000000001', pg_temp.lead(n), 'application_processing', case when p_given then now() end,
    case when p_given then null else now() end, 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'portal')
$$;

create function pg_temp.options(h integer, l integer) returns jsonb language sql as $$
  select pg_temp.val(pg_temp.holder(h), format('select api.application_options(%L)::text', pg_temp.lead(l)))::jsonb $$;
create function pg_temp.start(h integer, l integer, i integer, variadic p integer[]) returns jsonb language sql as $$
  select pg_temp.val(pg_temp.holder(h), format('select api.start_application(%L, %L, %L::uuid[])::text', pg_temp.lead(l), pg_temp.intake(i),
    (select array_agg(pg_temp.prog(x) order by o) from unnest(p) with ordinality u(x, o))))::jsonb $$;
create function pg_temp.app() returns uuid language sql as $$ select id from app.applications where lead_id = pg_temp.lead(1) and intake_id = pg_temp.intake(1) $$;
create function pg_temp.save(p_values jsonb, p_sealed jsonb default '{}', h integer default 1) returns jsonb language sql as $$
  select pg_temp.val(pg_temp.holder(h), format('select api.save_application_fields(%L, %L, %L)::text', pg_temp.app(), p_values, p_sealed))::jsonb $$;
create function pg_temp.read(h integer default 1) returns jsonb language sql as $$
  select pg_temp.val(pg_temp.holder(h), format('select api.get_my_application(%L)::text', pg_temp.app()))::jsonb $$;
create function pg_temp.field(p_read jsonb, p_key text) returns jsonb language sql as $$
  select f from jsonb_array_elements(p_read -> 'sections') s, jsonb_array_elements(s -> 'fields') f where f ->> 'key' = p_key $$;
create function pg_temp.keys(p_read jsonb) returns text language sql as $$
  select string_agg((s ->> 'id') || ':' || (select string_agg(f ->> 'key', ',' order by o) from jsonb_array_elements(s -> 'fields') with ordinality u(f, o)), '; ' order by n)
  from jsonb_array_elements(p_read -> 'sections') with ordinality t(s, n) $$;
-- The refusal of one field of a save, or ok.
create function pg_temp.one(p_key text, p_value jsonb) returns text language sql as $$
  select case when r -> 'fields' -> p_key ->> 'ok' = 'true' then 'ok' else coalesce(r -> 'fields' -> p_key ->> 'code', r ->> 'code') end
  from pg_temp.save(jsonb_build_object(p_key, p_value)) r $$;
create function pg_temp.denied(h integer) returns bigint language sql as $$
  select count(*) from app.audit_log where action = 'access_denied' and actor_id = pg_temp.holder(h) $$;

create function pg_temp.submit(h integer default 1, p_app uuid default null) returns jsonb language sql as $$
  select pg_temp.val(pg_temp.holder(h), format('select api.submit_application(%L)::text', coalesce(p_app, pg_temp.app())))::jsonb $$;
create function pg_temp.app_of(l integer, i integer default 1) returns uuid language sql as $$ select id from app.applications where lead_id = pg_temp.lead(l) and intake_id = pg_temp.intake(i) $$;
create function pg_temp.state() returns text language sql as $$
  select concat_ws('|', status, coalesce(application_number, '-'), (submitted_at is null)::text, cardinality(form_ids)::text,
    (select count(*) from app.application_status_history h where h.application_id = a.id)::text)
  from app.applications a where a.id = pg_temp.app() $$;

select pg_temp.consent(n) from generate_series(1, 7) n;
select is(pg_temp.start(1, 1, 1, 1) ->> 'started', 'true', 'a draft');

-- ---- every refusal ---------------------------------------------------------------------------------------------------------------
select is(pg_temp.submit(),
  '{"submitted": false, "code": "incomplete", "missing": [{"section":"about","key":"legal_name"},{"section":"about","key":"gender"},{"section":"family","key":"father_name"},{"section":"marks","key":"class12_percentage"},{"section":"category","key":"category"},{"section":"choices","key":"q_essay000"}]}'::jsonb,
  'an empty draft: the exact list of what is missing, in form order');
select pg_temp.save('{"legal_name":"Asha","gender":"female","father_name":"Ravi","class12_percentage":"88","category":"sc","q_essay000":"Because","quota":"nri","accessibility_support":"yes"}');
select is(pg_temp.submit() -> 'missing',
  '[{"section":"category","key":"category_certificate_no"},{"section":"category","key":"pwd_type"},{"section":"nri","key":"passport_no"}]'::jsonb,
  'the fields a condition brought out');
select is(pg_temp.state(), 'draft|-|true|0|0', 'nothing moved');
select pg_temp.save('{}', '{"category_certificate_no":"\\x01","pwd_type":"\\x02","passport_no":"\\x03"}');
select pg_temp.consent(1, false);
select is(pg_temp.submit(), '{"submitted": false, "code": "consent_needed"}'::jsonb, 'consent withdrawn');
select pg_temp.consent(1);
update app.intakes set closes_on = current_date - 2 where id = pg_temp.intake(1);
select is(pg_temp.submit(), '{"submitted": false, "code": "closed"}'::jsonb, 'the intake has closed');
update app.intakes set closes_on = current_date + 10 where id = pg_temp.intake(1);
update app.programmes set listed = false where id = pg_temp.prog(1);
select is(pg_temp.submit(), '{"submitted": false, "code": "programme_closed"}'::jsonb, 'the programme takes no applications any more');
update app.programmes set listed = true where id = pg_temp.prog(1);
select is(pg_temp.submit(2), '{"submitted": false, "code": "no_access"}'::jsonb, 'another person');
select is(pg_temp.submit(2, '99999999-9999-4999-8999-999999999999'), '{"submitted": false, "code": "no_access"}'::jsonb, 'the same for one that is not there');
select is(pg_temp.val(null, format('select api.submit_application(%L)::text', pg_temp.app())), 'error:42501', 'anon cannot call it');
select is((select count(*) from app.audit_log where action = 'access_denied' and actor_id = pg_temp.holder(1) and detail ->> 'kind' = 'application'), 5::bigint, 'each refusal is in the audit log');
select is(pg_temp.state(), 'draft|-|true|0|0', 'still nothing moved');

-- ---- the transition -------------------------------------------------------------------------------------------------------------
-- The category and the support answer change: the certificate and the disability type are no longer asked.
select pg_temp.save('{"category":"gen","accessibility_support":"no"}');
create temp table sent as select pg_temp.submit() as j;
select is((select j ->> 'submitted' || ' ' || (j ->> 'code') from sent), 'true ok', 'a complete draft is sent');
select matches((select j ->> 'application_number' from sent), '^NA-A[0-9]{2}-[0-9]{6}$', 'it gets its number');
select is(pg_temp.state(), 'submitted|' || (select j ->> 'application_number' from sent) || '|false|1|1', 'submitted, with the form version and one history row');
select is(
  (select concat_ws(' ', from_status, to_status, (actor_id = pg_temp.holder(1))::text) from app.application_status_history), 'draft submitted true', 'by the owner');
select is(
  (select concat_ws('|', coalesce(category_certificate_no_enc::text, '-'), coalesce(pwd_type_enc::text, '-'), passport_no_enc::text, category) from app.applicant_sensitive),
  '-|-|\x03|gen', 'answers to questions that no longer show are removed; the one that shows stays');
select is(pg_temp.submit(), jsonb_build_object('submitted', false, 'code', 'already_submitted', 'application_number', (select j ->> 'application_number' from sent)),
  'a second submit answers with the same number');
select is(pg_temp.state(), 'submitted|' || (select j ->> 'application_number' from sent) || '|false|1|1', 'and writes nothing');
select is(pg_temp.save('{"q_essay000":"changed"}') ->> 'code', 'already_submitted', 'no save after it');
select is(pg_temp.val(pg_temp.holder(1), format('select (api.set_programme_choices(%L, %L::uuid[]))->>''code''', pg_temp.app(), array[pg_temp.prog(2)])), 'already_submitted', 'nor other programmes');

-- ---- a later draft of the same person ---------------------------------------------------------------------------------------
select is(pg_temp.start(1, 1, 4, 1, 2) ->> 'started', 'true', 'a second application, another intake');
create function pg_temp.save2(p_values jsonb, p_sealed jsonb default '{}') returns jsonb language sql as $$
  select pg_temp.val(pg_temp.holder(1), format('select api.save_application_fields(%L, %L, %L)::text', pg_temp.app_of(1, 4), p_values, p_sealed))::jsonb $$;
select is(
  pg_temp.save2('{"legal_name":"Other","gender":"female","nationality":"Indian","quota":"general","q_essay000":"Again","q_whyus000":"Why"}', '{"passport_no":"\\x04"}') -> 'fields',
  '{"legal_name":{"ok":false,"code":"locked"},"gender":{"ok":true},"nationality":{"ok":true},"quota":{"ok":true},"q_essay000":{"ok":true},"q_whyus000":{"ok":true},"passport_no":{"ok":false,"code":"locked"}}'::jsonb,
  'what the person already sent is locked; an empty fact, the quota and the college''s questions are not');
select is(pg_temp.save2('{"father_name":""}') -> 'fields' -> 'father_name' ->> 'code', 'locked', 'nor can it be cleared');
select is((select legal_name || ' ' || nationality from app.applicants), 'Asha Indian', 'as stored');
select is(
  (select concat_ws('|', pg_temp.field(r, 'legal_name') ->> 'locked', pg_temp.field(r, 'domicile_state') ->> 'locked', pg_temp.field(r, 'q_essay000') ->> 'locked')
   from (select pg_temp.val(pg_temp.holder(1), format('select api.get_my_application(%L)::text', pg_temp.app_of(1, 4)))::jsonb as r) x),
  'true|false|false', 'the reader says which are locked');
select is(pg_temp.val(pg_temp.holder(1), format('select (api.set_programme_choices(%L, %L::uuid[]))->>''code''', pg_temp.app_of(1, 4), array[pg_temp.prog(1)])), 'ok', 'one programme now');
select is(pg_temp.submit(1, pg_temp.app_of(1, 4)) ->> 'code', 'ok', 'the second one is sent');
select is((select concat_ws('|', form_answers ? 'q_whyus000', form_answers ->> 'q_essay000') from app.applications where id = pg_temp.app_of(1, 4)), 'f|Again',
  'an answer to a question its forms no longer ask is removed');
select is((select passport_no_enc::text from app.applicant_sensitive), '\x03', 'a fact of the person that another application was sent with stays, though this form hides it');
select is((select count(distinct application_number) from app.applications where status = 'submitted'), 2::bigint, 'two numbers');

-- A newer form does not change what was sent.
insert into app.application_forms (tenant_id, programme_id, version, status, definition, published_at)
select '11111111-1111-4111-8111-000000000001', pg_temp.prog(1), 2, 'published', jsonb_build_object('sections', jsonb_build_array(pg_temp.sec('new', pg_temp.f('nationality')))), now();
select is((select pg_temp.field(pg_temp.read(), 'q_essay000') ->> 'value'), 'Because', 'a sent application reads the form it was sent with');

-- ---- who may not submit -------------------------------------------------------------------------------------------------------
-- Each draft is started by its owner; then the profile is restricted (4), frozen (5) or merged away (6), or turns 18 (7).
select pg_temp.start(n, n, 1, 2) from generate_series(4, 7) n;
update app.leads set erasure_state = 'restricted', restricted_at = now() where id = pg_temp.lead(4);
update app.leads set erasure_state = 'restricted', frozen_at = now() where id = pg_temp.lead(5);
update app.leads set duplicate_of = pg_temp.lead(2) where id = pg_temp.lead(6);
create function pg_temp.save_of(h integer, l integer) returns text language sql as $$
  select pg_temp.val(pg_temp.holder(h), format('select (api.save_application_fields(%L, %L))->>''code''', pg_temp.app_of(l), '{"nationality":"Indian"}')) $$;
select is((select string_agg(pg_temp.save_of(n, n) || ' ' || (pg_temp.submit(n, pg_temp.app_of(n)) ->> 'code'), ', ' order by n) from generate_series(4, 6) n),
  'no_access no_access, no_access no_access, no_access no_access', 'restricted, frozen and merged: no save and no submit');
select is(pg_temp.val(pg_temp.holder(7), format('select (api.save_application_fields(%L, %L))->>''saved''', pg_temp.app_of(7), '{"nationality":"Indian"}')), 'true', 'a parent fills in for a child');
-- The child turns 18 and takes the profile over: the parent's link no longer owns it.
update app.account_profile_links set owner = false, consent_giver = false, can_view = false where account_holder_id = pg_temp.holder(7);
update app.leads set dob_declared = date '2000-01-01' where id = pg_temp.lead(7);
insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, consent_giver, can_view)
values ('11111111-1111-4111-8111-000000000001', pg_temp.holder(8), pg_temp.lead(7), 'self', true, true, true);
select is(pg_temp.save_of(7, 7) || ' ' || (pg_temp.submit(7, pg_temp.app_of(7)) ->> 'code'), 'no_access no_access', 'after the handover the parent can do neither');
select is(
  (select concat_ws('|', pg_temp.field(r, 'nationality') ->> 'value', r -> 'application' ->> 'status')
   from (select pg_temp.val(pg_temp.holder(8), format('select api.get_my_application(%L)::text', pg_temp.app_of(7)))::jsonb as r) x),
  'Indian|draft', 'and the student goes on with the parent''s draft');

select * from finish();
rollback;
