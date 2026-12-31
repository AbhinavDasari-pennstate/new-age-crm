-- R2-M4: who may put a file on an application, who may open one, and the Setup that says which files are asked for.
--   C. the write rule on app.documents   D. the signed-in person's functions   E. Setup
-- Every account below signs in as itself. Files made clean or verified here are inserted by the test's own role, which the
-- row rules do not bind.
begin;
select plan(83);

create function pg_temp.val(p_sub uuid, p_aal text, p_stmt text) returns text
language plpgsql as $fn$
declare v text; v_state text;
begin
  perform set_config('request.jwt.claims', jsonb_strip_nulls(jsonb_build_object('role', 'authenticated', 'sub', p_sub, 'aal', p_aal))::text, true);
  begin
    set local role authenticated;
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
-- A statement as app_owner (the role the api functions run as, row rules forced) with the person's token: rows touched, or the error.
-- Undone before it returns.
create function pg_temp.row_rule(p_sub uuid, p_stmt text) returns text
language plpgsql as $fn$
declare v_n bigint; v_state text; v_msg text;
begin
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', p_sub, 'aal', 'aal2')::text, true);
  begin
    set local role app_owner;
    execute p_stmt;
    get diagnostics v_n = row_count;
    raise exception '__undo__';
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
    reset role;
    perform set_config('request.jwt.claims', '', true);
    if v_msg = '__undo__' then return 'rows:' || v_n; end if;
    return 'error:' || v_state;
  end;
end
$fn$;
create function pg_temp.uid(p text) returns uuid language sql immutable as $$ select ('00000000-0000-4000-8000-' || lpad(p, 12, '0'))::uuid $$;
create function pg_temp.sha(p text) returns text language sql immutable as $$ select rpad(p, 64, '0') $$;

-- Staff 101 to 111 (one per role), account holders 201 to 207, leads 301 to 305, applications 401 to 409.
insert into auth.users (id, email)
select pg_temp.uid(n::text), n || '@dw.invalid' from unnest(array[101,102,103,104,105,107,109,110,111,112,201,202,203,204,205,206,207]) n;
insert into app.tenants (id, name) values (pg_temp.uid('1'), 'College One');
insert into app.settings (singleton, tenant_id, parent_path_signoff_ref) values (true, pg_temp.uid('1'), 'LAW-1');
insert into app.programmes (id, tenant_id, name, level) values
  (pg_temp.uid('11'), pg_temp.uid('1'), 'BSc Computing', 'UG'), (pg_temp.uid('12'), pg_temp.uid('1'), 'BA History', 'UG'),
  (pg_temp.uid('13'), pg_temp.uid('1'), 'BCom', 'UG'), (pg_temp.uid('14'), pg_temp.uid('1'), 'BBA', 'UG'), (pg_temp.uid('15'), pg_temp.uid('1'), 'BCA', 'UG');
insert into app.intakes (id, tenant_id, academic_year, opens_on) values (pg_temp.uid('21'), pg_temp.uid('1'), '2027-28', '2020-01-01');
insert into app.teams (id, tenant_id, name) values (pg_temp.uid('31'), pg_temp.uid('1'), 'Team A');
create temp table staff (n int, role text);
insert into staff values (101, 'DIR'), (102, 'ADM'), (103, 'DPO'), (104, 'TL'), (105, 'CNS'), (107, 'TC'), (109, 'SCR'), (110, 'MOF'), (111, 'ACC'), (112, 'LDR');
grant select on staff to public;
insert into app.staff_users (id, tenant_id, name) select pg_temp.uid(n::text), pg_temp.uid('1'), role from staff;
insert into app.memberships (tenant_id, staff_user_id, role_id, team_id, programme_ids, queue_stages)
select pg_temp.uid('1'), pg_temp.uid(s.n::text), r.id, case when s.role in ('TL', 'CNS', 'TC') then pg_temp.uid('31') end,
       case when s.role in ('TC', 'SCR', 'MOF', 'ACC') then array[pg_temp.uid('11')] else '{}'::uuid[] end,
       case when s.role in ('TC', 'SCR', 'ACC') then array['new', 'submitted'] else '{}'::text[] end
from staff s join app.roles r on r.code = s.role;
insert into app.stages (tenant_id, code, name_en, name_hi, position, kind, sub_reasons) values (pg_temp.uid('1'), 'new', 'New', 'New', 10, 'open', '[]');

-- 201 adult applicant (lead 301), 202 verified parent of the child (lead 302), 203 a parent the adult linked to pay (lead 301),
-- 204 another applicant (lead 303), 205 the owner of a frozen profile (304), 206 the owner of a restricted one (305),
-- 207 a second guardian of the child, who may view the profile but does not own it.
insert into app.account_holders (id, tenant_id, kind, interim_ref, interim_verified_at) values
  (pg_temp.uid('201'), pg_temp.uid('1'), 'self', null, null), (pg_temp.uid('202'), pg_temp.uid('1'), 'parent', 'LAW-1', now()),
  (pg_temp.uid('203'), pg_temp.uid('1'), 'parent', 'LAW-1', now()), (pg_temp.uid('204'), pg_temp.uid('1'), 'self', null, null),
  (pg_temp.uid('205'), pg_temp.uid('1'), 'self', null, null), (pg_temp.uid('206'), pg_temp.uid('1'), 'self', null, null),
  (pg_temp.uid('207'), pg_temp.uid('1'), 'parent', 'LAW-1', now());
insert into app.leads (id, tenant_id, enquiry_ref, first_name, last_name, owner_id, team_id, stage, interested_programme_ids, dob_declared)
select pg_temp.uid(v.n), pg_temp.uid('1'), 'NA-27-DW' || v.n, v.first, 'Rao', pg_temp.uid('105'), pg_temp.uid('31'), 'new', array[pg_temp.uid('11')], v.dob::date
from (values ('301', 'Asha', '2000-01-01'), ('302', 'Chintu', '2012-05-05'), ('303', 'Bela', '2001-01-01'), ('304', 'Divya', '2012-01-01'), ('305', 'Esha', '2000-01-01')) v(n, first, dob);
insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view, can_pay, consent_giver)
select pg_temp.uid('1'), pg_temp.uid(v.h), pg_temp.uid(v.l), v.rel, v.own, v.own, true, v.own
from (values ('201', '301', 'self', true), ('202', '302', 'parent', true), ('203', '301', 'parent', false), ('204', '303', 'self', true), ('205', '304', 'self', true), ('206', '305', 'self', true)) v(h, l, rel, own);
insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view)
values (pg_temp.uid('1'), pg_temp.uid('207'), pg_temp.uid('302'), 'legal_guardian', false, true);
-- Each has agreed to application processing, as the form asks before a draft is made.
insert into app.consent_notices (id, tenant_id, version, language, body) values (pg_temp.uid('91'), pg_temp.uid('1'), 1, 'en',
  '{"title":"t","intro":"i","withdrawal":"w","fields":[{"key":"name","label":"Name"}],"purposes":[{"purpose":"counselling_contact","label":"c","detail":"d","required":true},{"purpose":"application_processing","label":"a","detail":"d","required":false}]}');
create function pg_temp.agree(p_lead text, p_given boolean default true) returns void language sql as $$
  insert into app.consents (tenant_id, lead_id, purpose, given_at, withdrawn_at, notice_id, channel)
  values (pg_temp.uid('1'), pg_temp.uid(p_lead), 'application_processing', case when p_given then now() end, case when p_given then null else now() end, pg_temp.uid('91'), 'portal')
$$;
select pg_temp.agree(n) from unnest(array['301', '302', '303', '304', '305']) n;
insert into app.applications (id, tenant_id, lead_id, intake_id, programme_ids, status, application_number)
select pg_temp.uid(v.n), pg_temp.uid('1'), pg_temp.uid(v.l), pg_temp.uid('21'), array[pg_temp.uid(v.p)], v.s, 'APP-' || v.n
from (values ('401', '301', '11', 'submitted'), ('402', '302', '11', 'draft'), ('403', '303', '11', 'draft'), ('404', '304', '11', 'draft'), ('405', '305', '11', 'draft'),
             ('406', '301', '12', 'withdrawn'), ('407', '301', '13', 'rejected'), ('408', '301', '14', 'admission_confirmed'), ('409', '301', '15', 'erp_handover_acknowledged')) v(n, l, p, s);

-- Clean files of the adult applicant (501 to 505) and one of each unusable kind (506 to 508).
insert into app.documents (id, tenant_id, application_id, doc_type, s3_key, scan_status, uploaded_at)
select pg_temp.uid(v.n), pg_temp.uid('1'), pg_temp.uid('401'), v.t, 'documents/' || pg_temp.uid(v.n), 'clean', now()
from (values ('501', 'class_10'), ('502', 'passport'), ('503', 'oci_card'), ('504', 'transfer_certificate'), ('505', 'category_certificate')) v(n, t);
insert into app.documents (id, tenant_id, application_id, doc_type, s3_key, scan_status, uploaded_at)
select pg_temp.uid(v.n), pg_temp.uid('1'), pg_temp.uid('401'), v.t, 'quarantine/' || pg_temp.uid(v.n), v.s, now()
from (values ('506', 'class_12', 'pending'), ('507', 'photo', 'infected'), ('508', 'signature', 'refused')) v(n, t, s);
-- A clean file on the frozen and on the restricted profile.
insert into app.documents (id, tenant_id, application_id, doc_type, s3_key, scan_status, uploaded_at)
select pg_temp.uid(v.n), pg_temp.uid('1'), pg_temp.uid(v.a), 'class_10', 'documents/' || pg_temp.uid(v.n), 'clean', now()
from (values ('514', '404'), ('515', '405')) v(n, a);
insert into app.documents (id, tenant_id, application_id, doc_type, s3_key, sha256, size_bytes, content_type, created_by)
select pg_temp.uid(v.n), pg_temp.uid('1'), pg_temp.uid(v.a), 'photo', 'quarantine/' || pg_temp.uid(v.n), pg_temp.sha('f'), 9, 'image/jpeg', pg_temp.uid(v.h)
from (values ('524', '404', '205'), ('525', '405', '206')) v(n, a, h);
update app.leads set frozen_at = now(), erasure_state = 'restricted', erase_after = current_date + 15 where id = pg_temp.uid('304');
update app.leads set restricted_at = now(), erasure_state = 'restricted', erase_after = current_date + 400 where id = pg_temp.uid('305');

-- ---- C. the write rule ------------------------------------------------------------------------------------------------------
create function pg_temp.ins(p_sub text, p_app text, p_extra_cols text default '', p_extra_vals text default '') returns text
language sql as $$
  select pg_temp.row_rule(pg_temp.uid(p_sub), format('insert into app.documents (tenant_id, application_id, doc_type, s3_key%s) values (%L, %L, ''income_certificate'', ''quarantine/x''%s)',
                                                      p_extra_cols, pg_temp.uid('1'), pg_temp.uid(p_app), p_extra_vals))
$$;
select is(pg_temp.ins('201', '401'), 'rows:1', 'the applicant who owns the profile may add a document row');
select is(pg_temp.ins('202', '402'), 'rows:1', 'the verified parent who owns the child''s profile may add a document row');
select is(pg_temp.ins('203', '401'), 'error:42501', 'a parent linked by an adult applicant may not: they do not own the profile');
select is(pg_temp.ins('204', '401'), 'error:42501', 'another applicant may not');
select is(pg_temp.ins('207', '402'), 'error:42501', 'a guardian who may view the child''s profile but does not own it may not');
select is((select string_agg(distinct pg_temp.ins(s.n::text, '401'), ',') from staff s), 'error:42501', 'no staff role may, the director included');
select is(pg_temp.ins('201', '401', ', source', ', ''digilocker'''), 'error:42501', 'a signed-in person cannot write a row that says it came from DigiLocker');
select is(pg_temp.ins('201', '401', ', scan_status', ', ''infected'''), 'error:42501', 'a new row starts unscanned');
select is(pg_temp.ins('201', '401', ', verification_status', ', ''verified'''), 'error:42501', 'a new row starts unverified');
select is(pg_temp.ins('205', '404'), 'error:42501', 'a frozen profile takes no document row from its own account');
select is(pg_temp.ins('206', '405'), 'error:42501', 'a restricted profile takes no document row from its own account');
-- The same account as the one that may fill the application form (app.owns_profile): the link must also give consent and view,
-- and the profile must not be merged into another. The row rule, the function behind every page and app.owns_profile
-- agree.
create function pg_temp.owner_after(p_change text) returns text
language plpgsql as $fn$
declare v text;
begin
  begin
    execute p_change;
    v := concat_ws(' ', pg_temp.ins('204', '403'), app.holder_owns_application(pg_temp.uid('204'), pg_temp.uid('403')));
    perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', pg_temp.uid('204'))::text, true);
    v := v || ' ' || app.owns_profile(pg_temp.uid('303'));
    raise exception using errcode = 'P0099';
  exception when sqlstate 'P0099' then null;
  end;
  return v;
end
$fn$;
select is(pg_temp.owner_after('select 1'), 'rows:1 t true', 'the owner of a live profile may add a document');
select is(pg_temp.owner_after($$update app.account_profile_links set consent_giver = false where lead_id = pg_temp.uid('303')$$), 'error:42501 f false', 'an owner who does not give the consent may not');
select is(pg_temp.owner_after($$update app.account_profile_links set can_view = false where lead_id = pg_temp.uid('303')$$), 'error:42501 f false', 'an owner who may not view the profile may not');
select is(pg_temp.owner_after($$update app.leads set duplicate_of = pg_temp.uid('301') where id = pg_temp.uid('303')$$), 'error:42501 f false', 'nobody adds one to a profile merged into another');
select is(pg_temp.row_rule(pg_temp.uid('201'), format('update app.documents set uploaded_at = now() where id = %L', pg_temp.uid('506'))), 'rows:1', 'the owner may update a row of their own that the college has not verified');
select is(pg_temp.row_rule(pg_temp.uid('105'), format('update app.documents set uploaded_at = now() where id = %L', pg_temp.uid('506'))), 'rows:0', 'the counsellor who reads it may not update it');
select is(pg_temp.row_rule(pg_temp.uid('201'), format('update app.documents set verification_status = ''verified'' where id = %L', pg_temp.uid('506'))), 'error:42501', 'the owner cannot mark their own document verified');
select is(pg_temp.row_rule(pg_temp.uid('201'), format('update app.documents set source = ''digilocker'' where id = %L', pg_temp.uid('506'))), 'error:23514', 'where a document came from never changes, so no update can claim DigiLocker');
update app.documents set verification_status = 'verified' where id = pg_temp.uid('501');
select is(pg_temp.row_rule(pg_temp.uid('201'), format('update app.documents set deleted_at = now() where id = %L', pg_temp.uid('501'))), 'rows:0', 'the owner cannot change a document the college has verified');
select is(pg_temp.row_rule(pg_temp.uid('201'), format('delete from app.documents where id = %L', pg_temp.uid('506'))), 'rows:0', 'nobody signed in deletes a document row');
update app.documents set verification_status = 'pending' where id = pg_temp.uid('501');

-- ---- D. start, upload, finish -----------------------------------------------------------------------------------------------
create function pg_temp.start(p_sub text, p_app text, p_type text, p_sha text, p_size bigint default 1000, p_mime text default 'application/pdf') returns jsonb
language sql as $$
  select pg_temp.val(pg_temp.uid(p_sub), 'aal2', format('select api.start_document(%L, %L, %s, %L, %L)::text', pg_temp.uid(p_app), p_type, p_size, pg_temp.sha(p_sha), p_mime))::jsonb
$$;
create function pg_temp.finish(p_sub text, p_doc uuid) returns text
language sql as $$ select pg_temp.val(pg_temp.uid(p_sub), 'aal2', format('select (api.finish_document(%L)) ->> ''status''', p_doc)) $$;
create function pg_temp.opened(p_sub text, p_doc uuid, p_upload text) returns text
language sql as $$ select pg_temp.val(pg_temp.uid(p_sub), 'aal2', format('select api.document_upload_opened(%L, %L)::text', p_doc, p_upload)) $$;
create function pg_temp.upload(p_sub text, p_doc uuid) returns jsonb
language sql as $$ select pg_temp.val(pg_temp.uid(p_sub), 'aal2', format('select api.my_upload(%L)::text', p_doc))::jsonb $$;

create temp table r (k text primary key, v jsonb);
grant select on r to public;
insert into r values ('a', pg_temp.start('201', '401', 'cuet_scorecard', 'a1'));
create function pg_temp.id(p_k text) returns uuid language sql as $$ select (v ->> 'document_id')::uuid from r where k = p_k $$;
select is((select (v ->> 'status') || ' ' || (v ->> 'resumed') from r where k = 'a'), 'started false', 'the adult applicant starts a file');
select ok((select v ->> 'key' ~ '^quarantine/[0-9a-f-]{36}$' and v ->> 'upload_id' is null from r where k = 'a'), 'its key is a random name in quarantine, never a person''s name');
select is(pg_temp.opened('201', pg_temp.id('a'), 'up-1'), 'true', 'the store''s upload id is recorded');
select is((select (x ->> 'status') || ' ' || (x ->> 'resumed') || ' ' || (x ->> 'upload_id') || ' ' || ((x ->> 'document_id')::uuid = pg_temp.id('a'))::text
             from (select pg_temp.start('201', '401', 'cuet_scorecard', 'a1') as x) q),
  'started true up-1 true', 'starting the same unfinished file again resumes it');
select is(pg_temp.upload('201', pg_temp.id('a')) - 'key', '{"upload_id": "up-1", "size_bytes": 1000, "finished": false}'::jsonb, 'the owner reads what is left to upload');
select is(pg_temp.opened('204', pg_temp.id('a'), 'evil') || ' ' || coalesce(pg_temp.upload('204', pg_temp.id('a'))::text, 'null') || ' ' || pg_temp.finish('204', pg_temp.id('a')),
  'false null denied', 'another applicant can neither touch, read nor finish it');
select is(pg_temp.opened('203', pg_temp.id('a'), 'evil') || ' ' || coalesce(pg_temp.upload('203', pg_temp.id('a'))::text, 'null') || ' ' || pg_temp.finish('203', pg_temp.id('a')),
  'false null denied', 'nor can a parent the adult applicant linked');
select is((select string_agg(distinct pg_temp.finish(s.n::text, pg_temp.id('a')) || ' ' || pg_temp.opened(s.n::text, pg_temp.id('a'), 'evil'), ',') from staff s), 'denied false', 'no staff role can finish or touch it');
select is(pg_temp.finish('201', pg_temp.id('a')), 'finished', 'the applicant finishes it');
create temp table seen as select uploaded_at, upload_id, updated_at from app.documents where id = pg_temp.id('a');
select is(pg_temp.finish('201', pg_temp.id('a')), 'finished', 'finishing again answers finished');
select ok((select d.uploaded_at = s.uploaded_at and d.updated_at = s.updated_at from app.documents d, seen s where d.id = pg_temp.id('a')), 'and changes nothing');
select is(pg_temp.opened('201', pg_temp.id('a'), 'up-2') || ' ' || (pg_temp.upload('201', pg_temp.id('a')) ->> 'finished'), 'false true', 'a finished upload takes no new upload id');

insert into r values ('p', pg_temp.start('202', '402', 'class_10', 'b1'));
select is((select v ->> 'status' from r where k = 'p') || ' ' || pg_temp.finish('202', pg_temp.id('p')), 'started finished', 'the verified parent starts and finishes a file for their child');
select is(pg_temp.start('203', '401', 'class_12', 'c1') ->> 'status', 'denied', 'a parent linked by an adult applicant cannot start one');
select is(pg_temp.start('204', '401', 'class_12', 'c1') ->> 'status', 'denied', 'another applicant cannot start one');
select is((select string_agg(distinct pg_temp.start(s.n::text, '401', 'class_12', 'c1') ->> 'status', ',') from staff s), 'denied', 'no staff role can start one');
select is((select count(distinct actor_id)::int || ' ' || count(distinct detail ->> 'application')::int || ' ' || count(*) filter (where row_id = pg_temp.id('a')::text)::int
             from app.audit_log where action = 'access_denied' and detail ->> 'kind' = 'document_write' and detail ->> 'code' = 'not_owner'),
  '12 1 14', 'and each of those refusals, to start, to read or to finish, is one audit row that names who asked');

select is(
  concat_ws(' ', pg_temp.start('201', '401', 'class_12', 'd1', 0) ->> 'status', pg_temp.start('201', '401', 'class_12', 'd1', 10485761) ->> 'status',
    pg_temp.start('201', '401', 'class_12', 'D1') ->> 'status', pg_temp.start('201', '401', 'class_12', 'zz') ->> 'status',
    pg_temp.start('201', '401', 'class_12', 'd1', 1000, 'image/png') ->> 'status', pg_temp.start('201', '401', 'aadhaar', 'd1') ->> 'status'),
  'bad_input bad_input bad_input bad_input bad_input bad_input',
  'an empty file, one over 10 MB, a wrong hash, a PNG and an Aadhaar type are all refused');
select is(pg_temp.start('201', '401', 'migration', 'e1', 10485760) ->> 'status', 'started', 'exactly 10 MB is accepted');
select is(
  concat_ws(' ', pg_temp.start('201', '406', 'class_10', 'f1') ->> 'status', pg_temp.start('201', '407', 'class_10', 'f1') ->> 'status',
    pg_temp.start('201', '408', 'class_10', 'f1') ->> 'status', pg_temp.start('201', '409', 'class_10', 'f1') ->> 'status'),
  'closed closed closed closed', 'no file is taken once an application is withdrawn, rejected, confirmed or handed over');
insert into app.documents (id, tenant_id, application_id, doc_type, s3_key, sha256, size_bytes, content_type, created_by)
select pg_temp.uid('526'), pg_temp.uid('1'), pg_temp.uid('406'), 'photo', 'quarantine/' || pg_temp.uid('526'), pg_temp.sha('f'), 9, 'image/jpeg', pg_temp.uid('201');
select is(pg_temp.opened('201', pg_temp.uid('526'), 'u') || ' ' || pg_temp.finish('201', pg_temp.uid('526')) || ' ' || (select concat_ws(',', upload_id, uploaded_at) from app.documents where id = pg_temp.uid('526')),
  'false denied ', 'and one begun before that is not carried on or finished');
update app.documents set verification_status = 'verified' where id = pg_temp.uid('501');
select is(pg_temp.start('201', '401', 'class_10', '1a') ->> 'status', 'verified', 'a type the college has verified cannot be replaced');
update app.documents set verification_status = 'pending' where id = pg_temp.uid('501');

-- Replacing: the clean passport stays; an older attempt that is not clean goes.
insert into r values ('q1', pg_temp.start('201', '401', 'passport', '2b'));
insert into r values ('q2', pg_temp.start('201', '401', 'passport', '3c'));
select is((select string_agg((d.id = pg_temp.uid('502'))::text || ':' || d.scan_status || ':' || (d.deleted_at is null)::text, ' ' order by d.created_at, d.id = pg_temp.id('q2'), d.id)
             from app.documents d where d.application_id = pg_temp.uid('401') and d.doc_type = 'passport' and d.deleted_at is null),
  'true:clean:true false:pending:true', 'a new file keeps the old clean one and replaces the older unscanned attempt');
select ok((select deleted_at is not null from app.documents where id = pg_temp.id('q1')), 'the older attempt is soft deleted');
select is(pg_temp.finish('201', pg_temp.id('q1')), 'denied', 'and can no longer be finished');

-- Consent to application processing withdrawn: nothing more is taken, and the page is told why. Agreeing again opens it.
insert into r values ('w', pg_temp.start('202', '402', 'class_12', '7a'));
select pg_temp.agree('302', false);
select is(concat_ws(' ', pg_temp.start('202', '402', 'photo', '7b') ->> 'status', pg_temp.opened('202', pg_temp.id('w'), 'u'), pg_temp.finish('202', pg_temp.id('w')),
    (select concat_ws(',', upload_id, uploaded_at) from app.documents where id = pg_temp.id('w'))),
  'consent_needed false denied ', 'after a withdrawal no file is started, carried on or finished');
create function pg_temp.state(p_sub text, p_number text) returns text language sql as $$
  select concat_ws(' ', a ->> 'open', a ->> 'consent_needed') from jsonb_array_elements(pg_temp.val(pg_temp.uid(p_sub), 'aal1', 'select api.my_documents()::text')::jsonb -> 'applications') a
  where a ->> 'application_number' = p_number $$;
select is(pg_temp.state('202', 'APP-402'), 'false true', 'and the page is told that consent is what is missing');
select pg_temp.agree('301', false);
select is(pg_temp.state('201', 'APP-401') || ', ' || pg_temp.state('201', 'APP-406'), 'false true, false false',
  'the same for a sent application, while one that is over stays over: agreeing again would not open it');
select pg_temp.agree('301');
select pg_temp.agree('302');
select is(pg_temp.state('202', 'APP-402') || ' ' || pg_temp.finish('202', pg_temp.id('w')), 'true false finished', 'agreeing again opens it, and the file begun before is finished');

-- A draft whose intake has closed can never be sent, so it takes no files, and is not told to agree to anything.
update app.intakes set closes_on = '2020-02-01' where id = pg_temp.uid('21');
select pg_temp.agree('302', false);
select is(concat_ws(', ', pg_temp.state('202', 'APP-402'), pg_temp.start('202', '402', 'photo', '7c') ->> 'status', pg_temp.state('201', 'APP-401')),
  'false false, closed, true false', 'a draft in a closed intake is closed, whatever the consent; a sent application still takes files');
update app.intakes set closes_on = null where id = pg_temp.uid('21');
select pg_temp.agree('302');

-- Forty rows in a day is the most one application takes.
insert into app.documents (tenant_id, application_id, doc_type, s3_key, deleted_at)
select pg_temp.uid('1'), pg_temp.uid('403'), 'photo', 'quarantine/' || gen_random_uuid(), now() from generate_series(1, 39);
select is(pg_temp.start('204', '403', 'class_10', '4d') ->> 'status', 'started', 'the fortieth file of the day is taken');
select is(pg_temp.start('204', '403', 'class_12', '5e') ->> 'status', 'too_many', 'the forty-first is refused');
select is(pg_temp.start('204', '403', 'class_10', '4d') ->> 'resumed', 'true', 'and resuming one already started is not counted again');

-- ---- D. a restricted or frozen profile --------------------------------------------------------------------------------------
create function pg_temp.mine(p_sub text) returns jsonb
language sql as $$ select pg_temp.val(pg_temp.uid(p_sub), 'aal1', 'select api.my_documents()::text')::jsonb $$;
create function pg_temp.open(p_sub text, p_doc uuid, p_aal text default 'aal2') returns jsonb
language sql as $$ select pg_temp.val(pg_temp.uid(p_sub), p_aal, format('select api.open_document(%L)::text', p_doc))::jsonb $$;
select is(concat_ws(' ', pg_temp.start('205', '404', 'class_12', '6f') ->> 'status', pg_temp.finish('205', pg_temp.uid('524')), pg_temp.opened('205', pg_temp.uid('524'), 'u'),
    coalesce(pg_temp.upload('205', pg_temp.uid('524'))::text, 'null'), pg_temp.open('205', pg_temp.uid('514')) ->> 'code', jsonb_array_length(pg_temp.mine('205') -> 'applications')::text),
  'denied denied false null no_access 0', 'a frozen profile shows its own account nothing and accepts nothing');
select is(concat_ws(' ', pg_temp.start('206', '405', 'class_12', '6f') ->> 'status', pg_temp.finish('206', pg_temp.uid('525')), pg_temp.opened('206', pg_temp.uid('525'), 'u'),
    coalesce(pg_temp.upload('206', pg_temp.uid('525'))::text, 'null'), pg_temp.open('206', pg_temp.uid('515')) ->> 'code', jsonb_array_length(pg_temp.mine('206') -> 'applications')::text),
  'denied denied false null no_access 0', 'a restricted profile shows its own account nothing and accepts nothing');
select is(concat_ws(' ', pg_temp.open('101', pg_temp.uid('514')) ->> 'code', pg_temp.open('101', pg_temp.uid('515')) ->> 'code'), 'no_access no_access', 'and staff open none of their files');

-- ---- D. my_documents ---------------------------------------------------------------------------------------------------------
select is(pg_temp.mine('201') ->> 'digilocker', 'false', 'DigiLocker is off until its approval is recorded');
select is((select string_agg(a ->> 'application_number' || ':' || (a ->> 'open') || ':' || coalesce(a ->> 'child', '-'), ' ' order by a ->> 'application_number')
             from jsonb_array_elements(pg_temp.mine('201') -> 'applications') a),
  'APP-401:true:- APP-406:false:- APP-407:false:- APP-408:false:- APP-409:false:-', 'the applicant sees their own applications and which are open');
select is((select (a ->> 'child') || ' ' || (a -> 'programmes' -> 0 ->> 'en') || ' ' || jsonb_array_length(a -> 'documents')::text
             from jsonb_array_elements(pg_temp.mine('202') -> 'applications') a),
  'Chintu BSc Computing 2', 'a parent sees the child by first name, with the programmes and files');
select is(jsonb_array_length(pg_temp.mine('203') -> 'applications'), 0, 'a parent linked by an adult applicant sees none');
select is(concat_ws(' ', pg_temp.start('207', '402', 'class_12', 'c1') ->> 'status', pg_temp.finish('207', pg_temp.id('p')), jsonb_array_length(pg_temp.mine('207') -> 'applications')::text),
  'denied denied 0', 'a guardian who does not own the profile starts and finishes nothing and lists nothing');
select is((select string_agg((d ->> 'scan_status'), ',' order by d ->> 'scan_status') from jsonb_array_elements(pg_temp.mine('201') -> 'applications') a, jsonb_array_elements(a -> 'documents') d
             where d ->> 'type' = 'passport'), 'clean,pending', 'one clean file and one newer attempt are listed for a type');
select is((select array_agg(k order by k) from jsonb_object_keys((select d from jsonb_array_elements(pg_temp.mine('201') -> 'applications') a, jsonb_array_elements(a -> 'documents') d limit 1)) k),
  array['id', 'issuer', 'rejection_code', 'rejection_reason', 'scan_note', 'scan_status', 'scanned_at', 'source', 'type', 'uploaded_at', 'verification_status'], 'a listed file never carries its key');

-- ---- D. open ------------------------------------------------------------------------------------------------------------------
select is(pg_temp.open('201', pg_temp.uid('501'), 'aal1'), jsonb_build_object('granted', true, 'key', 'documents/' || pg_temp.uid('501'), 'content_type', null),
  'the applicant opens a clean file of their own');
select is((select count(*)::int from app.audit_log where action = 'privileged_read' and table_name = 'documents' and row_id = pg_temp.uid('501')::text
             and actor_id = pg_temp.uid('201') and detail = '{"kind": "document_file", "type": "class_10"}'), 1, 'and one audit row says who opened which type');
select is(concat_ws(' ', pg_temp.open('105', pg_temp.uid('501')) ->> 'granted', pg_temp.open('104', pg_temp.uid('501')) ->> 'granted'), 'true true', 'the counsellor and the team leader open a class 10 marksheet');
select is((select string_agg(distinct pg_temp.open(s, pg_temp.uid(d)) ->> 'code', ',') from unnest(array['104', '105']) s, unnest(array['502', '503', '504', '505']) d),
  'no_access', 'neither opens a passport, an OCI card, a transfer certificate or a category certificate');
select is((select count(*)::int from app.audit_log where action = 'access_denied' and detail ->> 'kind' = 'document_open' and actor_id in (pg_temp.uid('104'), pg_temp.uid('105'))), 8,
  'and each refusal is audited');
select is(pg_temp.open('101', pg_temp.uid('502')) ->> 'granted', 'true', 'the director opens the passport');
select is((select string_agg(distinct pg_temp.open(s, pg_temp.uid(d)) ->> 'code', ',') from unnest(array['201', '101']) s, unnest(array['506', '507', '508']) d),
  'not_ready', 'a pending, infected or refused file is opened by nobody who can see it');
select is((select string_agg(distinct pg_temp.open(s.n::text, pg_temp.uid(d)) ->> 'granted', ',') from staff s, unnest(array['506', '507', '508']) d),
  'false', 'nor by any staff role');
insert into app.documents (id, tenant_id, application_id, doc_type, s3_key, scan_status, uploaded_at, deleted_at)
select pg_temp.uid('527'), pg_temp.uid('1'), pg_temp.uid('401'), 'class_10', 'documents/' || pg_temp.uid('527'), 'clean', now(), now();
select is((select string_agg(distinct pg_temp.open(s, pg_temp.uid('527')) ->> 'code', ',') from unnest(array['201', '101']) s), 'not_ready', 'a clean file that was replaced is not opened');
select is(pg_temp.open('201', pg_temp.id('q1')) ->> 'code', 'not_ready', 'nor is a replaced one that was never checked');
select is(concat_ws(' ', pg_temp.open('203', pg_temp.uid('501')) ->> 'code', pg_temp.open('204', pg_temp.uid('501')) ->> 'code', pg_temp.open('101', pg_temp.uid('501'), 'aal1') ->> 'code'),
  'no_access no_access no_access', 'a linked parent, another applicant and staff without a second factor open nothing');

-- ---- E. Setup ----------------------------------------------------------------------------------------------------------------
create function pg_temp.req(p_sub text, p_programme text, p_list text, p_aal text default 'aal2') returns text
language sql as $$ select pg_temp.val(pg_temp.uid(p_sub), p_aal, format('select (api.set_required_documents(%L, %L::jsonb)) ->> ''status''', pg_temp.uid(p_programme), p_list)) $$;
select is(pg_temp.req('102', '11', '[{"type":"class_10","for":"all"},{"type":"passport","for":"nri_foreign"}]'), 'saved', 'the administrator says which files a programme asks for');
select is(concat_ws(' ', pg_temp.req('101', '11', '[]'), pg_temp.req('105', '11', '[]'), pg_temp.req('201', '11', '[]'), pg_temp.req('102', '11', '[]', 'aal1')),
  'denied denied denied denied', 'nobody else, and not without a second factor');
select is(
  concat_ws(' ', pg_temp.req('102', '11', '{}'), pg_temp.req('102', '11', '[{"type":"aadhaar","for":"all"}]'), pg_temp.req('102', '11', '[{"type":"photo","for":"some"}]'),
    pg_temp.req('102', '11', '[{"type":"photo","for":"all"},{"type":"photo","for":"if_applies"}]'), pg_temp.req('102', '11', '[{"type":"photo"}]'),
    pg_temp.req('102', '11', '[{"type":"photo","for":"all","x":1}]'), pg_temp.req('102', '11', '["photo"]')),
  'error:22023 error:22023 error:22023 error:22023 error:22023 error:22023 error:22023', 'a list that is not a list of known types, each once, is refused');
select is(pg_temp.req('102', '99', '[]'), 'not_found', 'an unknown programme is said to be unknown');
select is((select a -> 'required' from jsonb_array_elements(pg_temp.mine('201') -> 'applications') a where a ->> 'application_number' = 'APP-401'),
  '[{"for": "all", "type": "class_10"}, {"for": "nri_foreign", "type": "passport"}]'::jsonb, 'the applicant is shown that list');
select is(concat_ws(' ', pg_temp.val(pg_temp.uid('102'), 'aal2', $$select (api.set_digilocker_documents('  DL-DOC-7 ')) ->> 'status'$$),
    pg_temp.val(pg_temp.uid('101'), 'aal2', $$select (api.set_digilocker_documents('X')) ->> 'status'$$), pg_temp.mine('201') ->> 'digilocker'),
  'saved denied true', 'the administrator records the DigiLocker approval and the button shows');
select is((select (x ->> 'digilocker_ref') || ' ' || jsonb_array_length(x -> 'programmes')::text || ' ' ||
             (select p ->> 'name' from jsonb_array_elements(x -> 'programmes') p where jsonb_array_length(p -> 'required') = 2)
             from (select pg_temp.val(pg_temp.uid('102'), 'aal2', 'select api.document_settings()::text')::jsonb as x) q),
  'DL-DOC-7 5 BSc Computing', 'Setup shows the reference and each programme''s list');
select is(pg_temp.val(pg_temp.uid('105'), 'aal2', 'select api.document_settings()::text'), 'error:42501', 'and shows it to nobody without setup.manage');

select * from finish();
rollback;
