-- R2-M2: the form builder in the database. The fixed list of fields, what a form definition may be (app.form_problem, also a
-- CHECK on the table), a published form that never changes, and the staff functions (setup.manage with a second factor).
begin;
select plan(93);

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

-- Pieces of a definition.
create function pg_temp.t(p text) returns jsonb language sql as $$ select jsonb_build_object('en', p, 'hi', 'हिं') $$;
create function pg_temp.f(p_key text, p_extra jsonb default '{}') returns jsonb
language sql as $$ select jsonb_build_object('key', p_key, 'required', false, 'label', pg_temp.t('Label')) || p_extra $$;
create function pg_temp.q(p_suffix text, p_type text, p_extra jsonb default '{}') returns jsonb
language sql as $$ select pg_temp.f('q_' || p_suffix, jsonb_build_object('type', p_type) || p_extra) $$;
create function pg_temp.opts(variadic p text[]) returns jsonb
language sql as $$ select jsonb_build_object('options', jsonb_agg(jsonb_build_object('value', v, 'en', v, 'hi', 'हिं'))) from unnest(p) v $$;
create function pg_temp.sec(variadic p jsonb[]) returns jsonb
language sql as $$ select jsonb_build_object('id', 's_' || left(md5(random()::text), 8), 'title', pg_temp.t('Section'), 'fields', to_jsonb(p)) $$;
create function pg_temp.sec() returns jsonb
language sql as $$ select jsonb_build_object('id', 's_' || left(md5(random()::text), 8), 'title', pg_temp.t('Section'), 'fields', '[]'::jsonb) $$;
create function pg_temp.def(variadic p jsonb[]) returns jsonb language sql as $$ select jsonb_build_object('sections', to_jsonb(p)) $$;
create function pg_temp.one(p jsonb) returns jsonb language sql as $$ select pg_temp.def(pg_temp.sec(p)) $$;
create function pg_temp.pr(p jsonb, p_publish boolean default false) returns text language sql as $$ select app.form_problem(p, p_publish) $$;

-- ---- the fixed list --------------------------------------------------------------------------------------------------------
select is((select count(*) from app.form_fields()), 49::bigint, 'the fixed list: 4 of the applicant, the quota, 10 sensitive, 15 of the guardians, 19 of the records');
select is((select string_agg(key, ',' order by key) from app.form_fields() where not may_require), 'apaar_id', 'only the APAAR id can never be required');
select is((select string_agg(key, ',' order by key) from app.form_fields() where sealed),
  'apaar_id,category_certificate_no,family_income,father_email,father_income,father_phone,guardian_email,guardian_income,guardian_phone,mother_email,mother_income,mother_phone,passport_no,pwd_percentage,pwd_type,test_roll_number',
  'the sealed fields are the plan''s');
-- Every column the list names exists, with a ciphertext column for every sealed field and no other.
select is_empty($$ select f.key from app.form_fields() f where not exists (select 1 from information_schema.columns c
  where c.table_schema = 'app' and c.table_name = f.target and c.column_name = f.col) $$, 'every field''s column exists');
select is_empty($$ select f.key from app.form_fields() f join information_schema.columns c on c.table_schema = 'app' and c.table_name = f.target and c.column_name = f.col
  where f.sealed <> (c.data_type = 'bytea') $$, 'sealed means a bytea column');

-- ---- a good definition ------------------------------------------------------------------------------------------------------
select is(pg_temp.pr(pg_temp.def(pg_temp.sec(pg_temp.f('legal_name'), pg_temp.f('quota')),
  pg_temp.sec(pg_temp.f('passport_no', '{"show_if":{"field":"quota","value":"nri"}}'), pg_temp.f('accessibility_support'),
    pg_temp.f('pwd_type', '{"show_if":{"field":"accessibility_support","value":"yes"}}'),
    pg_temp.q('Abcdefgh', 'choice', pg_temp.opts('one', 'two')), pg_temp.q('Ijklmnop', 'text', '{"show_if":{"field":"q_Abcdefgh","value":"two"}}'),
    pg_temp.f('religion'))), true), null, 'a form with conditions and own questions');
select is(pg_temp.pr('{"sections":[]}'), null, 'a draft may be empty');
select is(pg_temp.pr('{"sections":[]}', true), 'empty_section', 'a published form has a section');
select is(pg_temp.pr(pg_temp.def(pg_temp.sec(pg_temp.f('legal_name')), jsonb_set(pg_temp.sec(pg_temp.f('gender')), '{fields}', '[]'))), null, 'a draft may hold an empty section');
select is(pg_temp.pr(pg_temp.def(jsonb_set(pg_temp.sec(pg_temp.f('gender')), '{fields}', '[]')), true), 'empty_section', 'a published form has no empty section');

-- ---- shape and names --------------------------------------------------------------------------------------------------------
select is(pg_temp.pr(null), 'bad_shape', 'null');
select is(pg_temp.pr('[]'), 'bad_shape', 'not an object');
select is(pg_temp.pr('{"sections":{}}'), 'bad_shape', 'sections not a list');
select is(pg_temp.pr('{"sections":[],"note":"x"}'), 'bad_shape', 'a key nobody defined');
select is(pg_temp.pr(pg_temp.def(pg_temp.sec(pg_temp.f('legal_name')) - 'id')), 'bad_shape', 'a section without an id');
select is(pg_temp.pr(pg_temp.def(jsonb_set(pg_temp.sec(), '{id}', '"a"'), jsonb_set(pg_temp.sec(), '{id}', '"a"'))), 'bad_shape', 'two sections with one id');
select is(pg_temp.pr(pg_temp.one(pg_temp.f('legal_name') - 'required')), 'bad_shape', 'a field without required');
select is(pg_temp.pr(pg_temp.one(pg_temp.f('legal_name', '{"type":"text"}'))), 'bad_shape', 'a fixed field takes its type from the list');
select is(pg_temp.pr(pg_temp.one(pg_temp.f('legal_name', '{"note":"x"}'))), 'bad_shape', 'no other property on a field');
select is(pg_temp.pr(pg_temp.one(pg_temp.q('Abcdefgh', 'file'))), 'bad_shape', 'a type of its own is one of six');
select is(pg_temp.pr(pg_temp.one(pg_temp.f('caste'))), 'unknown_field', 'an unknown key');
select is(pg_temp.pr(pg_temp.one(pg_temp.q('short', 'text'))), 'unknown_field', 'an own key is q_ and eight letters or digits');
select is(pg_temp.pr(pg_temp.one(pg_temp.f('status'))), 'unknown_field', 'an application column is not a field');
select is(pg_temp.pr(pg_temp.def(pg_temp.sec(pg_temp.f('legal_name')), pg_temp.sec(pg_temp.f('legal_name')))), 'duplicate_field', 'a key appears once in a form');

-- ---- conditions ------------------------------------------------------------------------------------------------------------
select is(pg_temp.pr(pg_temp.def(pg_temp.sec(pg_temp.f('passport_no', '{"show_if":{"field":"quota","value":"nri"}}'), pg_temp.f('quota')))), 'bad_condition', 'it points at an earlier field');
select is(pg_temp.pr(pg_temp.one(pg_temp.f('quota', '{"show_if":{"field":"quota","value":"nri"}}'))), 'bad_condition', 'never at itself');
select is(pg_temp.pr(pg_temp.def(pg_temp.sec(pg_temp.f('legal_name'), pg_temp.f('passport_no', '{"show_if":{"field":"legal_name","value":"x"}}')))), 'bad_condition', 'at a choice or a yes or no');
select is(pg_temp.pr(pg_temp.def(pg_temp.sec(pg_temp.f('quota'), pg_temp.f('passport_no', '{"show_if":{"field":"quota","value":"sc"}}')))), 'bad_condition', 'with one of its options');
select is(pg_temp.pr(pg_temp.def(pg_temp.sec(pg_temp.f('accessibility_support'), pg_temp.f('pwd_type', '{"show_if":{"field":"accessibility_support","value":true}}')))), 'bad_condition', 'as text');
select is(pg_temp.pr(pg_temp.def(pg_temp.sec(pg_temp.f('quota'), pg_temp.f('passport_no', '{"show_if":{"field":"quota","value":"nri","op":"not"}}')))), 'bad_condition', 'one field and one value only');

-- ---- options, labels, limits -----------------------------------------------------------------------------------------------
select is(pg_temp.pr(pg_temp.one(pg_temp.q('Abcdefgh', 'choice'))), 'bad_options', 'a choice lists its options');
select is(pg_temp.pr(pg_temp.one(pg_temp.q('Abcdefgh', 'choice', '{"options":[]}'))), 'bad_options', 'at least one');
select is(pg_temp.pr(pg_temp.one(pg_temp.q('Abcdefgh', 'text', pg_temp.opts('a')))), 'bad_options', 'only a choice has them');
select is(pg_temp.pr(pg_temp.one(pg_temp.q('Abcdefgh', 'choice', pg_temp.opts('a', 'a')))), 'bad_options', 'each once');
select is(pg_temp.pr(pg_temp.one(pg_temp.q('Abcdefgh', 'choice', '{"options":[{"value":"","en":"a","hi":"b"}]}'))), 'bad_options', 'with a value');
select is(pg_temp.pr(pg_temp.one(pg_temp.q('Abcdefgh', 'choice', '{"options":[{"value":"a","en":"a"}]}'))), 'missing_label', 'and both labels');
select is(pg_temp.pr(pg_temp.one(pg_temp.f('legal_name', '{"label":{"en":"Name"}}'))), 'missing_label', 'a label in both languages');
select is(pg_temp.pr(pg_temp.one(pg_temp.f('legal_name', '{"label":{"en":"Name","hi":" "}}'))), 'missing_label', 'not blank');
select is(pg_temp.pr(pg_temp.def(pg_temp.sec(pg_temp.f('legal_name')) - 'title')), 'missing_label', 'a section has a title');
select is(pg_temp.pr(pg_temp.one(pg_temp.f('legal_name', jsonb_build_object('label', pg_temp.t(repeat('x', 201)))))), 'too_long', 'a label of 201');
select is(pg_temp.pr(pg_temp.one(pg_temp.f('legal_name', jsonb_build_object('label', pg_temp.t(repeat('x', 200)))))), null, 'and of 200');
select is(pg_temp.pr(pg_temp.one(pg_temp.f('legal_name', jsonb_build_object('help', pg_temp.t(repeat('x', 501)))))), 'too_long', 'help of 501');
select is(pg_temp.pr(pg_temp.one(pg_temp.f('legal_name', jsonb_build_object('help', pg_temp.t(repeat('x', 500)))))), null, 'and of 500');
select is(pg_temp.pr(jsonb_build_object('sections', (select jsonb_agg(pg_temp.sec()) from generate_series(1, 21)))), 'too_many', '21 sections');
select is(pg_temp.pr(pg_temp.def(jsonb_set(pg_temp.sec(), '{fields}', (select jsonb_agg(pg_temp.q('Aaaaa' || lpad(n::text, 3, '0'), 'text')) from generate_series(1, 41) n)))), 'too_many', '41 fields in a section');
select is(pg_temp.pr(jsonb_build_object('sections', (select jsonb_agg(jsonb_set(pg_temp.sec(), '{fields}',
  (select jsonb_agg(pg_temp.q('A' || lpad((s * 100 + n)::text, 7, '0'), 'text')) from generate_series(1, 38) n))) from generate_series(1, 4) s))), 'too_many', '152 fields in a form');
select is(pg_temp.pr(pg_temp.one(pg_temp.q('Abcdefgh', 'choice', jsonb_build_object('options', (select jsonb_agg(jsonb_build_object('value', n::text, 'en', 'a', 'hi', 'b')) from generate_series(1, 31) n))))), 'too_many', '31 options');
select is(pg_temp.pr(pg_temp.one(pg_temp.f('apaar_id', '{"required":true}'))), 'apaar_required', 'the APAAR id is never required');

-- ---- what a label may not ask ----------------------------------------------------------------------------------------------
create function pg_temp.lbl(p_en text, p_hi text default 'हिं') returns text language sql as $$
  select pg_temp.pr(pg_temp.one(pg_temp.q('Abcdefgh', 'text', jsonb_build_object('label', jsonb_build_object('en', p_en, 'hi', p_hi))))) $$;
select is((select string_agg(coalesce(pg_temp.lbl(v), 'ok'), ',') from unnest(array['Your Aadhaar number', 'AADHAR card', 'adhaar no', 'adhar', 'UIDAI reference']) v),
  'asks_aadhaar,asks_aadhaar,asks_aadhaar,asks_aadhaar,asks_aadhaar', 'every Latin spelling is refused');
select is((select string_agg(coalesce(pg_temp.lbl('x', v), 'ok'), ',') from unnest(array['आधार नंबर', 'आधार संख्या', 'आधार कार्ड', 'आधार नं', 'आधार-कार्ड', 'आधारकार्ड', 'आधार नम्बर']) v),
  'asks_aadhaar,asks_aadhaar,asks_aadhaar,asks_aadhaar,asks_aadhaar,asks_aadhaar,asks_aadhaar', 'and the Hindi ones');
select is(pg_temp.lbl('x', 'प्रवेश का आधार क्या है'), null, 'आधार alone is an everyday word');
select is(pg_temp.pr(pg_temp.one(pg_temp.f('legal_name', jsonb_build_object('help', pg_temp.t('as on your Aadhaar'))))), 'asks_aadhaar', 'in help too');
select is(pg_temp.pr(pg_temp.one(pg_temp.q('Abcdefgh', 'choice', '{"options":[{"value":"a","en":"Aadhaar","hi":"b"}]}'))), 'asks_aadhaar', 'in an option');
select is(pg_temp.pr(pg_temp.one(pg_temp.q('Abcdefgh', 'choice', '{"options":[{"value":"aadhaar","en":"a","hi":"b"}]}'))), 'asks_aadhaar', 'or its value');
select is(pg_temp.pr(pg_temp.def(jsonb_set(pg_temp.sec(pg_temp.f('legal_name')), '{title}', pg_temp.t('Aadhaar')))), 'asks_aadhaar', 'or a section title');
select is((select string_agg(coalesce(pg_temp.lbl(v), 'ok'), ',') from unnest(array['Your caste', 'Any disability?', 'Family income', 'Religion', 'Incomes of the family', 'Category', 'Reserved categories']) v),
  'use_own_field,use_own_field,use_own_field,use_own_field,use_own_field,use_own_field,use_own_field', 'category, caste, disability, income and religion have their own fields');
select is((select string_agg(coalesce(pg_temp.lbl('x', v), 'ok'), ',') from unnest(array['आपकी जाति', 'दिव्यांग', 'विकलांग', 'आमदनी', 'धर्म', 'श्रेणी', 'वर्ग', 'पिछड़ा वर्ग']) v),
  'use_own_field,use_own_field,use_own_field,use_own_field,use_own_field,use_own_field,use_own_field,use_own_field', 'in Hindi too');
select is(pg_temp.lbl('x', 'स्वर्गीय पिता का नाम'), null, 'the word for a late parent is not one of them');
select is((select string_agg(coalesce(pg_temp.lbl(v), 'ok'), ',') from unnest(array['Incoming batch preference', 'Castle visit', 'Sports you play']) v), 'ok,ok,ok', 'whole words only');
select is(pg_temp.pr(pg_temp.one(pg_temp.f('religion', jsonb_build_object('label', pg_temp.t('Religion'))))), null, 'the fixed field may say what it is');

-- ---- the table ---------------------------------------------------------------------------------------------------------------
create function pg_temp.prog(n integer) returns uuid language sql immutable as $$ select ('33333333-3333-4333-8333-' || lpad(n::text, 12, '0'))::uuid $$;
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
insert into app.programmes (id, tenant_id, name, level) select pg_temp.prog(n), '11111111-1111-4111-8111-000000000001', 'P' || n, 'UG' from generate_series(1, 2) n;
create function pg_temp.row(p_prog integer, p_def jsonb, p_status text default 'draft', p_version integer default null) returns text language sql as $$
  select format('insert into app.application_forms (tenant_id, programme_id, version, status, definition, published_at) values (%L, %L, %L, %L, %L, %s)',
    '11111111-1111-4111-8111-000000000001', pg_temp.prog(p_prog), p_version, p_status, p_def, case when p_status = 'published' then 'now()' else 'null' end) $$;
select throws_ok(pg_temp.row(2, pg_temp.one(pg_temp.f('caste'))), '23514', null, 'a bad shape cannot be stored, whoever writes');
select throws_ok(pg_temp.row(2, '{"sections":[]}', 'published', 1), '23514', null, 'nor an empty published form');
select throws_ok(pg_temp.row(2, '{"sections":[]}', 'draft', 1), '23514', null, 'a draft has no version');
select lives_ok(pg_temp.row(2, pg_temp.one(pg_temp.f('legal_name')), 'published', 1), 'a published form');
select lives_ok(pg_temp.row(2, '{"sections":[]}'), 'and a draft beside it');
select throws_ok(pg_temp.row(2, '{"sections":[]}'), '23505', null, 'one draft for a programme');
select throws_ok(pg_temp.row(2, pg_temp.one(pg_temp.f('legal_name')), 'published', 1), '23505', null, 'one of each version');
select throws_ok($$ update app.application_forms set revision = revision + 1 where status = 'published' $$, '23001', null, 'a published form never changes');
select throws_ok($$ delete from app.application_forms where status = 'published' $$, '23001', null, 'and is never removed');
select lives_ok($$ update app.application_forms set revision = revision + 1 where status = 'draft' $$, 'a draft changes');

-- ---- the staff functions ----------------------------------------------------------------------------------------------------
-- 01 the administrator, 02 a counsellor.
insert into auth.users (id, email) values ('44444444-4444-4444-8444-000000000001', 'adm@f.invalid'), ('44444444-4444-4444-8444-000000000002', 'cns@f.invalid');
insert into app.staff_users (id, tenant_id, name) values ('44444444-4444-4444-8444-000000000001', '11111111-1111-4111-8111-000000000001', 'Admin'), ('44444444-4444-4444-8444-000000000002', '11111111-1111-4111-8111-000000000001', 'Cns');
insert into app.memberships (tenant_id, staff_user_id, role_id) values
  ('11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000001', (select id from app.roles where code = 'ADM')),
  ('11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000002', (select id from app.roles where code = 'CNS'));
create function pg_temp.adm(p_stmt text) returns jsonb language sql as $$
  select pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', p_stmt)::jsonb $$;
create function pg_temp.save(p_def jsonb, p_revision integer, p_prog integer default 1) returns jsonb language sql as $$
  select pg_temp.adm(format('select api.save_application_form(%L, %L, %L)::text', pg_temp.prog(p_prog), p_def, p_revision)) $$;
create function pg_temp.publish(p_revision integer, p_prog integer default 1) returns jsonb language sql as $$
  select pg_temp.adm(format('select api.publish_application_form(%L, %L)::text', pg_temp.prog(p_prog), p_revision)) $$;
create function pg_temp.get(p_prog integer default 1) returns jsonb language sql as $$
  select pg_temp.adm(format('select api.get_application_form(%L)::text', pg_temp.prog(p_prog))) $$;

create temp table calls (who text, stmt text);
insert into calls values ('list', 'select api.list_application_forms()::text'),
  ('get', format('select api.get_application_form(%L)::text', pg_temp.prog(1))),
  ('save', format('select api.save_application_form(%L, %L, 0)::text', pg_temp.prog(1), '{"sections":[]}')),
  ('publish', format('select api.publish_application_form(%L, 0)::text', pg_temp.prog(1)));
select is((select string_agg((pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal1', stmt)::jsonb) ->> 'code', ',' order by who) from calls),
  'mfa_required,mfa_required,mfa_required,mfa_required', 'the administrator needs a second factor');
select is((select string_agg((pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', stmt)::jsonb) ->> 'code', ',' order by who) from calls),
  'not_permitted,not_permitted,not_permitted,not_permitted', 'a counsellor may not');
select is((select string_agg(pg_temp.val(null, null, stmt), ',' order by who) from calls), 'error:42501,error:42501,error:42501,error:42501', 'the anon role cannot call them');
select is((select count(*) from app.audit_log where action = 'access_denied' and actor_id in ('44444444-4444-4444-8444-000000000001', '44444444-4444-4444-8444-000000000002')), 8::bigint, 'each refusal is in the log');
select is((select count(*) from app.application_forms where programme_id = pg_temp.prog(1)), 0::bigint, 'nothing was written');

select is(pg_temp.get() ->> 'source', 'empty', 'a programme with no form starts empty');
select is((pg_temp.get() ->> 'revision')::integer, 0, 'at revision 0');
select is(pg_temp.save(pg_temp.one(pg_temp.f('caste')), 0) ->> 'code', 'unknown_field', 'a bad definition answers its code');
select is((pg_temp.save(pg_temp.one(pg_temp.f('legal_name')), 0) ->> 'revision')::integer, 1, 'the first save is revision 1');
select is(pg_temp.save(pg_temp.one(pg_temp.f('gender')), 0) ->> 'code', 'changed', 'a stale revision does not overwrite');
select is((pg_temp.save(pg_temp.one(pg_temp.f('gender')), 1) ->> 'revision')::integer, 2, 'the next one rises');
select is(pg_temp.publish(1) ->> 'code', 'changed', 'publishing a stale revision is refused');
select is((select pg_temp.publish(2) - 'published'), '{"code": "ok", "version": 1}'::jsonb, 'version 1');
select is(pg_temp.publish(2) ->> 'code', 'changed', 'a second click has no draft to publish');
select is((select concat_ws('|', g ->> 'source', g ->> 'revision', g ->> 'published_version', g -> 'definition' -> 'sections' -> 0 -> 'fields' -> 0 ->> 'key') from pg_temp.get() g),
  'published|2|1|gender', 'with no draft the newest published version is read');
select is((pg_temp.save(pg_temp.one(pg_temp.f('legal_name')), 2) ->> 'revision')::integer, 3, 'and saving starts a draft from it');
select is((select jsonb_agg(concat_ws(':', status, version, revision) order by version nulls last) from app.application_forms where programme_id = pg_temp.prog(1)),
  '["published:1:2", "draft:3"]'::jsonb, 'the published row is left as it was');
select is(pg_temp.save('{"sections":[]}', 3) ->> 'code', 'ok', 'a draft may be empty');
select is(pg_temp.publish(4) ->> 'code', 'empty_section', 'but cannot be published');
select is((pg_temp.save(pg_temp.one(pg_temp.f('quota')), 4) ->> 'revision')::integer, 5, 'fixed');
select is((pg_temp.publish(5) ->> 'version')::integer, 2, 'and published as version 2');
select is(pg_temp.adm(format('select api.get_application_form(%L)::text', '33333333-3333-4333-8333-0000000000ff')) ->> 'code', 'not_found', 'an unknown programme');
select is(
  (select concat_ws('|', p ->> 'name', p -> 'published' ->> 'version', coalesce(p ->> 'draft', 'null'))
   from jsonb_array_elements(pg_temp.adm('select api.list_application_forms()::text') -> 'programmes') p where p ->> 'programme_id' = pg_temp.prog(1)::text),
  '{"en": "P1", "hi": "P1"}|2|null', 'the list shows each programme with what it has');

select * from finish();
rollback;
