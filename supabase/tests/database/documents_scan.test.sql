-- R2-M4: the file's life after the upload. F is the service's functions (DigiLocker, the scan queue, the verdict, the
-- deletion queue's reader), G the trigger that fills the deletion queue, and the constraint that makes "clean" mean the key.
begin;
select plan(59);

create function pg_temp.val(p_sub uuid, p_stmt text) returns text
language plpgsql as $fn$
declare v text; v_state text;
begin
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', p_sub, 'aal', 'aal1')::text, true);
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
create function pg_temp.svc(p_stmt text) returns text
language plpgsql as $fn$
declare v text; v_state text;
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  begin
    set local role service_role;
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
create function pg_temp.err(p_stmt text) returns text
language plpgsql as $fn$
declare v_state text;
begin
  execute p_stmt;
  return 'ok';
exception when others then
  get stacked diagnostics v_state = returned_sqlstate;
  return 'error:' || v_state;
end
$fn$;
create function pg_temp.uid(p text) returns uuid language sql immutable as $$ select ('00000000-0000-4000-8000-' || lpad(p, 12, '0'))::uuid $$;
create function pg_temp.sha(p text) returns text language sql immutable as $$ select rpad(p, 64, '0') $$;

-- Account holders 201 to 203, leads 301 to 304, applications 401 to 405.
insert into auth.users (id, email) select pg_temp.uid(n::text), n || '@ds.invalid' from unnest(array[201, 202, 203]) n;
insert into app.tenants (id, name) values (pg_temp.uid('1'), 'College One');
insert into app.settings (singleton, tenant_id) values (true, pg_temp.uid('1'));
insert into app.programmes (id, tenant_id, name, level) values (pg_temp.uid('11'), pg_temp.uid('1'), 'BSc', 'UG'), (pg_temp.uid('12'), pg_temp.uid('1'), 'BA', 'UG');
insert into app.intakes (id, tenant_id, academic_year, opens_on) values (pg_temp.uid('21'), pg_temp.uid('1'), '2027-28', '2020-01-01');
insert into app.account_holders (id, tenant_id, kind) select pg_temp.uid(n::text), pg_temp.uid('1'), 'self' from unnest(array[201, 202, 203]) n;
insert into app.leads (id, tenant_id, enquiry_ref, first_name, last_name, dob_declared)
select pg_temp.uid(v.n), pg_temp.uid('1'), 'NA-27-DS' || v.n, v.first, v.last, '2000-01-01'
from (values ('301', 'Asha', 'Rao'), ('302', 'Bela', 'Sen'), ('303', 'Chand', 'Das'), ('304', 'Divya', 'Iyer')) v(n, first, last);
update app.leads set dob_declared = '2012-01-01' where id = pg_temp.uid('304');
insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view, consent_giver)
select pg_temp.uid('1'), pg_temp.uid(v.h), pg_temp.uid(v.l), 'self', true, true, true from (values ('201', '301'), ('202', '302'), ('203', '304')) v(h, l);
insert into app.consent_notices (id, tenant_id, version, language, body) values (pg_temp.uid('91'), pg_temp.uid('1'), 1, 'en',
  '{"title":"t","intro":"i","withdrawal":"w","fields":[{"key":"name","label":"Name"}],"purposes":[{"purpose":"counselling_contact","label":"c","detail":"d","required":true},{"purpose":"application_processing","label":"a","detail":"d","required":false}]}');
create function pg_temp.agree(p_lead text, p_given boolean default true) returns void language sql as $$
  insert into app.consents (tenant_id, lead_id, purpose, given_at, withdrawn_at, notice_id, channel)
  values (pg_temp.uid('1'), pg_temp.uid(p_lead), 'application_processing', case when p_given then now() end, case when p_given then null else now() end, pg_temp.uid('91'), 'portal')
$$;
select pg_temp.agree(n) from unnest(array['301', '302', '303', '304']) n;
insert into app.applications (id, tenant_id, lead_id, intake_id, programme_ids, status)
select pg_temp.uid(v.n), pg_temp.uid('1'), pg_temp.uid(v.l), pg_temp.uid('21'), array[pg_temp.uid(v.p)], v.s
from (values ('401', '301', '11', 'draft'), ('402', '301', '12', 'withdrawn'), ('403', '302', '11', 'draft'), ('404', '303', '11', 'draft'), ('405', '304', '11', 'draft')) v(n, l, p, s);

create function pg_temp.doc(p_id text, p_app text, p_type text, p_folder text, p_status text, p_extra text default '') returns text
language sql as $$
  select pg_temp.err(format('insert into app.documents (id, tenant_id, application_id, doc_type, s3_key, scan_status%s) values (%L, %L, %L, %L, %L, %L%s)',
    case when p_extra = '' then '' else ', ' || split_part(p_extra, '=', 1) end, pg_temp.uid(p_id), pg_temp.uid('1'), pg_temp.uid(p_app), p_type, p_folder || '/' || pg_temp.uid(p_id), p_status,
    case when p_extra = '' then '' else ', ' || split_part(p_extra, '=', 2) end))
$$;
create function pg_temp.queued() returns text
language sql as $$ select coalesce(string_agg(split_part(s3_key, '/', 1) || ':' || right(s3_key, 3), ' ' order by right(s3_key, 3), s3_key), '') from app.file_deletions $$;

-- ---- the table ---------------------------------------------------------------------------------------------------------------
select is(pg_temp.doc('501', '401', 'class_10', 'quarantine', 'clean'), 'error:23514', 'a clean file cannot sit in quarantine');
select is(concat_ws(' ', pg_temp.doc('501', '401', 'class_10', 'documents', 'pending'), pg_temp.doc('501', '401', 'class_10', 'documents', 'infected'),
    pg_temp.doc('501', '401', 'class_10', 'documents', 'refused'), pg_temp.doc('501', '401', 'class_10', 'documents', 'error')),
  'error:23514 error:23514 error:23514 error:23514', 'and only a clean file has a documents key');
select is(pg_temp.doc('501', '401', 'class_10', 'quarantine', 'pending', 'issuer=''CBSE'''), 'error:23514', 'only a DigiLocker file names an issuer');
select is(pg_temp.doc('501', '401', 'class_10', 'quarantine', 'pending', 'size_bytes=10485761'), 'error:23514', 'a file over 10 MB is not stored');
select is(pg_temp.doc('501', '401', 'class_10', 'documents', 'clean'), 'ok', 'a clean file has a documents key');
select is(pg_temp.doc('502', '401', 'class_10', 'documents', 'clean'), 'error:23505', 'one live clean file per application and type');
select is(concat_ws(' ', pg_temp.doc('503', '401', 'class_10', 'quarantine', 'pending'), pg_temp.doc('504', '401', 'class_10', 'quarantine', 'refused')),
  'ok error:23505', 'and one live file that is not clean');

-- ---- G. the deletion queue ----------------------------------------------------------------------------------------------------
select is(pg_temp.queued(), '', 'a new row queues nothing');
update app.documents set deleted_at = now() where id = pg_temp.uid('503');
select is(pg_temp.queued(), 'documents:503 quarantine:503', 'a soft delete queues both keys of the file');
delete from app.documents where id = pg_temp.uid('503');
select is(pg_temp.queued(), 'documents:503 quarantine:503', 'deleting it again queues nothing twice');
delete from app.documents where id = pg_temp.uid('501');
select is(pg_temp.queued(), 'documents:501 quarantine:501 documents:503 quarantine:503', 'a hard delete queues both keys');
select is(concat_ws(' ',
    pg_temp.val(pg_temp.uid('201'), 'select count(*)::text from app.file_deletions'),
    pg_temp.val(pg_temp.uid('201'), 'delete from app.file_deletions returning 1'),
    pg_temp.svc('select count(*)::text from app.file_deletions')),
  'error:42501 error:42501 error:42501', 'no client role reads or writes the queue');
delete from app.file_deletions;

-- ---- F. DigiLocker -------------------------------------------------------------------------------------------------------------
create function pg_temp.dl(p_user text, p_app text, p_name text, p_dob text default '2000-01-01', p_type text default 'class_10', p_sha text default 'aa') returns jsonb
language sql as $$
  select pg_temp.svc(format('select api.svc_digilocker_document(%L, %L, %L, ''CBSE'', ''in.gov.cbse-1'', %L, %L::date, 1000, %L, ''application/pdf'')::text',
    pg_temp.uid(p_user), pg_temp.uid(p_app), p_type, p_name, nullif(p_dob, ''), pg_temp.sha(p_sha)))::jsonb
$$;
select is(pg_temp.dl('201', '401', 'Asha Rao') ->> 'status', 'method_unavailable', 'no DigiLocker document without its own approval reference');
update app.settings set digilocker_documents_ref = 'DL-DOC-7';
select is(pg_temp.dl('202', '401', 'Asha Rao') ->> 'status', 'denied', 'only the account that owns the profile');
select is(pg_temp.dl('201', '401', 'Asha Kumari') ->> 'status', 'name_mismatch', 'every name of the profile must be in the DigiLocker name');
select is(pg_temp.dl('201', '401', 'Asha Rao', '2001-01-01') ->> 'status', 'dob_mismatch', 'and the date of birth must be the profile''s when DigiLocker gives one');
select is((select count(*)::int from app.documents where source = 'digilocker'), 0, 'a mismatch stores nothing');
select is((select string_agg(detail ->> 'code', ' ' order by id) from app.audit_log where action = 'access_denied' and detail ->> 'kind' = 'digilocker_document' and detail ->> 'code' like '%mismatch'),
  'name_mismatch dob_mismatch', 'and is audited');
select is(concat_ws(' ', pg_temp.dl('201', '401', 'Asha Rao', '', 'passport') ->> 'status', pg_temp.dl('201', '402', 'Asha Rao') ->> 'status'),
  'bad_input closed', 'a type DigiLocker does not give and a closed application are refused');
select pg_temp.agree('301', false);
select is(pg_temp.dl('201', '401', 'Asha Rao') ->> 'status', 'consent_needed', 'nothing is fetched after the consent to application processing is withdrawn');
select pg_temp.agree('301');
create temp table r (k text primary key, v jsonb);
insert into r values ('d', pg_temp.dl('201', '401', 'ASHA KUMARI RAO', '', 'class_10'));
create function pg_temp.id(p_k text) returns uuid language sql as $$ select (v ->> 'document_id')::uuid from r where k = p_k $$;
select ok((select v ->> 'status' = 'started' and v ->> 'key' ~ '^quarantine/' from r where k = 'd'), 'a matching name starts a row in quarantine, with no date of birth given');
select is((select source || ' ' || issuer || ' ' || issuer_ref || ' ' || verification_status || ' ' || scan_status || ' ' || coalesce(uploaded_at::text, 'unfinished')
             from app.documents where id = pg_temp.id('d')), 'digilocker CBSE in.gov.cbse-1 pending pending unfinished', 'it says where it came from and is still to be checked');
select is(pg_temp.val(pg_temp.uid('201'), format('select coalesce(api.my_upload(%L)::text, ''null'')', pg_temp.id('d'))), 'null', 'nobody is told where to write a DigiLocker file, its owner included');
select is(pg_temp.val(pg_temp.uid('201'), format('select (api.finish_document(%L)) ->> ''status''', pg_temp.id('d'))), 'finished', 'the person''s token finishes it once the bytes are stored');
insert into app.applicants (lead_id, tenant_id, legal_name) values (pg_temp.uid('301'), pg_temp.uid('1'), 'Ashalata Rao');
select is(concat_ws(' ', pg_temp.dl('201', '401', 'Asha Rao', '', 'class_12', 'bb') ->> 'status', pg_temp.dl('201', '401', 'Ashalata Rao', '2000-01-01', 'class_12', 'bb') ->> 'status'),
  'name_mismatch started', 'the legal name is the one compared when there is one');
update app.leads set restricted_at = now(), erasure_state = 'restricted', erase_after = current_date + 400 where id = pg_temp.uid('302');
update app.leads set frozen_at = now(), erasure_state = 'restricted', erase_after = current_date + 15 where id = pg_temp.uid('304');
select is(concat_ws(' ', pg_temp.dl('202', '403', 'Bela Sen') ->> 'status', pg_temp.dl('203', '405', 'Divya Iyer', '2012-01-01') ->> 'status'),
  'denied denied', 'a restricted or frozen profile takes no document');

insert into app.documents (tenant_id, application_id, doc_type, s3_key, deleted_at)
select pg_temp.uid('1'), pg_temp.uid('401'), 'photo', 'quarantine/' || gen_random_uuid(), now()
from generate_series(1, 40 - (select count(*)::int from app.documents where application_id = pg_temp.uid('401')));
select is(pg_temp.dl('201', '401', 'Asha Rao', '', 'class_12', 'cc') ->> 'status', 'too_many', 'the forty files a day are counted for DigiLocker too');

-- ---- F. the scan queue ----------------------------------------------------------------------------------------------------------
delete from app.documents;
delete from app.file_deletions;
insert into app.documents (id, tenant_id, application_id, doc_type, s3_key, sha256, size_bytes, content_type, uploaded_at, created_at)
select pg_temp.uid(v.n), pg_temp.uid('1'), pg_temp.uid(v.a), v.t, 'quarantine/' || pg_temp.uid(v.n), pg_temp.sha(v.n), 1000, 'application/pdf',
       case when v.up is null then null else now() - v.up::interval end, now() - v.made::interval
from (values ('601', '401', 'class_10', '2 minutes', '3 minutes'), ('602', '401', 'class_12', '5 minutes', '6 minutes'), ('603', '401', 'photo', null, '25 hours'),
             ('604', '401', 'signature', null, '23 hours'), ('605', '401', 'migration', '1 minute', '2 minutes'), ('606', '404', 'class_10', '30 seconds', '1 minute')) v(n, a, t, up, made);
update app.documents set deleted_at = now() where id = pg_temp.uid('605');
delete from app.file_deletions;
select is(pg_temp.svc($$select string_agg(right(key, 3), ' ') || ' ' || bool_and(sha256 ~ '^[0-9a-f]{64}$' and size_bytes = 1000 and content_type = 'application/pdf' and waiting_seconds >= 29)::text
                          from api.svc_documents_to_scan(10)$$), '602 601 606 true', 'finished, unscanned, undeleted files are listed oldest first');
select is((select string_agg(right(id::text, 3), ' ' order by id) from app.documents), '601 602 604 605 606', 'an upload never finished within 24 hours is removed');
select is(pg_temp.queued(), 'documents:603 quarantine:603', 'and its file is queued for deletion');
select is(pg_temp.svc('select count(*)::text from api.svc_documents_to_scan(1)'), '1', 'the list takes a limit');
create function pg_temp.after(p_after text, p_limit integer default 10) returns text
language sql as $$
  select pg_temp.svc(format('select coalesce(string_agg(right(key, 3), '' ''), ''none'') from api.svc_documents_to_scan(%s, %L)', p_limit, pg_temp.uid(p_after)))
$$;
select is(pg_temp.after('602'), '601 606', 'the list goes on after a given file, in the same order');
select is(pg_temp.after('606'), 'none', 'after the last file there are none');
update app.documents set uploaded_at = (select uploaded_at from app.documents where id = pg_temp.uid('601')) where id = pg_temp.uid('606');
select is(concat_ws(' ', pg_temp.after('602', 1), pg_temp.after('601', 1), pg_temp.after('606', 1)), '601 606 none', 'two files uploaded at the same moment are neither skipped nor repeated');

-- ---- F. the verdict --------------------------------------------------------------------------------------------------------------
create function pg_temp.result(p_id text, p_status text, p_note text default null, p_sha text default null, p_mime text default null) returns text
language sql as $$
  select pg_temp.svc(format('select api.svc_document_result(%L, %L, %L, %L, %L)::text', pg_temp.uid(p_id), p_status, p_note, case when p_sha is null then null else pg_temp.sha(p_sha) end, p_mime))
$$;
delete from app.file_deletions;
select is(concat_ws(' ', pg_temp.result('601', 'ready'), pg_temp.result('601', 'clean', null, null, 'application/pdf'), pg_temp.result('601', 'clean', null, 'c1'),
    pg_temp.result('601', 'refused', 'because'), pg_temp.result('601', 'pending')),
  'error:22023 error:22023 error:22023 error:22023 error:22023', 'an unknown verdict or note, and a clean one without its hash and type, are refused');
select is(pg_temp.result('604', 'clean', null, 'c1', 'application/pdf'), 'false', 'an unfinished upload gets no verdict');
select is(pg_temp.result('605', 'clean', null, 'c1', 'application/pdf'), 'false', 'nor does a deleted one');
select is(pg_temp.result('601', 'clean', null, 'c1', 'image/jpeg'), 'true', 'a clean verdict');
select is((select scan_status || ' ' || s3_key || ' ' || sha256 || ' ' || content_type || ' ' || (scanned_at is not null)::text from app.documents where id = pg_temp.uid('601')),
  'clean documents/' || pg_temp.uid('601') || ' ' || pg_temp.sha('c1') || ' image/jpeg true', 'moves the file to documents under the same name with the worker''s hash');
select is(pg_temp.queued(), 'quarantine:601', 'and queues the quarantine copy');
create temp table seen as select updated_at, s3_key from app.documents where id = pg_temp.uid('601');
select is(concat_ws(' ', pg_temp.result('601', 'clean', null, 'c2', 'application/pdf'), pg_temp.result('601', 'infected')), 'true true', 'a second verdict says the copy in documents is in use');
select ok((select d.updated_at = s.updated_at and d.s3_key = s.s3_key and d.scan_status = 'clean' from app.documents d, seen s where d.id = pg_temp.uid('601')), 'and leaves the row as it was');

-- Replacing: the clean file stays until the new one is clean.
insert into r values ('n', pg_temp.val(pg_temp.uid('201'), format('select api.start_document(%L, ''class_10'', 1000, %L, ''application/pdf'')::text', pg_temp.uid('401'), pg_temp.sha('e1')))::jsonb);
select is(pg_temp.val(pg_temp.uid('201'), format('select (api.finish_document(%L)) ->> ''status''', pg_temp.id('n'))), 'finished', 'a new file of the same type is uploaded');
select ok((select deleted_at is null from app.documents where id = pg_temp.uid('601')), 'the old clean file is still there while the new one waits');
select pg_temp.svc(format('select api.svc_document_result(%L, ''clean'', null, %L, ''application/pdf'')::text', pg_temp.id('n'), pg_temp.sha('e1')));
select is((select string_agg((id = pg_temp.id('n'))::text || ':' || scan_status || ':' || (deleted_at is null)::text, ' ' order by id = pg_temp.id('n'))
             from app.documents where application_id = pg_temp.uid('401') and doc_type = 'class_10'),
  'false:clean:false true:clean:true', 'and is replaced once the new one is clean');
select ok((select count(*) = 2 from app.file_deletions where s3_key in ('documents/' || pg_temp.uid('601'), 'quarantine/' || pg_temp.uid('601'))), 'its file is queued');

select is(concat_ws(' ', pg_temp.result('602', 'infected'), pg_temp.result('606', 'refused', 'aadhaar')), 'true true', 'an infected and a refused verdict');
select is((select string_agg(scan_status || ':' || coalesce(scan_note, '-') || ':' || split_part(s3_key, '/', 1) || ':' || (deleted_at is null)::text, ' ' order by id)
             from app.documents where id in (pg_temp.uid('602'), pg_temp.uid('606'))), 'infected:-:quarantine:true refused:aadhaar:quarantine:true', 'keep the row, with the reason and no documents key');
select is((select count(*)::integer from app.file_deletions where s3_key in ('quarantine/' || pg_temp.uid('602'), 'documents/' || pg_temp.uid('602'), 'quarantine/' || pg_temp.uid('606'), 'documents/' || pg_temp.uid('606'))),
  4, 'and queue both keys, as an earlier pass may have copied the file');
update app.documents set uploaded_at = now() where id = pg_temp.uid('604');
select is(pg_temp.result('604', 'error', 'unscannable'), 'true', 'an error verdict is taken too');
select is((select scan_status || ' ' || scan_note from app.documents where id = pg_temp.uid('604')), 'error unscannable', 'and kept with its reason');

-- The college verified the old file while the new one waited: the verified one stands.
insert into app.documents (id, tenant_id, application_id, doc_type, s3_key, scan_status, verification_status, uploaded_at)
values (pg_temp.uid('607'), pg_temp.uid('1'), pg_temp.uid('404'), 'passport', 'documents/' || pg_temp.uid('607'), 'clean', 'verified', now());
insert into app.documents (id, tenant_id, application_id, doc_type, s3_key, uploaded_at) values (pg_temp.uid('608'), pg_temp.uid('1'), pg_temp.uid('404'), 'passport', 'quarantine/' || pg_temp.uid('608'), now());
select is(pg_temp.result('608', 'clean', null, 'c1', 'application/pdf'), 'false', 'a file that turns clean after the college verified the old one is not taken');
select is((select (d.deleted_at is null)::text || ' ' || (n.deleted_at is null)::text from app.documents d, app.documents n where d.id = pg_temp.uid('607') and n.id = pg_temp.uid('608')),
  'true false', 'the verified file stands and the newer one is dropped');

-- ---- F. the queue's reader -----------------------------------------------------------------------------------------------------
delete from app.file_deletions;
insert into app.file_deletions (tenant_id, s3_key, created_at) values (pg_temp.uid('1'), 'quarantine/new', now()), (pg_temp.uid('1'), 'quarantine/old', now() - interval '1 hour');
select is(pg_temp.svc('select string_agg(key, '' '') from api.svc_files_to_delete(10)'), 'quarantine/old quarantine/new', 'the oldest files to delete come first');
select is(concat_ws(' ', pg_temp.svc(format('select api.svc_file_deleted(%L)::text', (select id from app.file_deletions where s3_key = 'quarantine/old'))),
    pg_temp.svc(format('select api.svc_file_deleted(%L)::text', pg_temp.uid('999')))), 'true false', 'the worker reports a deletion once');
select is((select string_agg(s3_key, ' ') from app.file_deletions), 'quarantine/new', 'and the deleted file leaves the queue');
select is(pg_temp.val(pg_temp.uid('201'), 'select count(*)::text from api.svc_files_to_delete(10)'), 'error:42501', 'a signed-in person cannot call the service functions');

-- ---- G. purge and the frozen erasure -----------------------------------------------------------------------------------------
delete from app.documents;
delete from app.file_deletions;
insert into app.documents (id, tenant_id, application_id, doc_type, s3_key, scan_status)
values (pg_temp.uid('701'), pg_temp.uid('1'), pg_temp.uid('403'), 'class_10', 'documents/' || pg_temp.uid('701'), 'clean'),
       (pg_temp.uid('702'), pg_temp.uid('1'), pg_temp.uid('405'), 'class_10', 'quarantine/' || pg_temp.uid('702'), 'pending');
update app.leads set erase_after = current_date - 1 where id in (pg_temp.uid('302'), pg_temp.uid('304'));
select pg_temp.svc(format('select api.svc_purge_run(now(), array[%L]::uuid[])::text', pg_temp.uid('302')));
select is(pg_temp.queued(), 'documents:701 quarantine:701', 'the nightly purge queues both keys of a profile''s files');
delete from app.file_deletions;
select pg_temp.svc('select api.svc_erase_frozen(current_date)::text');
select is(pg_temp.queued(), 'documents:702 quarantine:702', 'and so does the erasure of a frozen profile');

select * from finish();
rollback;
