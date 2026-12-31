-- R2-M5: the officer's figures (blueprint 7.13), each worked out by hand below.
begin;
select plan(12);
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

-- now() is one instant in a transaction, so every time below is exact. "Finished h hours ago" means a history row to
-- docs_verified at now() - h.
create function pg_temp.hist(p_app int, p_to text, p_hours numeric, p_from text default null) returns void language sql as $$
  insert into app.application_status_history (tenant_id, application_id, from_status, to_status, created_at)
  values (pg_temp.uid(1), pg_temp.uid(p_app), p_from, p_to, now() - make_interval(secs => (p_hours * 3600)::double precision)) $$;
create function pg_temp.figures(p_sub int default 109) returns jsonb language sql as $$ select pg_temp.call(p_sub, 'api.scrutiny_summary()') $$;

select is(pg_temp.figures(), jsonb_build_object('granted', true, 'code', 'ok', 'in_queue', 0, 'waiting', 0, 'oldest_hours', null, 'oldest_id', null,
  'verified_today', 0, 'deficiencies_today', 0, 'median_minutes', null,
  'programmes', pg_temp.figures() -> 'programmes'), 'nothing yet: no median and no oldest');

-- The queue: 1 (paid 30 hours ago), 2 (in scrutiny 5 hours ago), 3 (waiting: its file is being scanned, 50 hours).
select pg_temp.person(n, 'P' || n, 'under_scrutiny') from generate_series(1, 3) n;
select pg_temp.hist(401, 'fee_paid', 30);
select pg_temp.hist(401, 'under_scrutiny', 1);
select pg_temp.hist(402, 'under_scrutiny', 5);
select pg_temp.hist(403, 'under_scrutiny', 50);
select pg_temp.file(531, 403, 'class_10', 'pending');
select is(pg_temp.figures() - array['oldest_id', 'granted', 'code', 'verified_today', 'deficiencies_today', 'median_minutes', 'programmes'],
  '{"in_queue":2,"waiting":1,"oldest_hours":30}'::jsonb, 'two in the queue, one waiting; the oldest in the queue is 30 hours old, from when it was paid');
select is(pg_temp.figures() ->> 'oldest_id', pg_temp.uid(401)::text, 'and it is named');

-- Finished ones. Minutes from the first moment it could be scrutinised to the first docs_verified:
--   4: paid 100 h ago, finished 98 h ago: 120 minutes.
--   5: no fee step, in scrutiny 49 h ago, finished 48 h ago: 60 minutes.
--   6: paid 171 h ago, finished exactly 7 days (168 h) ago: 180 minutes, on the edge and counted.
--   7: paid 200 h ago, finished 168.5 h ago: too old, not counted (its 1890 minutes would move the median).
--   8: of P2: not this officer's (600 minutes).
--   9: paid 30 h, finished 20 h ago (600 minutes), reopened and finished again 1 h ago: the first finish counts once.
select pg_temp.person(n, 'P' || n, 'docs_verified', case when n = 8 then 12 else 11 end) from generate_series(4, 9) n;
select pg_temp.hist(404, 'fee_paid', 100), pg_temp.hist(404, 'under_scrutiny', 99), pg_temp.hist(404, 'docs_verified', 98);
select pg_temp.hist(405, 'under_scrutiny', 49), pg_temp.hist(405, 'docs_verified', 48);
select pg_temp.hist(406, 'fee_paid', 171), pg_temp.hist(406, 'docs_verified', 168);
select pg_temp.hist(407, 'fee_paid', 200), pg_temp.hist(407, 'docs_verified', 168.5);
select pg_temp.hist(408, 'fee_paid', 20), pg_temp.hist(408, 'docs_verified', 10);
select is(pg_temp.figures() ->> 'median_minutes', '120', 'the median of 60, 120 and 180');
select pg_temp.hist(409, 'fee_paid', 30), pg_temp.hist(409, 'docs_verified', 20), pg_temp.hist(409, 'under_scrutiny', 2, 'docs_verified'), pg_temp.hist(409, 'docs_verified', 1);
select is(pg_temp.figures() ->> 'median_minutes', '150', 'with 600 added: the middle of 60, 120, 180 and 600');
select is(pg_temp.figures(113) ->> 'median_minutes', '600', 'the other officer''s own');

-- Today is the day in India. Files verified: one just after India's midnight and one now count, one just before does not,
-- a rejected one does not, another programme's does not. Deficiencies the same.
create function pg_temp.midnight() returns timestamptz language sql stable as $$
  select date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata' $$;
select pg_temp.file(540 + n, 404, t) from (values (1, 'class_10'), (2, 'class_12'), (3, 'photo'), (4, 'signature')) v(n, t);
select pg_temp.file(550, 408, 'class_12');
update app.documents set verification_status = v.s, decided_at = v.at
from (values (541, 'verified', pg_temp.midnight()), (542, 'verified', pg_temp.midnight() - interval '1 second'), (543, 'verified', now()), (544, 'rejected', now()), (550, 'verified', now())) v(n, s, at)
where id = pg_temp.uid(v.n);
insert into app.deficiencies (tenant_id, application_id, doc_type, reason_code, raised_at)
select pg_temp.uid(1), pg_temp.uid(v.a), v.t, 'missing', v.at
from (values (401, 'class_10', pg_temp.midnight()), (401, 'photo', pg_temp.midnight() - interval '1 second'), (404, 'signature', now()), (408, 'class_12', now())) v(a, t, at);
select is(pg_temp.figures() ->> 'verified_today', '2', 'verified today, by programme, whatever the status of the application');
select is(pg_temp.figures() ->> 'deficiencies_today', '2', 'raised today');
select is(pg_temp.figures(110) - array['oldest_id'], pg_temp.figures() - array['oldest_id'], 'the merit officer of P1 sees the same figures');

-- 10: paid 200 h ago, finished 190 h ago and reopened 3 h ago. It left the queue in between, so it has waited 3 hours.
select pg_temp.person(10, 'P10', 'under_scrutiny');
select pg_temp.hist(410, 'fee_paid', 200), pg_temp.hist(410, 'docs_verified', 190), pg_temp.hist(410, 'under_scrutiny', 3, 'docs_verified');
select is(pg_temp.ids(pg_temp.queue(109)), '2,10', 'a reopened application sorts from the reopening');
select is((pg_temp.figures() ->> 'oldest_hours') || ' ' || (pg_temp.figures() ->> 'oldest_id'), '5 ' || pg_temp.uid(402), 'and is not the oldest');
select is(pg_temp.figures() ->> 'median_minutes', '150', 'the median still takes the first moment of each');

select * from finish();
rollback;
