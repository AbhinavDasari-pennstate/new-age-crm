-- R2-M2: what an applicant (or the parent who holds the profile) does with a draft: the options, starting, saving field by
-- field, reading it back, and changing the programmes. Submitting is submit_transition.test.sql.
begin;
select plan(75);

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
insert into auth.users (id, email) select pg_temp.holder(n), 'h' || n || '@save.invalid' from generate_series(1, 3) n;
insert into app.account_holders (id, tenant_id, kind) select pg_temp.holder(n), '11111111-1111-4111-8111-000000000001', 'self' from generate_series(1, 3) n;
insert into app.leads (id, tenant_id, enquiry_ref, first_name, dob_declared)
select pg_temp.lead(n), '11111111-1111-4111-8111-000000000001', 'NA-27-SV' || lpad(n::text, 4, '0'), 'L' || n, date '2000-01-01' from generate_series(1, 3) n;
insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, consent_giver, can_view)
select '11111111-1111-4111-8111-000000000001', pg_temp.holder(n), pg_temp.lead(n), 'self', true, true, true from generate_series(1, 3) n;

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

-- ---- the options ----------------------------------------------------------------------------------------------------------------
select is(pg_temp.options(1, 1) ->> 'consent', 'false', 'no consent yet');
select is(
  (select string_agg(i ->> 'academic_year', ',' order by i ->> 'academic_year') from jsonb_array_elements(pg_temp.options(1, 1) -> 'intakes') i),
  '2027-28,2029-30', 'the intakes open today');
select is((select string_agg(p -> 'name' ->> 'en', ',' order by p -> 'name' ->> 'en') from jsonb_array_elements(pg_temp.options(1, 1) -> 'programmes') p),
  'P1,P2', 'the listed programmes with a published form');
select is(pg_temp.options(2, 1), '{"granted": false, "code": "no_access"}'::jsonb, 'another person gets no_access');
select is(pg_temp.options(2, 99), '{"granted": false, "code": "no_access"}'::jsonb, 'the same for a profile that is not there');
select is(pg_temp.denied(2), 2::bigint, 'and both are audited');
select is(pg_temp.val(null, format('select api.application_options(%L)::text', pg_temp.lead(1))), 'error:42501', 'anon cannot call it');

-- ---- starting -------------------------------------------------------------------------------------------------------------------
select is(pg_temp.start(1, 1, 1, 1), '{"started": false, "code": "consent_needed"}'::jsonb, 'no start without consent');
select pg_temp.consent(1);
select pg_temp.consent(2);
select is(pg_temp.start(2, 1, 1, 1) ->> 'code', 'no_access', 'not for another person');
select is(pg_temp.start(1, 1, 2, 1) ->> 'code', 'closed', 'a closed intake');
select is(pg_temp.start(1, 1, 3, 1) ->> 'code', 'closed', 'an intake not open yet');
select is(pg_temp.start(1, 1, 1, 3) ->> 'code', 'programme_closed', 'a programme without a published form');
select is(pg_temp.start(1, 1, 1, 4) ->> 'code', 'programme_closed', 'a programme that is not listed');
select is(pg_temp.start(1, 1, 1, 1, 1) ->> 'code', 'bad_choice', 'the same programme twice');
select is(pg_temp.start(1, 1, 1, 1, 2, 3, 4) ->> 'code', 'bad_choice', 'more than three');
select is((select count(*) from app.applications), 0::bigint, 'none of those made a row');
select is(pg_temp.start(1, 1, 1, 1) ->> 'started', 'true', 'the owner starts');
select is(pg_temp.start(1, 1, 1, 2) ->> 'id', pg_temp.app()::text, 'the open draft of the intake comes back');
select is((select count(*) from app.applications), 1::bigint, 'and is not doubled');

-- ---- unknown keys: nothing at all is stored -------------------------------------------------------------------------------------
select is(pg_temp.save('{"legal_name":"A","nationality":"Indian"}') ->> 'code', 'unknown_field', 'a field this form does not ask');
select is((select count(*) from app.applicants), 0::bigint, 'the known field beside it was not stored');
select is(
  (select string_agg(pg_temp.save(jsonb_build_object(k, 'x', 'legal_name', 'A')) ->> 'code', ',') from unnest(array['status', 'application_number', 'submitted_at', 'form_ids', 'lead_id', 'sent_keys']) k),
  'unknown_field,unknown_field,unknown_field,unknown_field,unknown_field,unknown_field', 'the application''s own columns are no fields');
select is(pg_temp.save('{"father_phone":"9876543210"}') ->> 'code', 'unknown_field', 'a sealed field sent plain');
select is(pg_temp.save('{}', '{"legal_name":"\\x00"}') ->> 'code', 'unknown_field', 'a plain field sent sealed');
select is((select concat_ws(' ', status, coalesce(application_number, '-'), (submitted_at is null)::text) from app.applications), 'draft - true', 'the application is as it was');
select is(pg_temp.denied(1), 16::bigint, 'each refused call is audited: the consent, the choices and the unknown keys');

-- ---- values by type -------------------------------------------------------------------------------------------------------------
select is(pg_temp.save('{"legal_name":"  Asha Rao ","gender":"robot"}') -> 'fields' -> 'gender', '{"ok": false, "code": "bad_value"}'::jsonb, 'a bad value refuses its field');
select is((select concat_ws('|', legal_name, coalesce(gender, '-')) from app.applicants), 'Asha Rao|-', 'and the good one beside it is stored, trimmed');
select is(pg_temp.one('quota', '"supernumerary"'), 'bad_value', 'a quota only staff give');
select is(pg_temp.one('class12_percentage', '"100.01"'), 'bad_value', 'a percentage over 100');
select is(pg_temp.one('class12_percentage', '"88.555"'), 'bad_value', 'three decimals');
select is(pg_temp.one('class12_year', '1949'), 'bad_value', 'a year before 1950');
select is(pg_temp.one('class12_year', '"2025"'), 'ok', 'a year');
select is(pg_temp.one('q_since000', '"2024-02-30"'), 'bad_value', 'a date that is no date');
select is(pg_temp.one('q_since000', '"2024-02-29"'), 'ok', 'a leap day');
select is(pg_temp.one('q_sibling0', '"12345678901"'), 'bad_value', 'eleven digits');
select is(pg_temp.one('test_score', '"99.1234"'), 'ok', 'four decimals');
select is(pg_temp.one('q_hostel00', '"both"'), 'bad_value', 'not an option');
select is(pg_temp.one('q_sports00', '"maybe"'), 'bad_value', 'not yes or no');
select is(pg_temp.one('q_sports00', '"no"'), 'ok', 'no is an answer to the college''s own question');
select is((select f ->> 'value' from jsonb_array_elements(pg_temp.read() -> 'sections') s, jsonb_array_elements(s -> 'fields') f where f ->> 'key' = 'q_sports00'), 'no', 'and reads back as it was given');
select is(pg_temp.one('q_sports00', '"yes"'), 'ok', 'so is yes');
select is(pg_temp.one('q_sports00', '""'), 'ok', 'and it can be taken back');
select is(pg_temp.one('legal_name', '12'), 'bad_value', 'a number is not a text');
select is(pg_temp.one('legal_name', to_jsonb(repeat('a', 501))), 'too_long', '501 characters');
select is(pg_temp.one('q_essay000', to_jsonb(repeat('a', 4001))), 'too_long', '4001 in a long text');
select is(pg_temp.one('domicile_state', '"a\nb"'), 'bad_value', 'a state is one line');
select is(pg_temp.one('class12_subjects', '[{"name":"Maths","marks":95,"out_of":100,"grade":"A"}]'), 'bad_value', 'a subject with another key');
select is(pg_temp.one('class12_subjects', (select jsonb_agg(jsonb_build_object('name', 'S' || n, 'marks', 1, 'out_of', 2)) from generate_series(1, 13) n)), 'bad_value', 'thirteen subjects');
select is(pg_temp.save('{}', '{"father_phone":"9876543210"}') -> 'fields' -> 'father_phone' ->> 'code', 'bad_value', 'a sealed value that is no ciphertext');
select is(pg_temp.save('{}', jsonb_build_object('father_phone', '\x' || repeat('ab', 4097))) -> 'fields' -> 'father_phone' ->> 'code', 'bad_value', 'more than 4 KB');

-- ---- where each value goes, and Aadhaar -----------------------------------------------------------------------------------------
select is(
  pg_temp.save('{"legal_name":"Asha 2345 6789 0124","q_essay000":"My aadhaar 2345-6789-0124.","class12_subjects":[{"name":"Maths 2345 6789 0124","marks":"95","out_of":100}]}')
    -> 'fields' -> 'legal_name' ->> 'value',
  'Asha [Aadhaar removed]', 'the redacted value comes back');
select is((select legal_name || ' / ' || (select form_answers ->> 'q_essay000' from app.applications) || ' / ' || (select subjects -> 0 ->> 'name' from app.academic_records where kind = 'class_12') from app.applicants),
  'Asha [Aadhaar removed] / My aadhaar [Aadhaar removed]. / Maths [Aadhaar removed]', 'and is what is stored, in a field, an own question and a subject');
select is(pg_temp.save('{"gender":"female","father_name":"Ravi","category":"sc","religion":"r","accessibility_support":"no","q_hostel00":"ac","quota":"nri"}',
  '{"father_phone":"\\x0102","category_certificate_no":"\\x0a0b","passport_no":"\\x0c"}') ->> 'saved', 'true', 'a full save');
select is(
  (select concat_ws('|', s.category, s.religion, s.needs_support::text, s.category_certificate_no_enc::text, s.passport_no_enc::text, g.name, g.phone_enc::text, a.quota, a.resume_key)
   from app.applicant_sensitive s, app.guardians g, app.applications a),
  'sc|r|false|\x0a0b|\x0c|Ravi|\x0102|nri|q_hostel00', 'each value in its table; the draft remembers the last field');
select is((select string_agg(k, ',' order by k) from app.applications, jsonb_object_keys(form_answers) k), 'q_essay000,q_hostel00,q_since000', 'form_answers holds only the college''s own questions');
select is((select string_agg(kind || ':' || verification_source, ',' order by kind) from app.academic_records), 'class_12:manual,test:manual', 'one record of each kind, typed by hand');
update app.applications set updated_at = now() - interval '2 days';
select pg_temp.save('{"father_name":"Ravi","religion":"r"}');
select is((select updated_at < now() - interval '1 day' from app.applications), true, 'saving what is there changes nothing');
select pg_temp.save('{"father_name":"Ravi K"}');
select is((select updated_at > now() - interval '1 day' from app.applications), true, 'a change moves the application''s date');
select pg_temp.save('{"religion":"","q_hostel00":null,"class12_subjects":[]}', '{"passport_no":""}');
select is(
  (select concat_ws('|', coalesce(s.religion, '-'), coalesce(s.passport_no_enc::text, '-'), a.form_answers ? 'q_hostel00', (select subjects::text from app.academic_records where kind = 'class_12'))
   from app.applicant_sensitive s, app.applications a),
  '-|-|f|[]', 'an empty value clears');

-- ---- reading it back -------------------------------------------------------------------------------------------------------------
select is(pg_temp.keys(pg_temp.read()),
  'about:legal_name,gender,quota,domicile_state; family:father_name,father_phone,mother_occupation; marks:class12_percentage,class12_year,class12_subjects,class10_board,test_score; category:category,category_certificate_no,religion,accessibility_support,pwd_type,apaar_id; nri:passport_no; choices:q_essay000,q_hostel00,q_sports00,q_since000,q_sibling0',
  'the form in order');
select is(
  (select concat_ws('|', pg_temp.field(r, 'gender') ->> 'value', pg_temp.field(r, 'father_phone') ->> 'sealed', (pg_temp.field(r, 'father_phone') ? 'value')::text,
     pg_temp.field(r, 'q_hostel00') -> 'options' -> 0 ->> 'value', pg_temp.field(r, 'pwd_type') -> 'show_if' -> 0 ->> 'field', r ->> 'consent', r ->> 'open', r -> 'application' ->> 'status')
   from pg_temp.read() r),
  'female|\x0102|false|ac|accessibility_support|true|true|draft', 'values, ciphertext, options, conditions and the state');
select is(pg_temp.read() -> 'missing',
  '[{"section":"marks","key":"class12_percentage"},{"section":"nri","key":"passport_no"}]'::jsonb, 'what is still needed: only fields that show');
select is(pg_temp.read(2), '{"granted": false, "code": "no_access"}'::jsonb, 'another person reads nothing');
select ok((select count(*) > 0 from app.audit_log where action = 'privileged_read' and actor_id = pg_temp.holder(1) and row_id = pg_temp.app()::text), 'a read that returned protected values is in the log');
select is((select j -> 0 ->> 'resume_section' from (select pg_temp.val(pg_temp.holder(1), 'select api.my_applications()::text')::jsonb as j) x), 'choices', 'the list says where the draft was left');
select is(pg_temp.val(pg_temp.holder(2), 'select api.my_applications()::text'), '[]', 'and shows only your own');

-- ---- changing the programmes ----------------------------------------------------------------------------------------------------
create function pg_temp.choose(h integer, variadic p integer[]) returns text language sql as $$
  select pg_temp.val(pg_temp.holder(h), format('select (api.set_programme_choices(%L, %L::uuid[]))->>''code''', pg_temp.app(),
    (select array_agg(pg_temp.prog(x) order by o) from unnest(p) with ordinality u(x, o)))) $$;
select is(pg_temp.choose(2, 1, 2), 'no_access', 'only the owner changes them');
select is(pg_temp.choose(1, 1, 2), 'ok', 'two programmes, in order');
select is(pg_temp.keys(pg_temp.read()),
  'about:legal_name,gender,quota,domicile_state; family:father_name,father_phone,mother_occupation; marks:class12_percentage,class12_year,class12_subjects,class10_board,test_score; category:category,category_certificate_no,religion,accessibility_support,pwd_type,apaar_id; nri:passport_no; choices:q_essay000,q_hostel00,q_sports00,q_since000,q_sibling0; about_2:nationality; more:father_income,q_whyus000',
  'a field both ask is asked once, in its first place');
select is(
  (select concat_ws('|', pg_temp.field(r, 'passport_no') ->> 'required', jsonb_array_length(pg_temp.field(r, 'passport_no') -> 'show_if')) from pg_temp.read() r),
  'true|0', 'a field one form always shows is shown; it is required while the form that requires it shows it');
select pg_temp.save('{"quota":"general"}');
select is(pg_temp.field(pg_temp.read(), 'passport_no') ->> 'required', 'false', 'and not when that form does not show it, though the other one still does');

-- ---- consent and the intake ------------------------------------------------------------------------------------------------------
select pg_temp.consent(1, false);
select is(pg_temp.save('{"father_name":"X"}') ->> 'code', 'consent_needed', 'withdrawn consent stops a save');
select pg_temp.consent(1);
update app.intakes set closes_on = current_date - 2 where id = pg_temp.intake(1);
select is(pg_temp.save('{"father_name":"X"}') ->> 'code', 'closed', 'and so does a closed intake');
select is((select name from app.guardians), 'Ravi K', 'neither stored anything');

select * from finish();
rollback;
