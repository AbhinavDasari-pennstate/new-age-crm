-- R2-M5: scrutiny from the first decision to "documents complete" (blueprint 7.13): what an application waits for, every code of
-- every function, what is mandatory, the applicant's task, the message, taking a file back, history and audit.
begin;
select plan(145);
create function pg_temp.val(p_sub uuid, p_stmt text, p_aal text default 'aal2') returns text
language plpgsql as $fn$
declare v text; v_state text;
begin
  perform set_config('request.jwt.claims', jsonb_strip_nulls(jsonb_build_object('role', case when p_sub is null then 'anon' else 'authenticated' end, 'sub', p_sub, 'aal', p_aal))::text, true);
  begin
    execute format('set local role %I', case when p_sub is null then 'anon' else 'authenticated' end);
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
-- What the row rules let the person read, as every api function reads (app_owner, forced row level security).
create function pg_temp.policy(p_sub uuid, p_stmt text) returns text
language plpgsql as $fn$
declare v text;
begin
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', p_sub, 'aal', 'aal2')::text, true);
  set local role app_owner;
  execute p_stmt into v;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return v;
end
$fn$;
create function pg_temp.uid(p int) returns uuid language sql immutable as $$ select ('00000000-0000-4000-8000-' || lpad(p::text, 12, '0'))::uuid $$;
-- A call of an api function by a person, as jsonb. An error comes back as {"code": "error:..."}.
create function pg_temp.call(p_sub int, p_call text, p_aal text default 'aal2') returns jsonb
language sql as $fn$
  select case when v like 'error:%' then jsonb_build_object('code', v, 'status', v) else v::jsonb end
  from pg_temp.val(case when p_sub is not null then pg_temp.uid(p_sub) end, format('select (%s)::text', p_call), p_aal) v
$fn$;
create function pg_temp.open(p_sub int, p_app int, p_type text default null) returns jsonb language sql as $$
  select pg_temp.call(p_sub, format('api.scrutiny_application(%L, %L)', pg_temp.uid(p_app), p_type)) $$;
create function pg_temp.decide(p_sub int, p_doc int, p_decision text, p_reason text default null, p_note text default null, p_expected text default 'pending') returns text language sql as $$
  select pg_temp.call(p_sub, format('api.decide_document(%L, %L, %L, %L, %L)', pg_temp.uid(p_doc), p_decision, p_reason, p_note, p_expected)) ->> 'status' $$;
create function pg_temp.ask(p_sub int, p_app int, p_types text[]) returns jsonb language sql as $$
  select pg_temp.call(p_sub, format('api.raise_deficiency(%L, %L::text[])', pg_temp.uid(p_app), p_types)) $$;
create function pg_temp.dropit(p_sub int, p_app int, p_type text) returns text language sql as $$
  select pg_temp.call(p_sub, format('api.drop_deficiency(%L, %L)', pg_temp.uid(p_app), p_type)) ->> 'status' $$;
create function pg_temp.finish(p_sub int, p_app int) returns jsonb language sql as $$
  select pg_temp.call(p_sub, format('api.finish_scrutiny(%L)', pg_temp.uid(p_app))) $$;
create function pg_temp.queue(p_sub int, p_filters jsonb default '{}', p_aal text default 'aal2') returns jsonb language sql as $$
  select pg_temp.call(p_sub, format('api.scrutiny_queue(%L::jsonb)', p_filters), p_aal) $$;
-- The applications of a queue answer by their numbers, in its order; a refusal by its code.
create function pg_temp.ids(p jsonb) returns text language sql as $fn$
  select case when (p ->> 'granted')::boolean then coalesce((select string_agg((right(r.row ->> 'id', 2))::int::text, ',' order by r.n) from jsonb_array_elements(p -> 'rows') with ordinality r(row, n)), '') else p ->> 'code' end
$fn$;
-- A clean, undecided file of a type on an application (the worker's state after a good scan).
create function pg_temp.file(p_doc int, p_app int, p_type text, p_scan text default 'clean') returns void language sql as $$
  insert into app.documents (id, tenant_id, application_id, doc_type, s3_key, scan_status, uploaded_at, content_type, created_by)
  values (pg_temp.uid(p_doc), pg_temp.uid(1), pg_temp.uid(p_app), p_type, case when p_scan = 'clean' then 'documents/' else 'quarantine/' end || pg_temp.uid(p_doc), p_scan, now(), 'application/pdf', pg_temp.uid(201))
$$;

-- College One has programmes P1 (11) and P2 (12). P1 asks every applicant for class 10, an OCI card and a passport of NRI and
-- foreign applicants, and the category, disability and income certificates where they apply; P2 asks for class 12.
insert into auth.users (id, email)
select pg_temp.uid(n), n || '@sc.invalid' from unnest(array[101,102,103,104,105,107,109,110,111,112,113,201,202,203]) n;
insert into app.tenants (id, name) values (pg_temp.uid(1), 'College One'), (pg_temp.uid(2), 'College Two');
insert into app.settings (singleton, tenant_id) values (true, pg_temp.uid(1));
insert into app.programmes (id, tenant_id, name, level, required_documents) values
  (pg_temp.uid(11), pg_temp.uid(1), 'BSc Computing', 'UG',
   '[{"type":"class_10","for":"all"},{"type":"category_certificate","for":"if_applies"},{"type":"pwd_certificate","for":"if_applies"},{"type":"income_certificate","for":"if_applies"},{"type":"passport","for":"nri_foreign"},{"type":"oci_card","for":"nri_foreign"}]'),
  (pg_temp.uid(12), pg_temp.uid(1), 'BA History', 'UG', '[{"type":"class_12","for":"all"}]');
insert into app.intakes (id, tenant_id, academic_year, opens_on) values (pg_temp.uid(21), pg_temp.uid(1), '2027-28', '2020-01-01');
insert into app.teams (id, tenant_id, name) values (pg_temp.uid(31), pg_temp.uid(1), 'Team A');
create temp table staff (n int, role text, programme int);
insert into staff values (101, 'DIR', 11), (102, 'ADM', 11), (103, 'DPO', 11), (104, 'TL', 11), (105, 'CNS', 11), (107, 'TC', 11),
  (109, 'SCR', 11), (110, 'MOF', 11), (111, 'ACC', 11), (112, 'LDR', 11), (113, 'SCR', 12);
insert into app.staff_users (id, tenant_id, name) select pg_temp.uid(n), pg_temp.uid(1), role || ' ' || n from staff;
insert into app.memberships (tenant_id, staff_user_id, role_id, team_id, programme_ids, queue_stages)
select pg_temp.uid(1), pg_temp.uid(s.n), r.id, case when s.role in ('TL', 'CNS', 'TC') then pg_temp.uid(31) end,
       case when s.role in ('TC', 'SCR', 'MOF', 'ACC') then array[pg_temp.uid(s.programme)] else '{}'::uuid[] end,
       case when s.role = 'SCR' then array['fee_paid', 'under_scrutiny'] when s.role in ('TC', 'ACC') then array['new'] else '{}'::text[] end
from staff s join app.roles r on r.code = s.role;
insert into app.stages (tenant_id, code, name_en, name_hi, position, kind, sub_reasons) values (pg_temp.uid(1), 'new', 'New', 'New', 10, 'open', '[]');
insert into app.consent_notices (id, tenant_id, version, language, body) values (pg_temp.uid(91), pg_temp.uid(1), 1, 'hi',
  '{"title":"t","intro":"i","withdrawal":"w","fields":[{"key":"name","label":"Name"}],"purposes":[{"purpose":"counselling_contact","label":"c","detail":"d","required":true},{"purpose":"application_processing","label":"a","detail":"d","required":false}]}');

-- Lead 3nn has application 4nn. 201 is the applicant of lead 301, 202 of lead 302.
create function pg_temp.person(p_n int, p_name text, p_status text, p_programme int default 11, p_tenant int default 1, p_quota text default 'general') returns void language plpgsql as $fn$
begin
  insert into app.leads (id, tenant_id, enquiry_ref, first_name, last_name, owner_id, team_id, stage, interested_programme_ids, dob_declared, phone_masked, phone_bidx, email_bidx)
  values (pg_temp.uid(300 + p_n), pg_temp.uid(p_tenant), 'NA-27-SC' || (300 + p_n), p_name, 'Rao', case when p_tenant = 1 then pg_temp.uid(105) end, case when p_tenant = 1 then pg_temp.uid(31) end, 'new', array[pg_temp.uid(p_programme)], '2000-01-01', '98xxxxxx00', 'bidx-' || p_n, 'mail-' || p_n);
  if p_tenant = 1 then
    insert into app.consents (tenant_id, lead_id, purpose, given_at, notice_id, channel)
    values (pg_temp.uid(1), pg_temp.uid(300 + p_n), 'application_processing', now(), pg_temp.uid(91), 'portal');
    insert into app.applications (id, tenant_id, lead_id, intake_id, programme_ids, status, application_number, quota)
    values (pg_temp.uid(400 + p_n), pg_temp.uid(1), pg_temp.uid(300 + p_n), pg_temp.uid(21), array[pg_temp.uid(p_programme)], p_status, 'APP-' || (400 + p_n), p_quota);
  else
    insert into app.intakes (id, tenant_id, academic_year) values (pg_temp.uid(29), pg_temp.uid(2), '2027-28') on conflict do nothing;
    insert into app.applications (id, tenant_id, lead_id, intake_id, programme_ids, status, application_number)
    values (pg_temp.uid(400 + p_n), pg_temp.uid(2), pg_temp.uid(300 + p_n), pg_temp.uid(29), array[pg_temp.uid(p_programme)], p_status, 'APP-' || (400 + p_n));
  end if;
end
$fn$;
create function pg_temp.own(p_holder int, p_lead int) returns void language sql as $$
  insert into app.account_holders (id, tenant_id, kind) values (pg_temp.uid(p_holder), pg_temp.uid(1), 'self') on conflict do nothing;
  insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view, can_pay, consent_giver)
  values (pg_temp.uid(1), pg_temp.uid(p_holder), pg_temp.uid(p_lead), 'self', true, true, true, true);
$$;
-- The college's own message for this: utility, application processing, no variable.
create function pg_temp.template(p_id int, p_channel text, p_lang text) returns void language sql as $$
  insert into app.templates (id, tenant_id, code, name, channel, language, category, subject, body, variable_count, consent_purpose, wa_template_name, wa_approval_status, dlt_template_id, dlt_header, dlt_category, system_use)
  values (pg_temp.uid(p_id), pg_temp.uid(1), 'ask_' || p_id, 'Documents', p_channel, p_lang, 'utility', case when p_channel = 'email' then 'Documents' end,
    'Please open the Documents page of your application.', 0, 'application_processing',
    case when p_channel = 'whatsapp' then 'docs_asked' end, case when p_channel = 'whatsapp' then 'approved' end,
    case when p_channel = 'sms' then '1107170000000000009' end, case when p_channel = 'sms' then 'NEWAGE' end, case when p_channel = 'sms' then 'service_implicit' end,
    'document_deficiency')
$$;

-- 1 the main path, 2 the mandatory rules (NRI, category, disability), 3 nothing mandatory but class 10, 4 reminders and codes,
-- 5 the merit officer's reopening, 6 no message can go.
select pg_temp.person(1, 'Asha', 'fee_paid');
select pg_temp.person(2, 'Bina', 'under_scrutiny', 11, 1, 'nri');
select pg_temp.person(3, 'Chitra', 'under_scrutiny');
select pg_temp.person(4, 'Divya', 'under_scrutiny');
select pg_temp.person(5, 'Esha', 'under_scrutiny');
select pg_temp.person(6, 'Farah', 'under_scrutiny');
select pg_temp.own(201, 301);
select pg_temp.own(202, 303);
insert into app.application_status_history (tenant_id, application_id, to_status, created_at)
select pg_temp.uid(1), pg_temp.uid(400 + n), case when n = 1 then 'fee_paid' else 'under_scrutiny' end, now() - make_interval(hours => 10 - n)
from generate_series(1, 6) n;
insert into app.applicant_sensitive (lead_id, tenant_id, category, category_certificate_no_enc, pwd_type_enc, passport_no_enc, family_income_enc)
values (pg_temp.uid(302), pg_temp.uid(1), 'obc_ncl', '\x0101', '\x0202', '\x0303', '\x0404'), (pg_temp.uid(301), pg_temp.uid(1), 'gen', null, null, null, null);
insert into app.applicants (lead_id, tenant_id, nationality) values (pg_temp.uid(302), pg_temp.uid(1), 'Indian');
insert into app.academic_records (tenant_id, lead_id, kind, board, school, exam_year, percentage, verification_source)
values (pg_temp.uid(1), pg_temp.uid(301), 'class_10', 'CBSE', 'Model School', 2022, 91.5, 'manual');
create function pg_temp.status(p_app int) returns text language sql as $$
  select status from app.applications where id = pg_temp.uid(p_app) $$;
create function pg_temp.states(p_sub int default 109) returns text language sql as $$
  select string_agg((right(r ->> 'id', 2))::int || ':' || (r ->> 'state') || ':' || (r ->> 'to_check') || ':' || (r ->> 'to_ask'), ' ' order by (right(r ->> 'id', 2))::int)
  from jsonb_array_elements(pg_temp.queue(p_sub) -> 'rows') r
$$;
create function pg_temp.entry(p_answer jsonb, p_type text) returns jsonb language sql as $$
  select e from jsonb_array_elements(p_answer -> 'documents') e where e ->> 'type' = p_type $$;
create function pg_temp.asked(p_app int) returns text language sql as $$
  select coalesce(string_agg(doc_type || ':' || reason_code || ':' || coalesce(resolution, 'open'), ',' order by doc_type, raised_at), '')
  from app.deficiencies where application_id = pg_temp.uid(p_app) $$;

-- ---- what is mandatory, and what each one waits for ----------------------------------------------------------------------------
select is(app.mandatory_documents(pg_temp.uid(401))::text, '{class_10}', 'a general candidate owes only what every applicant owes');
select is(app.mandatory_documents(pg_temp.uid(402))::text, '{category_certificate,class_10,passport,pwd_certificate}',
  'an NRI OBC applicant with a disability also owes the certificates that apply and the passport, but no OCI card');
select is(pg_temp.states(), '1:ask:0:1 2:ask:0:4 3:ask:0:1 4:ask:0:1 5:ask:0:1 6:ask:0:1', 'nothing sent yet: ask for what is missing');
select pg_temp.file(501, 401, 'class_10');
select pg_temp.file(502, 401, 'transfer_certificate', 'pending');
select pg_temp.file(521, 402, 'class_10');
select pg_temp.file(531, 403, 'class_10', 'pending');
update app.documents set uploaded_at = null where id = pg_temp.uid(531);
select is(pg_temp.states(), '1:check:1:0 2:check:1:3 3:ask:0:1 4:ask:0:1 5:ask:0:1 6:ask:0:1', 'a clean file is to check; an unfinished upload is nothing');
update app.documents set uploaded_at = now() where id = pg_temp.uid(531);
select is(pg_temp.states(), '1:check:1:0 2:check:1:3 4:ask:0:1 5:ask:0:1 6:ask:0:1', 'a file being scanned leaves the queue');
select is(pg_temp.ids(pg_temp.queue(109, '{"show":"waiting"}')), '3', 'and is under waiting');
select is(pg_temp.queue(109) ->> 'total', '5', 'the total counts the list shown');
select is((select r - array['id', 'since'] from jsonb_array_elements(pg_temp.queue(109) -> 'rows') r where r ->> 'application_number' = 'APP-401'),
  jsonb_build_object('application_number', 'APP-401', 'first_name', 'Asha', 'last_name', 'Rao', 'programmes', jsonb_build_array(jsonb_build_object('id', pg_temp.uid(11), 'name', jsonb_build_object('en', 'BSc Computing', 'hi', 'BSc Computing'))),
    'academic_year', '2027-28', 'quota', 'general', 'status', 'fee_paid', 'state', 'check', 'to_check', 1, 'to_ask', 0, 'minor', false),
  'a row: who, what and how many, never a document');
select is((select string_agg((right(r ->> 'id', 2))::int::text, ',' order by n) from jsonb_array_elements(pg_temp.queue(109) -> 'rows') with ordinality q(r, n)), '1,2,4,5,6', 'oldest first');
select is(jsonb_array_length(pg_temp.call(109, 'api.scrutiny_queue(''{}''::jsonb, 2, 4)') -> 'rows'), 1, 'and in pages');

-- ---- one application -------------------------------------------------------------------------------------------------------------
create temp table opened as select pg_temp.open(109, 401, 'class_10') as j;
select is((select (j -> 'header') - array['programmes'] from opened),
  jsonb_build_object('id', pg_temp.uid(401), 'lead_id', pg_temp.uid(301), 'application_number', 'APP-401', 'first_name', 'Asha', 'last_name', 'Rao', 'date_of_birth', '2000-01-01', 'academic_year', '2027-28', 'quota', 'general', 'status', 'fee_paid', 'minor', false),
  'the header');
select is((select string_agg(e ->> 'type' || ':' || coalesce(e ->> 'for', '-') || ':' || (e ->> 'mandatory'), ',' order by n) from opened, jsonb_array_elements(j -> 'documents') with ordinality d(e, n)),
  'class_10:all:true,category_certificate:if_applies:false,income_certificate:if_applies:false,pwd_certificate:if_applies:false,transfer_certificate:-:false,passport:nri_foreign:false,oci_card:nri_foreign:false',
  'one entry for each type asked for or sent');
select is((select (pg_temp.entry(j, 'class_10') -> 'document') - array['uploaded_at'] from opened),
  jsonb_build_object('id', pg_temp.uid(501), 'content_type', 'application/pdf', 'source', 'upload', 'issuer', null, 'verification_status', 'pending', 'rejection_code', null, 'rejection_reason', null, 'decided_at', null, 'decided_by_name', null),
  'the file and its decision, no key');
select is((select pg_temp.entry(j, 'transfer_certificate') ->> 'newer' from opened), 'checking', 'a file still being scanned is only said to be coming');
select is((select pg_temp.entry(j, 'transfer_certificate') -> 'document' from opened), 'null'::jsonb, 'and nothing of it is shown');
select is((select j -> 'typed' from opened), '{"board":"CBSE","school":"Model School","year":"2022","percentage":"91.50","subjects":[]}'::jsonb, 'what the applicant wrote about class 10');
select is((select j ->> 'can_finish' from opened), 'false', 'not finished yet');
select is(pg_temp.open(109, 402, 'category_certificate') -> 'typed', '{"category":"obc_ncl","category_certificate_no":"\\x0101"}'::jsonb, 'the category and the sealed number');
select is(pg_temp.open(109, 402, 'passport') -> 'typed', '{"nationality":"Indian","passport_no":"\\x0303"}'::jsonb, 'the scrutiny officer gets the sealed passport number');
select is(pg_temp.open(110, 402, 'passport') -> 'typed', '{"nationality":"Indian","passport_no":"hidden"}'::jsonb, 'the merit officer does not');
select is(pg_temp.open(109, 402, 'income_certificate') -> 'typed', '{"family_income":"\\x0404"}'::jsonb, 'the family income, never a guardian''s');
select is(pg_temp.open(109, 402, 'photo') -> 'typed', '{}'::jsonb, 'nothing for a photograph');
select is(pg_temp.open(109, 402) -> 'typed', 'null'::jsonb, 'and nothing before a document is chosen');
select is((select count(*) from app.audit_log where action = 'privileged_read' and detail ->> 'kind' = 'scrutiny'), 7::bigint, 'one audit row for each opening');
select is((select array_to_string(fields, ',') || '|' || (detail ->> 'type') from app.audit_log where action = 'privileged_read' and detail ->> 'kind' = 'scrutiny' order by id limit 1),
  'class10_board,class10_school,class10_year,class10_percentage,class10_subjects|class_10', 'with the type and the field names');
select is((select detail ->> 'type' || '|' || array_to_string(fields, ',') from app.audit_log where action = 'privileged_read' and detail ->> 'kind' = 'scrutiny' and 'category' = any (fields)),
  'sensitive|category,category_certificate_no', 'a sensitive type is not named; the fields read are');

-- ---- decide ------------------------------------------------------------------------------------------------------------------------
select is((select string_agg(x, ',') from (values (pg_temp.decide(109, 501, 'seen')), (pg_temp.decide(109, 501, 'rejected')), (pg_temp.decide(109, 501, 'rejected', 'missing')),
    (pg_temp.decide(109, 501, 'rejected', 'bogus')), (pg_temp.decide(109, 501, 'rejected', 'other', '  ')), (pg_temp.decide(109, 501, 'rejected', 'unclear', repeat('a', 201))),
    (pg_temp.decide(109, 501, 'rejected', 'unclear', E'a\nb')), (pg_temp.decide(109, 501, 'verified', null, null, 'maybe'))) v(x)),
  'bad_input,bad_input,bad_input,bad_input,bad_input,bad_input,bad_input,bad_input', 'bad input');
select is(pg_temp.decide(109, 501, 'rejected', 'other', 'number 2345 6789 0124'), 'aadhaar', 'no Aadhaar number in the officer''s words');
select is(pg_temp.decide(109, 599, 'verified'), 'no_access', 'a file that is not there');
select is(pg_temp.decide(109, 502, 'verified'), 'not_ready', 'a file still being scanned');
select is(pg_temp.decide(109, 501, 'verified', null, null, 'rejected'), 'changed', 'somebody else decided, says the expected state');
select is(pg_temp.status(401), 'fee_paid', 'no refusal moved it');
select is(pg_temp.decide(109, 501, 'rejected', 'cut_off', '  The bottom is missing.  '), 'rejected', 'rejected');
select is((select concat_ws('|', verification_status, rejection_code, rejection_reason, verified_by = pg_temp.uid(109), decided_at is not null) from app.documents where id = pg_temp.uid(501)),
  'rejected|cut_off|The bottom is missing.|t|t', 'who, when, why');
select is(pg_temp.status(401), 'under_scrutiny', 'the first decision moves a paid application into scrutiny');
select is((select count(*) from app.application_status_history where application_id = pg_temp.uid(401) and from_status = 'fee_paid' and to_status = 'under_scrutiny' and actor_id = pg_temp.uid(109)), 1::bigint, 'with a history row');
select is(pg_temp.decide(109, 501, 'verified'), 'changed', 'a second officer working from the old screen is told so');
select is(pg_temp.decide(109, 501, 'verified', 'unclear', 'ignored', 'rejected'), 'verified', 'a decision can be changed while in scrutiny');
select is((select concat_ws('|', verification_status, coalesce(rejection_code, '-'), coalesce(rejection_reason, '-')) from app.documents where id = pg_temp.uid(501)), 'verified|-|-', 'and keeps no old reason');
update app.documents set deleted_at = now() where id = pg_temp.uid(501);
select is(pg_temp.decide(109, 501, 'verified', null, null, 'verified'), 'changed', 'a file the person replaced');
update app.documents set deleted_at = null where id = pg_temp.uid(501);
select ok((select count(*) from app.audit_log where table_name = 'documents' and action = 'update' and actor_id = pg_temp.uid(109) and 'verification_status' = any (fields)) = 2, 'each decision is an audit row');

-- ---- ask ---------------------------------------------------------------------------------------------------------------------------
select is((select string_agg(x ->> 'status', ',') from (values (pg_temp.ask(109, 401, '{}')), (pg_temp.ask(109, 401, array['nothing'])), (pg_temp.ask(109, 401, null)), (pg_temp.ask(109, 401, array['photo', null]))) v(x)),
  'bad_input,bad_input,bad_input,bad_input', 'bad input');
select is(pg_temp.ask(109, 401, array['class_10', 'transfer_certificate']) ->> 'status', 'nothing_new', 'not for a verified file or one being scanned');
select pg_temp.file(522, 402, 'photo');
select is(pg_temp.ask(109, 402, array['photo']) ->> 'status', 'nothing_new', 'nor for an undecided one');
select is(pg_temp.decide(109, 522, 'rejected', 'wrong_person'), 'rejected', 'the photograph is turned down');
select is(pg_temp.ask(109, 402, array['photo', 'category_certificate', 'photo']), '{"status":"raised","count":2,"message":"no_template"}'::jsonb, 'asked, though no message can go');
select is(pg_temp.asked(402), 'category_certificate:missing:open,photo:wrong_person:open', 'the file''s own reason, else missing');
select is((select send_code || '|' || coalesce(send_id::text, '-') || '|' || (raised_by = pg_temp.uid(109))::text from app.deficiencies where application_id = pg_temp.uid(402) limit 1), 'no_template|-|true', 'the task stands and says why');
select is((pg_temp.entry(pg_temp.open(109, 402), 'category_certificate') -> 'deficiency') - 'raised_at'::text, '{"reason_code":"missing","note":null,"message":"none","code":"no_template"}'::jsonb, 'as the page shows it');
select is((select count(*) from app.audit_log where table_name = 'deficiencies' and action = 'insert'), 2::bigint, 'an audit row for each');

select pg_temp.template(601, 'sms', 'en');
select pg_temp.template(602, 'email', 'hi');
select pg_temp.template(603, 'whatsapp', 'en');
select pg_temp.template(604, 'whatsapp', 'hi');
select is(pg_temp.ask(109, 402, array['photo', 'category_certificate']), '{"status":"raised","count":2,"message":"queued"}'::jsonb,
  'no message went, so the same again asks and sends');
select is(pg_temp.ask(109, 402, array['photo', 'category_certificate']), '{"status":"nothing_new","count":0}'::jsonb, 'the same again sends nothing while a message waits');
select is(pg_temp.ask(109, 401, array['passport', 'oci_card']) ->> 'message', 'queued', 'a new task queues the message');
select is((select template_id from app.message_sends where lead_id = pg_temp.uid(301)), pg_temp.uid(604), 'in the language of the notice, WhatsApp first');
select is((select count(*) from app.message_sends where lead_id = pg_temp.uid(301)), 1::bigint, 'one for the whole call');
select is((select count(*) from app.deficiencies d join app.message_sends s on s.id = d.send_id where d.application_id = pg_temp.uid(401)), 2::bigint, 'both tasks name it');
select is(pg_temp.entry(pg_temp.open(109, 401), 'passport') -> 'deficiency' ->> 'message', 'queued', 'queued');
update app.message_sends set status = 'sent', sent_at = now();
select is(pg_temp.entry(pg_temp.open(109, 401), 'passport') -> 'deficiency' ->> 'message', 'sent', 'sent');
update app.message_sends set status = 'failed', cancel_code = 'dnd';
select is((pg_temp.entry(pg_temp.open(109, 401), 'passport') -> 'deficiency') - array['raised_at', 'reason_code', 'note'], '{"message":"failed","code":"dnd"}'::jsonb, 'failed, and why');
update app.documents set verification_status = 'pending' where id = pg_temp.uid(522);
select pg_temp.decide(109, 522, 'rejected', 'unclear');
select is(pg_temp.ask(109, 402, array['photo']) ->> 'count', '1', 'another reason for the same file is a new message');
select is(pg_temp.asked(402), 'category_certificate:missing:open,photo:unclear:open', 'on the same task');
insert into app.consents (tenant_id, lead_id, purpose, withdrawn_at, notice_id, channel) values (pg_temp.uid(1), pg_temp.uid(306), 'application_processing', now(), pg_temp.uid(91), 'portal');
select is(pg_temp.ask(109, 406, array['class_10']), '{"status":"raised","count":1,"message":"withdrawn"}'::jsonb, 'a withdrawn consent leaves the task and sends nothing');

-- ---- drop --------------------------------------------------------------------------------------------------------------------------
select is(pg_temp.dropit(109, 401, 'oci_card'), 'dropped', 'the college no longer needs it');
select is(pg_temp.dropit(109, 401, 'oci_card'), 'not_found', 'once');
select is(pg_temp.asked(401), 'oci_card:missing:dropped,passport:missing:open', 'kept as dropped');

-- ---- a clean file or a verified one closes the task ----------------------------------------------------------------------------
select pg_temp.file(503, 401, 'passport', 'pending');
select is(pg_temp.asked(401), 'oci_card:missing:dropped,passport:missing:open', 'a file still being scanned closes nothing');
update app.documents set scan_status = 'clean', s3_key = 'documents/x503' where id = pg_temp.uid(503);
select is(pg_temp.asked(401), 'oci_card:missing:dropped,passport:missing:sent', 'a clean one does');
select is((select string_agg(x, ' ') from (values (pg_temp.states())) v(x)) like '1:check:1:0 %', true, 'and the application comes back to be checked');
select is(pg_temp.decide(109, 521, 'rejected', 'unclear'), 'rejected', 'rejecting');
select is(pg_temp.asked(402), 'category_certificate:missing:open,photo:unclear:open', 'alone asks nothing');
select pg_temp.ask(109, 402, array['class_10']);
select is(pg_temp.decide(109, 521, 'verified', null, null, 'rejected'), 'verified', 'the officer changes their mind');
select is((select resolution from app.deficiencies where application_id = pg_temp.uid(402) and doc_type = 'class_10'), 'sent', 'and the task closes');

-- ---- finish ------------------------------------------------------------------------------------------------------------------------
select is(pg_temp.finish(109, 401) - 'missing', '{"status":"incomplete"}'::jsonb, 'not with a file still undecided');
select is(pg_temp.finish(109, 402) -> 'missing', '["category_certificate","passport","photo","pwd_certificate"]'::jsonb, 'what is missing, mandatory or asked for');
select is(pg_temp.decide(109, 503, 'verified'), 'verified', 'the passport is verified');
update app.documents set scan_status = 'refused', s3_key = 'quarantine/x502' where id = pg_temp.uid(502);
select is(pg_temp.open(109, 401) ->> 'can_finish', 'true', 'everything mandatory verified, nothing undecided, nothing asked');
select is(pg_temp.states() like '1:finish:0:0 %', true, 'ready to finish');
select is(pg_temp.finish(109, 401), '{"status":"finished","missing":[]}'::jsonb, 'finished');
select is(pg_temp.status(401), 'docs_verified', 'documents verified');
select is((select count(*) from app.application_status_history where application_id = pg_temp.uid(401) and from_status = 'under_scrutiny' and to_status = 'docs_verified' and actor_id = pg_temp.uid(109)), 1::bigint, 'with its history row');
select is(pg_temp.finish(109, 401) ->> 'status', 'closed', 'the second of two finishes is told it is closed');
select is((select string_agg(x, ',') from (values (pg_temp.decide(109, 503, 'rejected', 'unclear', null, 'verified')), (pg_temp.ask(109, 401, array['photo']) ->> 'status'), (pg_temp.dropit(109, 401, 'photo'))) v(x)),
  'closed,closed,closed', 'and the officer has no more say');
select is(pg_temp.ids(pg_temp.queue(109)) ~ '(^|,)1(,|$)', false, 'it left the queue');
select is(pg_temp.open(109, 401) ->> 'code', 'closed', 'and the officer''s sight');

-- the merit officer alone can reopen it
select pg_temp.file(551, 405, 'class_10');
select pg_temp.decide(109, 551, 'verified');
select is(pg_temp.finish(109, 405) ->> 'status', 'finished', 'another is finished');
select is(pg_temp.ask(110, 405, array['photo']) ->> 'status', 'closed', 'nothing is asked of a finished one');
select is(pg_temp.decide(110, 551, 'rejected', 'wrong_document', null, 'verified'), 'rejected', 'the merit officer turns a file down');
select is(pg_temp.status(405), 'under_scrutiny', 'it goes back to scrutiny');
select is((select count(*) from app.application_status_history where application_id = pg_temp.uid(405) and from_status = 'docs_verified' and to_status = 'under_scrutiny'), 1::bigint, 'with a history row');
update app.applications set status = 'under_review' where id = pg_temp.uid(405);
select is(pg_temp.decide(110, 551, 'verified', null, null, 'rejected'), 'closed', 'no decision after review began');

-- ---- the applicant -----------------------------------------------------------------------------------------------------------------
select pg_temp.ask(109, 403, array['category_certificate']);
select is((select (a -> 'asked' -> 0) - 'raised_at' from jsonb_array_elements(pg_temp.call(202, 'api.my_documents()') -> 'applications') a),
  '{"type":"category_certificate","reason_code":"missing","note":null}'::jsonb, 'the applicant sees what is asked');
select pg_temp.decide(109, 531, 'verified');
update app.documents set scan_status = 'clean', s3_key = 'documents/x531' where id = pg_temp.uid(531);
select pg_temp.decide(109, 531, 'rejected', 'pages_missing', 'Page 2.');
select is((select d ->> 'rejection_code' || '|' || (d ->> 'rejection_reason') from jsonb_array_elements(pg_temp.call(202, 'api.my_documents()') -> 'applications' -> 0 -> 'documents') d),
  'pages_missing|Page 2.', 'and why a file was turned down');

select pg_temp.file(561, 404, 'class_10');
select pg_temp.file(562, 404, 'photo');
select pg_temp.own(203, 304);
create function pg_temp.take(p_sub int, p_doc int) returns text language sql as $$
  select pg_temp.call(p_sub, format('api.remove_document(%L)', pg_temp.uid(p_doc))) ->> 'status' $$;
select is(pg_temp.take(202, 562), 'denied', 'not another person''s file');
select is(pg_temp.take(109, 562), 'denied', 'nor an officer');
select is(pg_temp.take(203, 599), 'denied', 'nor one that is not there');
select is(pg_temp.take(203, 562), 'removed', 'the owner takes back an undecided file');
select ok((select deleted_at is not null from app.documents where id = pg_temp.uid(562))
  and (select count(*) = 2 from app.file_deletions where s3_key like '%' || pg_temp.uid(562)), 'and it goes to the deletion queue');
select is(pg_temp.take(203, 562), 'removed', 'again is the same answer');
select pg_temp.decide(109, 561, 'verified');
select pg_temp.file(563, 404, 'photo');
select is(pg_temp.take(203, 563), 'too_late', 'no file goes once a decision is made');
update app.applications set status = 'docs_verified' where id = pg_temp.uid(404);
select is(pg_temp.take(203, 563), 'closed', 'nor after scrutiny');
select is((select string_agg(coalesce(app.documents_shut(pg_temp.uid(404)), 'open'), ',')), 'closed', 'files are shut from documents verified on');
update app.applications set status = s from (values (403, 'submitted'), (404, 'fee_paid'), (405, 'under_scrutiny'), (406, 'accepted')) v(n, s) where id = pg_temp.uid(v.n);
select is((select string_agg(coalesce(app.documents_shut(pg_temp.uid(n)), 'open'), ',' order by n) from unnest(array[403, 404, 405, 406]) n), 'open,open,open,closed',
  'and taken while the application is sent, paid or in scrutiny');

-- the retention clock counts the applicant's tasks
update app.deficiencies set updated_at = now() + interval '1 day' where application_id = pg_temp.uid(406);
select is(app.application_last_processing(pg_temp.uid(306)), now() + interval '1 day', 'a task is processing about the person');

-- ---- a waiting message is checked as it leaves --------------------------------------------------------------------------------
select pg_temp.person(n, 'Gita ' || n, 'under_scrutiny') from generate_series(7, 15) n;
create function pg_temp.sends(p_n int) returns text language sql as $$
  select coalesce(string_agg(status || coalesce(':' || cancel_code, ''), ',' order by status, cancel_code), '') from app.message_sends where lead_id = pg_temp.uid(300 + p_n) $$;
-- Why the one waiting message would not leave now.
create function pg_temp.why(p_n int) returns text language sql as $$
  select coalesce(app.queued_send_block_reason(s, now()), 'goes') from app.message_sends s where s.lead_id = pg_temp.uid(300 + p_n) and s.status = 'queued' $$;
select pg_temp.ask(109, 407, array['photo']);
select pg_temp.ask(109, 408, array['class_10', 'photo']);
select pg_temp.ask(109, n, array['photo']) from generate_series(409, 412) n;
select pg_temp.file(571, 407, 'photo');
select pg_temp.file(581, 408, 'photo');
select is(pg_temp.why(7), 'nothing_asked', 'the file came before the message left: nothing is asked for any more');
select is(pg_temp.why(8), 'goes', 'one of two is still asked for: it goes');
select is(pg_temp.dropit(109, 409, 'photo') || ' ' || pg_temp.why(9), 'dropped nothing_asked', 'the college no longer needs it');
update app.applications set status = 'accepted' where id = pg_temp.uid(410);
select is(pg_temp.why(10), 'nothing_asked', 'the application has left scrutiny');
update app.applications set status = 'fee_paid' where id = pg_temp.uid(410);
select is(pg_temp.why(10), 'goes', 'a paid one is still in it');
update app.applications set deleted_at = now() where id = pg_temp.uid(410);
select is(pg_temp.why(10), 'nothing_asked', 'or it was removed');
update app.leads set restricted_at = now(), erasure_state = 'restricted', erase_after = current_date + 400 where id = pg_temp.uid(311);
select is(pg_temp.sends(11) in ('queued', 'cancelled:lead_unavailable'), true, 'a restricted profile');
select is(coalesce(pg_temp.why(11), 'lead_unavailable'), 'lead_unavailable', 'is not written to');
insert into app.consents (tenant_id, lead_id, purpose, withdrawn_at, notice_id, channel) values (pg_temp.uid(1), pg_temp.uid(312), 'application_processing', now(), pg_temp.uid(91), 'portal');
select is(coalesce(pg_temp.why(12), 'withdrawn'), 'withdrawn', 'nor a consent taken back after it was queued');
select pg_temp.ask(109, 415, array['photo']);
update app.leads set frozen_at = now() where id = pg_temp.uid(315);
select is(coalesce(pg_temp.why(15), pg_temp.sends(15)), 'lead_unavailable', 'nor a frozen one');
select is(pg_temp.ask(109, 413, array['class_10']) ->> 'message', 'queued', 'asked once');
select is(pg_temp.ask(109, 413, array['class_10', 'photo']), '{"status":"raised","count":1,"message":"queued"}'::jsonb, 'and again while that message waits');
select is(pg_temp.sends(13), 'queued', 'one message waits, not two');
select is((select count(distinct send_id) || ' ' || count(*) from app.deficiencies where application_id = pg_temp.uid(413)), '1 2', 'and both tasks name it');
select is(pg_temp.dropit(109, 413, 'class_10') || ' ' || pg_temp.why(13), 'dropped goes', 'so it goes while the second is asked for');
-- A waiting message that would not leave does not stand for a new one.
select pg_temp.ask(109, 414, array['class_10']);
select pg_temp.dropit(109, 414, 'class_10');
select pg_temp.ask(109, 414, array['photo']);
select is(pg_temp.sends(14), 'cancelled:nothing_asked,queued', 'the dead one is closed and one new one waits');
select api.svc_claim_sends(100);
select is(pg_temp.sends(7), 'cancelled:nothing_asked', 'the worker does not send what is no longer asked');

-- ---- asking again when no message went ----------------------------------------------------------------------------------------
select pg_temp.person(n, 'Hema ' || n, 'under_scrutiny') from generate_series(16, 24) n;
insert into app.lead_contact (lead_id, tenant_id, phone_enc, email_enc) select pg_temp.uid(300 + n), pg_temp.uid(1), '\x01', '\x02' from generate_series(16, 24) n;
create function pg_temp.consent(p_n int, p_on boolean) returns void language sql as $$
  insert into app.consents (tenant_id, lead_id, purpose, given_at, withdrawn_at, notice_id, channel)
  values (pg_temp.uid(1), pg_temp.uid(300 + p_n), 'application_processing', case when p_on then now() end, case when p_on then null else now() end, pg_temp.uid(91), 'portal') $$;
select pg_temp.ask(109, 416, array['photo']);
select pg_temp.consent(16, false);
select api.svc_claim_sends(100);
select is(pg_temp.sends(16), 'cancelled:withdrawn', 'the message is stopped as it leaves');
select pg_temp.consent(16, true);
select is(pg_temp.ask(109, 416, array['photo']), '{"status":"raised","count":1,"message":"queued"}'::jsonb, 'so the same again sends a new one');
select is(pg_temp.ask(109, 416, array['photo']) ->> 'status', 'nothing_new', 'not while it waits');
update app.message_sends set status = 'sending', claimed_at = now() where lead_id = pg_temp.uid(316) and status = 'queued';
select is(pg_temp.ask(109, 416, array['photo']) ->> 'status', 'nothing_new', 'nor while it is being sent');
update app.message_sends set status = 'sent', sent_at = now() where lead_id = pg_temp.uid(316) and status = 'sending';
select is(pg_temp.ask(109, 416, array['photo']) ->> 'status', 'nothing_new', 'nor once it has gone');
update app.message_sends set status = 'failed', cancel_code = 'dnd' where lead_id = pg_temp.uid(316) and status = 'sent';
select is(pg_temp.ask(109, 416, array['photo']) ->> 'message', 'queued', 'a failed one is asked again');
-- One asked before there was a template, another after: the one message stands for both.
update app.templates set active = false where system_use = 'document_deficiency';
select is(pg_temp.ask(109, 417, array['photo']) ->> 'message', 'no_template', 'asked with no template');
update app.templates set active = true where system_use = 'document_deficiency';
select is(pg_temp.ask(109, 417, array['class_10']), '{"status":"raised","count":1,"message":"queued"}'::jsonb, 'another is asked once there is one');
select is((select count(distinct send_id) || ' ' || count(send_id) || ' ' || count(send_code) from app.deficiencies where application_id = pg_temp.uid(417)), '1 2 0',
  'and both point at the one message');

-- ---- a request message that comes back to the queue is still checked -----------------------------------------------------------
-- W is claimed, the reason changes and N is queued, then the provider fails W and it goes back.
select pg_temp.file(600 + n, 400 + n, 'photo') from generate_series(21, 23) n;
select pg_temp.decide(109, 600 + n, 'rejected', 'unclear') from generate_series(21, 23) n;
select pg_temp.ask(109, 400 + n, array['photo']) from generate_series(21, 23) n;
select api.svc_claim_sends(100);
create temp table old_sends as select id from app.message_sends where status = 'sending' and lead_id in (select pg_temp.uid(300 + n) from generate_series(21, 23) n);
select pg_temp.decide(109, 600 + n, 'rejected', 'cut_off', null, 'rejected') from generate_series(21, 23) n;
select pg_temp.ask(109, 400 + n, array['photo']) from generate_series(21, 23) n;
select api.svc_mark_failed(id, 'provider', 0) from old_sends;
select is(pg_temp.sends(21) || ' ' || pg_temp.sends(22), 'queued,queued queued,queued', 'two wait: the old one came back');
select pg_temp.dropit(109, 421, 'photo');
update app.leads set frozen_at = now() where id = pg_temp.uid(323);
select api.svc_claim_sends(100);
select is(pg_temp.sends(21), 'cancelled:nothing_asked,cancelled:nothing_asked', 'nothing asked: neither leaves');
select is(pg_temp.sends(22), 'cancelled:nothing_asked,sending', 'still asked: only the new one leaves');
select is(pg_temp.sends(23), 'cancelled:lead_unavailable,cancelled:nothing_asked', 'a frozen profile: neither leaves');

-- ---- which applications have a decided file -----------------------------------------------------------------------------------
insert into auth.users (id, email) select pg_temp.uid(n), n || '@sc.invalid' from unnest(array[204,205,206]) n;
select pg_temp.own(204, 319);
create function pg_temp.mine(p_sub int, p_app int) returns jsonb language sql as $$
  select a from jsonb_array_elements(pg_temp.call(p_sub, 'api.my_documents()') -> 'applications') a where a ->> 'application_id' = pg_temp.uid(p_app)::text $$;
select pg_temp.file(619, 419, 'class_10');
select is(pg_temp.mine(204, 419) ->> 'decided', 'false', 'nothing decided yet');
select pg_temp.decide(109, 619, 'rejected', 'unclear');
update app.documents set deleted_at = now() where id = pg_temp.uid(619);
select pg_temp.file(629, 419, 'class_10');
select is(pg_temp.mine(204, 419) ->> 'decided', 'true', 'a replaced file was decided');
select is(pg_temp.take(204, 629), 'too_late', 'and the database refuses, as it says');

-- ---- a file taken back opens the request it answered --------------------------------------------------------------------------
create function pg_temp.send(p_doc int, p_app int, p_type text) returns void language plpgsql as $fn$
begin
  perform pg_temp.file(p_doc, p_app, p_type, 'pending');
  update app.documents set scan_status = 'clean', s3_key = 'documents/y' || p_doc where id = pg_temp.uid(p_doc);
end
$fn$;
select pg_temp.own(205, 320);
select pg_temp.own(206, 324);
select pg_temp.ask(109, 420, array['income_certificate', 'migration']);
select pg_temp.send(720, 420, 'income_certificate');
select pg_temp.send(721, 420, 'migration');
select is(pg_temp.asked(420), 'income_certificate:missing:sent,migration:missing:sent', 'a clean file closes each');
select is(pg_temp.take(205, 720) || ' ' || pg_temp.take(205, 721), 'removed removed', 'the applicant takes both back');
select is(pg_temp.asked(420), 'income_certificate:missing:open,migration:missing:open', 'and both are asked for again, also the one no programme lists');
select is((select string_agg(q ->> 'type', ',' order by q ->> 'type') from jsonb_array_elements(pg_temp.mine(205, 420) -> 'asked') q), 'income_certificate,migration', 'as the applicant sees');
select pg_temp.file(722, 420, 'class_10');
select pg_temp.decide(109, 722, 'verified');
select is(pg_temp.finish(109, 420), '{"status":"incomplete","missing":["income_certificate","migration"]}'::jsonb, 'so the documents are not complete');
select pg_temp.ask(109, 424, array['passport', 'photo']);
select pg_temp.send(724, 424, 'passport');
select pg_temp.dropit(109, 424, 'passport');
select pg_temp.ask(109, 424, array['oci_card']);
select pg_temp.dropit(109, 424, 'oci_card');
select pg_temp.send(725, 424, 'oci_card');
select pg_temp.send(726, 424, 'photo');
select pg_temp.file(727, 424, 'photo', 'pending');
select is(pg_temp.take(206, 725) || ' ' || pg_temp.take(206, 727), 'removed removed', 'a file sent after a dropped request, and one still being checked');
select is(pg_temp.asked(424), 'oci_card:missing:dropped,passport:missing:sent,photo:missing:sent', 'neither opens anything: dropped stays dropped, and a clean photo is there');

select is(to_regprocedure('app.no_application_fee(uuid)'), null, 'one rule says what an application costs: app.application_fee');

-- two officers, one application
select is(pg_temp.queue(109) ->> 'granted', 'true', 'the queue still answers');

select * from finish();
rollback;
