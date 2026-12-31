-- R2-M5: who may scrutinise what (blueprint 4.2 to 4.4, 7.13). An officer works only the applications of their programmes that
-- are waiting for scrutiny; a counsellor never learns a category from any of it; no scrutiny or merit officer reads an enquiry.
begin;
select plan(49);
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

-- 1 and 2 are in P1's queue, 3 in P2's. 4 waits for the fee, 5 is finished, 10 is a draft. 6 is frozen, 7 restricted, 8 merged
-- into 1, 9 belongs to another college and names P1.
select pg_temp.person(1, 'Asha', 'under_scrutiny');
select pg_temp.person(2, 'Bina', 'fee_paid');
select pg_temp.person(3, 'Chitra', 'under_scrutiny', 12);
select pg_temp.person(4, 'Divya', 'submitted');
select pg_temp.person(5, 'Esha', 'docs_verified');
select pg_temp.person(6, 'Farah', 'under_scrutiny');
select pg_temp.person(7, 'Gita', 'under_scrutiny');
select pg_temp.person(8, 'Hema', 'under_scrutiny');
select pg_temp.person(9, 'Isha', 'under_scrutiny', 11, 2);
select pg_temp.person(10, 'Jaya', 'draft');
update app.leads set frozen_at = now(), erasure_state = 'restricted', erase_after = current_date + 15 where id = pg_temp.uid(306);
update app.leads set restricted_at = now(), erasure_state = 'restricted', erase_after = current_date + 400 where id = pg_temp.uid(307);
update app.leads set duplicate_of = pg_temp.uid(301), merged_at = now(), merged_by = pg_temp.uid(101) where id = pg_temp.uid(308);
insert into app.applicant_sensitive (lead_id, tenant_id, category) values (pg_temp.uid(301), pg_temp.uid(1), 'sc');
select pg_temp.own(201, 301);
select pg_temp.file(500 + n, 400 + n, 'class_10') from unnest(array[1, 2, 3, 4, 5, 6, 7, 8, 10]) n;
update app.applications set submitted_at = now() where status <> 'draft';

-- ---- the queue and the figures, role by role ---------------------------------------------------------------------------------
select is(pg_temp.ids(pg_temp.queue(109)), '1,2', 'the scrutiny officer of P1 sees the two that wait, and nothing restricted, frozen, merged, unpaid, finished or draft');
select is(pg_temp.ids(pg_temp.queue(113)), '3', 'the officer of P2 sees theirs');
select is(pg_temp.ids(pg_temp.queue(110)), '1,2', 'the merit officer of P1 has the same queue, though they may open finished ones');
select is((select string_agg(pg_temp.ids(pg_temp.queue(n)), ',' order by n) from unnest(array[101, 102, 103, 104, 105, 107, 111, 112, 201]) n),
  'no_access,no_access,no_access,no_access,no_access,no_access,no_access,no_access,no_access', 'no other role, and no applicant, has a queue');
select is(pg_temp.ids(pg_temp.queue(109, '{}', 'aal1')), 'mfa_required', 'nor an officer without the second factor');
select is(pg_temp.queue(null) ->> 'code', 'error:42501', 'anon cannot call it');
select is(pg_temp.ids(pg_temp.queue(109, jsonb_build_object('programme_id', pg_temp.uid(12)))), '', 'a filter for another programme finds nothing');
select is((select pg_temp.call(105, 'api.scrutiny_summary()') ->> 'code'), 'no_access', 'a counsellor gets no figures');
select is((select pg_temp.call(109, 'api.scrutiny_summary()') ->> 'in_queue'), '2', 'an officer''s figures count their own queue');
select is((select pg_temp.call(113, 'api.scrutiny_summary()') ->> 'in_queue'), '1', 'and the other officer''s theirs');
select is(pg_temp.call(109, 'api.scrutiny_summary()') -> 'programmes', jsonb_build_array(jsonb_build_object('id', pg_temp.uid(11), 'name', jsonb_build_object('en', 'BSc Computing', 'hi', 'BSc Computing'))),
  'an officer of one programme gets that one for the filter, and not the other');

-- ---- one application -----------------------------------------------------------------------------------------------------------
select is(pg_temp.open(109, 401) ->> 'granted', 'true', 'the officer opens one of their queue');
select is((select string_agg(pg_temp.open(109, 400 + n) ->> 'code', ',' order by n) from unnest(array[3, 4, 6, 7, 8, 9, 10]) n),
  'no_access,no_access,no_access,no_access,no_access,no_access,no_access', 'not another programme''s, an unpaid, frozen, restricted, merged, foreign or draft one');
select is(pg_temp.open(109, 405) ->> 'code', 'closed', 'a finished one of their programme reads as closed');
select is(pg_temp.open(110, 405) ->> 'granted', 'true', 'the merit officer may open it');
select is((select string_agg(pg_temp.open(n, 401) ->> 'code', ',' order by n) from unnest(array[101, 102, 103, 104, 105, 107, 111, 112, 113, 201]) n),
  'no_access,no_access,no_access,no_access,no_access,no_access,no_access,no_access,no_access,no_access', 'no other role opens it, nor the applicant');
select is(pg_temp.call(109, format('api.scrutiny_application(%L)', pg_temp.uid(401)), 'aal1') ->> 'code', 'no_access', 'nor the officer without the second factor');

-- ---- every action is refused outside the scope, and writes nothing ------------------------------------------------------------
select is((select string_agg(pg_temp.decide(n, 501, 'verified'), ',' order by n) from unnest(array[101, 105, 113, 201]) n), 'no_access,no_access,no_access,no_access',
  'nobody outside the scope decides on a file');
select is((select string_agg(pg_temp.decide(109, 500 + n, 'verified'), ',' order by n) from unnest(array[3, 4, 6, 7, 8, 10]) n),
  'no_access,no_access,no_access,no_access,no_access,no_access', 'nor the officer outside their programmes and queue');
select is(pg_temp.decide(109, 505, 'rejected', 'unclear'), 'closed', 'a finished application of theirs is closed to them');
select is((select string_agg(pg_temp.ask(n, 401, array['category_certificate']) ->> 'status', ',' order by n) from unnest(array[105, 113, 201]) n), 'no_access,no_access,no_access', 'nobody outside asks the applicant');
select is(pg_temp.dropit(105, 401, 'category_certificate'), 'no_access', 'nor drops what was asked');
select is(pg_temp.finish(105, 401) ->> 'status', 'no_access', 'nor finishes');
select is((select count(*) from app.documents where verification_status <> 'pending') + (select count(*) from app.deficiencies), 0::bigint, 'nothing was written');
select ok((select count(*) from app.audit_log where action = 'access_denied' and detail ->> 'kind' like 'scrutiny%') >= 20, 'and each refusal is in the audit log');

-- ---- a restricted profile is not there for any of them ----------------------------------------------------------------------
select pg_temp.own(203, 307);
select is(pg_temp.open(109, 407) ->> 'code', 'no_access', 'restricted: not opened');
select is(pg_temp.decide(109, 507, 'verified'), 'no_access', 'restricted: not decided');
select is(pg_temp.ask(109, 407, array['photo']) ->> 'status', 'no_access', 'restricted: not asked');
select is(pg_temp.dropit(109, 407, 'photo'), 'no_access', 'restricted: nothing dropped');
select is(pg_temp.finish(109, 407) ->> 'status', 'no_access', 'restricted: not finished');
select is(pg_temp.call(203, format('api.remove_document(%L)', pg_temp.uid(507))) ->> 'status', 'denied', 'restricted: its owner takes nothing back');
select is((pg_temp.call(109, 'api.scrutiny_summary()') ->> 'verified_today') || (pg_temp.call(109, 'api.scrutiny_summary()') ->> 'in_queue'), '02', 'restricted: in no figure');

-- ---- the message and the records name no document -----------------------------------------------------------------------------
select pg_temp.template(601, 'whatsapp', 'en');
select is(pg_temp.ask(109, 401, array['category_certificate', 'transfer_certificate', 'class_12']) ->> 'message', 'queued', 'the officer asks for three documents');
select is((select count(*) from app.message_sends where lead_id = pg_temp.uid(301)), 1::bigint, 'one message');
select ok((select vars_enc is null and var_count = 0 and free_text_enc is null and purpose = 'application_processing' from app.message_sends), 'with no variable and no text of its own');
select is((select count(*) from app.message_sends s where s::text ~* '(certificate|category|class_1|passport|income|pwd|oci)'), 0::bigint, 'and no document named anywhere in its row');
select ok(pg_temp.val(pg_temp.uid(105), format('select coalesce(jsonb_agg(to_jsonb(t))::text, ''[]'') from api.lead_timeline(%L) t', pg_temp.uid(301))) !~* '(certificate|category)',
  'the counsellor''s timeline names no document');
select is((select count(*) from app.audit_log a where a::text ~* '(category_certificate|income_certificate|pwd_certificate|transfer_certificate|passport|oci_card)' and a.actor_id = pg_temp.uid(109)), 0::bigint,
  'no audit row of the officer''s names a sensitive document type');

-- Who reads the applicant's tasks: the select rule of the files themselves.
create function pg_temp.asked(p_sub int) returns text language sql as $$
  select coalesce(pg_temp.policy(pg_temp.uid(p_sub), 'select string_agg(doc_type, '','' order by doc_type) from app.deficiencies'), '') $$;
select is(pg_temp.asked(105), 'class_12', 'the counsellor reads no task for a sensitive document');
select is(pg_temp.asked(104), 'class_12', 'nor the team leader');
select is(pg_temp.asked(109), 'category_certificate,class_12,transfer_certificate', 'the officer reads all three');
select is(pg_temp.asked(101), 'category_certificate,class_12,transfer_certificate', 'and the director');
select is(pg_temp.asked(113) || pg_temp.asked(102) || pg_temp.asked(111), '', 'another officer, the administrator and accounts read none');
select is(pg_temp.val(pg_temp.uid(105), 'select count(*)::text from app.deficiencies'), 'error:42501', 'and no token reads the table itself');

-- ---- neither officer holds an enquiry (the queue statuses are no lead stages) -------------------------------------------------
select is(pg_temp.val(pg_temp.uid(105), 'select (count(*) > 0)::text from api.search_leads()'), 'true', 'there are enquiries naming P1');
select is(pg_temp.val(pg_temp.uid(109), 'select count(*)::text from api.search_leads()'), '0', 'the scrutiny officer reads none');
select is(pg_temp.val(pg_temp.uid(110), 'select count(*)::text from api.search_leads()'), '0', 'nor the merit officer');
select is(pg_temp.val(pg_temp.uid(109), 'select jsonb_array_length(coalesce(api.export_leads_masked() -> ''rows'', ''[]''))::text'), '0', 'the scrutiny officer exports none');
select is(pg_temp.val(pg_temp.uid(110), 'select (x ->> ''granted'') || '' '' || jsonb_array_length(x -> ''rows'') from (select api.export_leads_masked() as x) e'), 'true 0',
  'the merit officer holds the export permission, is let in, and gets no row');

select * from finish();
rollback;
