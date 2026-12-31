-- R1-M6: the catalogue behind the public pages, and what an anonymous visitor can reach.
--   A. a programme cannot be listed unless its English and Hindi text are complete; shapes are enforced.
--   B. anon reaches exactly four api functions; the three catalogue reads return only listed rows and no internal column.
--   C. Setup: only setup.manage at aal2 saves a programme or an intake.
begin;
select plan(66);

create function pg_temp.call(p_role text, p_sub uuid, p_aal text, p_stmt text) returns text language plpgsql as $fn$
declare v text;
begin
  perform set_config('request.jwt.claims', jsonb_build_object('role', p_role, 'sub', p_sub, 'aal', p_aal)::text, true);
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

insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One'), ('11111111-1111-4111-8111-000000000002', 'College Two');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
insert into auth.users (id, email) values
  ('44444444-4444-4444-8444-000000000001', 'adm@college.example'), ('44444444-4444-4444-8444-000000000002', 'cns@college.example'), ('55555555-5555-4555-8555-000000000001', 'apl@x.example');
insert into app.staff_users (id, tenant_id, name, work_email) values
  ('44444444-4444-4444-8444-000000000001', '11111111-1111-4111-8111-000000000001', 'Admin', 'adm@college.example'),
  ('44444444-4444-4444-8444-000000000002', '11111111-1111-4111-8111-000000000001', 'Counsellor', 'cns@college.example');
insert into app.memberships (tenant_id, staff_user_id, role_id) values
  ('11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000001', (select id from app.roles where code = 'ADM')),
  ('11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000002', (select id from app.roles where code = 'CNS'));
insert into app.account_holders (id, tenant_id, name, kind) values ('55555555-5555-4555-8555-000000000001', '11111111-1111-4111-8111-000000000001', 'Applicant', 'self');

-- ---- A. constraints ---------------------------------------------------------------------------------------------
insert into app.programmes (id, tenant_id, name, level) values ('33333333-3333-4333-8333-000000000009', '11111111-1111-4111-8111-000000000001', 'Draft programme', 'UG');
select is((select listed from app.programmes where id = '33333333-3333-4333-8333-000000000009'), false, 'a programme starts unlisted');
select throws_ok($$ update app.programmes set listed = true where id = '33333333-3333-4333-8333-000000000009' $$, '23514', null, 'it cannot be listed without a slug, a Hindi name and a summary');
select throws_ok($$ update app.programmes set listed = true, slug = 'draft', name_hi = 'Hindi', summary = '{"en":"Only English"}' where id = '33333333-3333-4333-8333-000000000009' $$, '23514', null, 'nor with an English summary and no Hindi');
select lives_ok($$ update app.programmes set listed = true, slug = 'draft', name_hi = 'Hindi', summary = '{"en":"About","hi":"About hi"}' where id = '33333333-3333-4333-8333-000000000009' $$, 'complete in both languages it can be listed');
select throws_ok($$ update app.programmes set entrance_basis = 'Class 12 marks' where id = '33333333-3333-4333-8333-000000000009' $$, '23514', null, 'how admission is decided in English alone is refused: a Hindi page must never show English');
select throws_ok($$ update app.programmes set entrance_basis_hi = 'कक्षा 12 के अंक' where id = '33333333-3333-4333-8333-000000000009' $$, '23514', null, 'and in Hindi alone');
select lives_ok($$ update app.programmes set entrance_basis = 'Class 12 marks', entrance_basis_hi = 'कक्षा 12 के अंक' where id = '33333333-3333-4333-8333-000000000009' $$, 'in both languages it is accepted');
select throws_ok($$ update app.programmes set slug = 'Has Capitals' where id = '33333333-3333-4333-8333-000000000009' $$, '23514', null, 'a slug is lower-case letters, digits and hyphens');
select throws_ok($$ update app.programmes set prospectus_file = '../secrets.pdf' where id = '33333333-3333-4333-8333-000000000009' $$, '23514', null, 'a prospectus file name cannot be a path');
select throws_ok($$ update app.programmes set prospectus_file = 'a/b.pdf' where id = '33333333-3333-4333-8333-000000000009' $$, '23514', null, 'nor a folder');
select throws_ok($$ update app.programmes set prospectus_file = 'brochure.exe' where id = '33333333-3333-4333-8333-000000000009' $$, '23514', null, 'nor anything but a pdf');
select lives_ok($$ update app.programmes set prospectus_file = 'bsc-brochure-2027.pdf' where id = '33333333-3333-4333-8333-000000000009' $$, 'a plain pdf name is accepted');
select throws_ok($$ insert into app.programmes (tenant_id, name, level, slug) values ('11111111-1111-4111-8111-000000000001', 'Twin', 'UG', 'draft') $$, '23505', null, 'a slug is unique in a college');
select lives_ok($$ insert into app.programmes (tenant_id, name, level, slug) values ('11111111-1111-4111-8111-000000000002', 'Twin elsewhere', 'UG', 'draft') $$, 'and may repeat in another');
select throws_ok($$ update app.programmes set fees = '[{"label":{"en":"Tuition"},"amount_inr":1000,"per":"year"}]' where id = '33333333-3333-4333-8333-000000000009' $$, '23514', null, 'a fee without its Hindi label is refused');
select throws_ok($$ update app.programmes set fees = '[{"label":{"en":"Tuition","hi":"x"},"amount_inr":-5,"per":"year"}]' where id = '33333333-3333-4333-8333-000000000009' $$, '23514', null, 'a negative fee is refused');
select throws_ok($$ update app.programmes set fees = '[{"label":{"en":"Tuition","hi":"x"},"amount_inr":5,"per":"decade"}]' where id = '33333333-3333-4333-8333-000000000009' $$, '23514', null, 'an unknown fee period is refused');
select throws_ok($$ update app.programmes set requirements = '["plain string"]' where id = '33333333-3333-4333-8333-000000000009' $$, '23514', null, 'a requirement must be bilingual');
select throws_ok($$ update app.programmes set eligibility_rule = '{"min_percent": 50}' where id = '33333333-3333-4333-8333-000000000009' $$, '23514', null, 'an eligibility rule needs its qualification in both languages');
select lives_ok($$ update app.programmes set
    fees = '[{"label":{"en":"Tuition","hi":"x"},"amount_inr":45000,"per":"year"}]',
    scholarships = '[{"name":{"en":"Merit","hi":"y"},"detail":{"en":"For 90 percent","hi":"z"}}]',
    requirements = '[{"en":"Marksheet","hi":"w"}]',
    eligibility_rule = '{"qualification":{"en":"Class 12","hi":"v"},"min_percent":50,"subjects":[{"name":{"en":"Maths","hi":"u"},"min_percent":55}]}'
  where id = '33333333-3333-4333-8333-000000000009' $$, 'complete fees, scholarships, requirements and eligibility are accepted');
insert into app.programmes (id, tenant_id, name, level, deleted_at, slug, name_hi, summary, listed) values
  ('33333333-3333-4333-8333-000000000008', '11111111-1111-4111-8111-000000000001', 'Deleted listed', 'UG', now(), 'gone', 'h', '{"en":"a","hi":"b"}', true);
insert into app.programmes (id, tenant_id, name, level) values ('33333333-3333-4333-8333-000000000007', '11111111-1111-4111-8111-000000000001', 'Never listed', 'UG');

-- ---- B. anon ------------------------------------------------------------------------------------------------------
select is(
  (select string_agg(p.proname::text, ',' order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'api' and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('public', p.oid, 'execute'))),
  'log_access_denied,parent_path_status,public_intakes,public_notice,public_parent_notice,public_programmes', 'anon can execute exactly the public reads (the catalogue, the parent notice, whether the parent path is open) and the refusal logger');
select is((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'api' and p.proname like 'svc\_%' and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))), 0::bigint, 'no service function is open to anon or authenticated');
select is(pg_temp.call('anon', null, null, 'select count(*)::text from app.programmes'), 'error:42501', 'anon cannot read the programmes table');
select is(pg_temp.call('anon', null, null, 'select count(*)::text from app.leads'), 'error:42501', 'anon cannot read leads');
select is(pg_temp.call('anon', null, null, 'select count(*)::text from app.consents'), 'error:42501', 'anon cannot read consents');
select is(pg_temp.call('anon', null, null, 'select count(*)::text from app.consent_notices'), 'error:42501', 'anon cannot read the notice table directly');
select is(pg_temp.call('anon', null, null, 'select jsonb_array_length(api.public_programmes())::text'), '1', 'anon sees the one listed programme: not the draft, the deleted one or the other college''s');
select is(pg_temp.call('anon', null, null, $$ select api.public_programmes() -> 0 ->> 'slug' $$), 'draft', 'its slug is the page address');
select is(
  pg_temp.call('anon', null, null, $$ select string_agg(k, ',' order by k) from jsonb_object_keys(api.public_programmes() -> 0) k $$),
  'documents,duration_months,eligibility,entrance_basis,entrance_basis_hi,fees,id,level,name,prospectus_file,scholarships,slug,summary',
  'only catalogue fields leave the database: no tenant, no author, no timestamps, no deleted flag');
select is(pg_temp.call('anon', null, null, $$ select api.public_programmes() -> 0 -> 'name' ->> 'hi' $$), 'Hindi', 'the Hindi name is there');
insert into app.intakes (tenant_id, academic_year, opens_on, closes_on) values ('11111111-1111-4111-8111-000000000001', '2027-28', '2027-01-10', '2027-06-30');
insert into app.intakes (tenant_id, academic_year, deleted_at) values ('11111111-1111-4111-8111-000000000001', '2020-21', now());
select is(pg_temp.call('anon', null, null, 'select jsonb_array_length(api.public_intakes())::text'), '1', 'anon sees the live intake, not the deleted one');
select is(pg_temp.call('anon', null, null, $$ select api.public_intakes() -> 0 ->> 'closes_on' $$), '2027-06-30', 'with its closing date');
select is(pg_temp.call('anon', null, null, $$ select coalesce(api.public_notice('en')::text, 'null') $$), 'null', 'no notice published yet: null, not an error');
insert into app.consent_notices (tenant_id, version, language, body) values
  ('11111111-1111-4111-8111-000000000001', 1, 'en', '{"title":"Old","intro":"i","withdrawal":"w","fields":[{"key":"name","label":"Name"}],"purposes":[{"purpose":"counselling_contact","label":"l","detail":"d","required":true}]}'),
  ('11111111-1111-4111-8111-000000000001', 2, 'en', '{"title":"New","intro":"i","withdrawal":"w","fields":[{"key":"name","label":"Name"}],"purposes":[{"purpose":"counselling_contact","label":"l","detail":"d","required":true}]}'),
  ('11111111-1111-4111-8111-000000000001', 1, 'hi', '{"title":"Hindi","intro":"i","withdrawal":"w","fields":[{"key":"name","label":"Name"}],"purposes":[{"purpose":"counselling_contact","label":"l","detail":"d","required":true}]}');
select is(pg_temp.call('anon', null, null, $$ select api.public_notice('en') -> 'body' ->> 'title' $$), 'New', 'the newest version is the one on offer');
select is(pg_temp.call('anon', null, null, $$ select api.public_notice('hi') -> 'body' ->> 'title' $$), 'Hindi', 'and the Hindi one in its language');
select is(pg_temp.call('anon', null, null, $$ select coalesce(api.public_notice('fr')::text, 'null') $$), 'null', 'an unknown language gets null');

-- ---- C. Setup -----------------------------------------------------------------------------------------------------
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', 'aal2', $$ select jsonb_array_length(api.list_programmes())::text $$), '2', 'staff list every programme of the college, listed or not, but not the deleted one or the other college''s');
select is(pg_temp.call('authenticated', '55555555-5555-4555-8555-000000000001', 'aal1', $$ select jsonb_array_length(api.list_programmes())::text $$), '0', 'an account holder gets an empty admin list');
select is(pg_temp.call('anon', null, null, $$ select api.list_programmes()::text $$), 'error:42501', 'anon cannot call the admin list');
create function pg_temp.new_programme(p_name text) returns text language sql as $fn$
  select format($$ select api.save_programme(%L::jsonb)::text $$, jsonb_build_object('name', p_name, 'level', 'UG', 'duration_months', 36)::text)
$fn$;
select matches(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', 'aal2', pg_temp.new_programme('BA Economics')), '^[0-9a-f-]{36}$', 'an administrator at aal2 adds a programme');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', 'aal1', pg_temp.new_programme('BA History')), 'error:42501', 'the same administrator at aal1 is refused');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000002', 'aal2', pg_temp.new_programme('BA Civics')), 'error:42501', 'a counsellor is refused');
select is(pg_temp.call('authenticated', '55555555-5555-4555-8555-000000000001', 'aal2', pg_temp.new_programme('BA Civics')), 'error:42501', 'an account holder is refused');
select is(pg_temp.call('anon', null, null, pg_temp.new_programme('BA Civics')), 'error:42501', 'anon is refused');
select is(
  pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', 'aal2',
    format($$ select api.save_programme(%L::jsonb)::text $$, jsonb_build_object('id', '33333333-3333-4333-8333-000000000007', 'name', 'Never listed', 'level', 'UG', 'listed', true)::text)),
  'error:23514', 'listing an incomplete programme through Setup is refused by the database');
select is(
  pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', 'aal2',
    format($$ select api.save_programme(%L::jsonb)::text $$, jsonb_build_object('id', '33333333-3333-4333-8333-000000000007', 'name', 'Never listed', 'name_hi', 'Hindi name', 'slug', 'never-listed', 'level', 'UG',
      'summary', jsonb_build_object('en', 'A', 'hi', 'B'), 'listed', true)::text)),
  '33333333-3333-4333-8333-000000000007', 'a complete programme is edited and listed');
select is(pg_temp.call('anon', null, null, 'select jsonb_array_length(api.public_programmes())::text'), '2', 'it now shows to anon');
select is(
  pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', 'aal2',
    format($$ select api.save_programme(%L::jsonb)::text $$, jsonb_build_object('id', '33333333-3333-4333-8333-000000000007', 'name', 'Never listed', 'level', 'UG', 'entrance_basis', 'Class 12 marks')::text)),
  'error:23514', 'Setup cannot save how admission is decided in one language only');
select is(
  pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', 'aal2',
    format($$ select api.save_programme(%L::jsonb)::text $$, jsonb_build_object('id', '33333333-3333-4333-8333-000000000007', 'name', 'Never listed', 'name_hi', 'Hindi name', 'slug', 'never-listed', 'level', 'UG',
      'summary', jsonb_build_object('en', 'A', 'hi', 'B'), 'entrance_basis', 'Class 12 marks', 'entrance_basis_hi', 'कक्षा 12 के अंक', 'listed', true)::text)),
  '33333333-3333-4333-8333-000000000007', 'but saves it in both');
select is(pg_temp.call('anon', null, null, $$ select api.public_programmes() -> 1 ->> 'entrance_basis_hi' $$), 'कक्षा 12 के अंक', 'and anon reads the Hindi text');
select is(
  pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000002', 'aal2',
    format($$ select api.save_programme(%L::jsonb)::text $$, jsonb_build_object('id', '33333333-3333-4333-8333-000000000007', 'name', 'Hijacked', 'level', 'UG')::text)),
  'error:42501', 'a counsellor cannot edit a programme');
select is((select name from app.programmes where id = '33333333-3333-4333-8333-000000000007'), 'Never listed', 'and nothing changed');
select is(
  pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', 'aal2',
    format($$ select api.save_programme(%L::jsonb)::text $$, jsonb_build_object('id', gen_random_uuid(), 'name', 'Ghost', 'level', 'UG')::text)),
  'error:42501', 'editing an id that does not exist is the same refusal');
select matches(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', 'aal2', format($$ select api.save_intake(%L::jsonb)::text $$, jsonb_build_object('academic_year', '2028-29', 'opens_on', '2028-01-05', 'closes_on', '2028-06-30')::text)), '^[0-9a-f-]{36}$', 'an administrator adds an intake');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000002', 'aal2', format($$ select api.save_intake(%L::jsonb)::text $$, jsonb_build_object('academic_year', '2029-30')::text)), 'error:42501', 'a counsellor cannot add one');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', 'aal2', format($$ select api.save_intake(%L::jsonb)::text $$, jsonb_build_object('academic_year', '2029-30', 'opens_on', '2029-06-30', 'closes_on', '2029-01-05')::text)), 'error:23514', 'an intake that closes before it opens is refused');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', 'aal2', $$ select jsonb_array_length(api.list_intakes())::text $$), '2', 'staff list the live intakes');
select is((select count(*) from app.audit_log where table_name = 'programmes' and action = 'update' and actor_id = '44444444-4444-4444-8444-000000000001'), 2::bigint, 'each programme change that was saved (two: listing it, then adding how admission is decided) is audited with the administrator as actor');
select is((select count(*) from app.audit_log where table_name = 'intakes' and action = 'insert' and actor_id = '44444444-4444-4444-8444-000000000001'), 1::bigint, 'and an intake change');

-- ---- D. one list of required documents (R2-M5) -----------------------------------------------------------------------
update app.programmes set required_documents = '[{"type":"photo","for":"all"},{"type":"passport","for":"nri_foreign"}]' where id = '33333333-3333-4333-8333-000000000007';
select is(pg_temp.call('anon', null, null, $$ select api.public_programmes() -> 1 ->> 'documents' $$)::jsonb, '[{"type":"photo","for":"all"},{"type":"passport","for":"nri_foreign"}]'::jsonb, 'the public page gets the list kept in Setup, Documents');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', 'aal2', $$ select (select p from jsonb_array_elements(api.list_programmes()) p where p ->> 'slug' = 'never-listed') ->> 'documents' $$)::jsonb, '[{"type":"photo","for":"all"},{"type":"passport","for":"nri_foreign"}]'::jsonb, 'and so does the Setup list of programmes');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', 'aal2', $$ select bool_or(p ? 'requirements')::text from jsonb_array_elements(api.list_programmes()) p $$), 'false', 'which no longer returns the old text');
update app.programmes set requirements = '[{"en":"Old","hi":"w"}]' where id = '33333333-3333-4333-8333-000000000007';
select is(
  pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', 'aal2',
    format($$ select api.save_programme(%L::jsonb)::text $$, jsonb_build_object('id', '33333333-3333-4333-8333-000000000007', 'name', 'Never listed', 'level', 'UG', 'requirements', jsonb_build_array(jsonb_build_object('en', 'New', 'hi', 'w')))::text)),
  '33333333-3333-4333-8333-000000000007', 'a save that still sends the old text is accepted');
select is((select requirements from app.programmes where id = '33333333-3333-4333-8333-000000000007'), '[{"en":"Old","hi":"w"}]'::jsonb, 'and leaves the column as it was');
select is(
  pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000001', 'aal2',
    format($$ select api.save_programme(%L::jsonb)::text $$, jsonb_build_object('name', 'BA New', 'level', 'UG', 'requirements', jsonb_build_array(jsonb_build_object('en', 'New', 'hi', 'w')))::text)) ~ '^[0-9a-f-]{36}$', true, 'a new programme too');
select is((select requirements from app.programmes where name = 'BA New'), '[]'::jsonb, 'gets none');

select * from finish();
rollback;
