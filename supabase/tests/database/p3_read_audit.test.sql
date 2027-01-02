-- R2-M1 acceptance: every read of a single P3 record is in the audit log (blueprint 2.2, 4.5 item 10, C-3). The one reader of a
-- P3 row so far is api.get_applicant_sensitive; no function reads the other P3 tables yet, and the last check keeps it so.
begin;
select plan(33);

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
create function pg_temp.read(p_sub uuid, p_lead uuid, p_aal text default 'aal2') returns jsonb
language sql as $fn$
  select case when v like 'error:%' then jsonb_build_object('code', v) else v::jsonb end
  from pg_temp.val(p_sub, p_aal, format('select api.get_applicant_sensitive(%L)::text', p_lead)) v
$fn$;

-- Staff: 01 director, 04 team A leader, 06 team A counsellor (owns L1), 09 scrutiny (queue under_scrutiny, P1), 10 merit and
-- offers (P1), 11 accounts. 55..01 is L1's applicant, 55..03 a parent linked by that adult applicant.
insert into auth.users (id, email)
select u::uuid, u || '@p3.invalid' from unnest(array[
  '44444444-4444-4444-8444-000000000001', '44444444-4444-4444-8444-000000000004', '44444444-4444-4444-8444-000000000006',
  '44444444-4444-4444-8444-000000000009', '44444444-4444-4444-8444-000000000010', '44444444-4444-4444-8444-000000000011',
  '55555555-5555-4555-8555-000000000001', '55555555-5555-4555-8555-000000000003']) as u;
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id, parent_path_signoff_ref) values (true, '11111111-1111-4111-8111-000000000001', 'test');
insert into app.programmes (id, tenant_id, name, level) values ('33333333-3333-4333-8333-000000000001', '11111111-1111-4111-8111-000000000001', 'BSc', 'UG');
insert into app.intakes (id, tenant_id, academic_year) values ('eeeeeeee-eeee-4eee-8eee-000000000001', '11111111-1111-4111-8111-000000000001', '2027-28');
insert into app.teams (id, tenant_id, name) values ('22222222-2222-4222-8222-000000000001', '11111111-1111-4111-8111-000000000001', 'Team A');
insert into app.staff_users (id, tenant_id, name)
select u::uuid, '11111111-1111-4111-8111-000000000001', n from (values
  ('44444444-4444-4444-8444-000000000001', 'Dir'), ('44444444-4444-4444-8444-000000000004', 'Tl'), ('44444444-4444-4444-8444-000000000006', 'Cns'),
  ('44444444-4444-4444-8444-000000000009', 'Scr'), ('44444444-4444-4444-8444-000000000010', 'Mof'), ('44444444-4444-4444-8444-000000000011', 'Acc')) v(u, n);
insert into app.memberships (tenant_id, staff_user_id, role_id, team_id, programme_ids, queue_stages)
select '11111111-1111-4111-8111-000000000001', v.sid::uuid, (select id from app.roles where code = v.role), v.team::uuid, v.progs, v.stages
from (values
  ('44444444-4444-4444-8444-000000000001', 'DIR', null, '{}'::uuid[], '{}'::text[]),
  ('44444444-4444-4444-8444-000000000004', 'TL', '22222222-2222-4222-8222-000000000001', '{}', '{}'),
  ('44444444-4444-4444-8444-000000000006', 'CNS', '22222222-2222-4222-8222-000000000001', '{}', '{}'),
  ('44444444-4444-4444-8444-000000000009', 'SCR', null, array['33333333-3333-4333-8333-000000000001']::uuid[], array['under_scrutiny']),
  ('44444444-4444-4444-8444-000000000010', 'MOF', null, array['33333333-3333-4333-8333-000000000001']::uuid[], '{}'),
  ('44444444-4444-4444-8444-000000000011', 'ACC', null, array['33333333-3333-4333-8333-000000000001']::uuid[], array['under_scrutiny'])
) as v(sid, role, team, progs, stages);
insert into app.account_holders (id, tenant_id, kind) values ('55555555-5555-4555-8555-000000000001', '11111111-1111-4111-8111-000000000001', 'self');
insert into app.account_holders (id, tenant_id, kind, digilocker_ref, digilocker_verified_at)
  values ('55555555-5555-4555-8555-000000000003', '11111111-1111-4111-8111-000000000001', 'parent', 'token', now());
-- L1: in the scrutiny queue. L2: restricted. L3: submitted, not yet in the queue.
insert into app.leads (id, tenant_id, enquiry_ref, owner_id, team_id, dob_declared)
select u::uuid, '11111111-1111-4111-8111-000000000001', r, '44444444-4444-4444-8444-000000000006', '22222222-2222-4222-8222-000000000001', date '2000-01-01'
from (values ('77777777-7777-4777-8777-000000000001', 'NA-27-P30001'), ('77777777-7777-4777-8777-000000000002', 'NA-27-P30002'), ('77777777-7777-4777-8777-000000000003', 'NA-27-P30003')) v(u, r);
insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view, can_pay, consent_giver) values
  ('11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000001', '77777777-7777-4777-8777-000000000001', 'self', true, true, true, true),
  ('11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000003', '77777777-7777-4777-8777-000000000001', 'parent', false, false, true, false);
insert into app.applications (id, tenant_id, lead_id, intake_id, programme_ids, status)
select a::uuid, '11111111-1111-4111-8111-000000000001', u::uuid, 'eeeeeeee-eeee-4eee-8eee-000000000001', array['33333333-3333-4333-8333-000000000001']::uuid[], s
from (values ('77777777-7777-4777-8777-000000000001', 'under_scrutiny', 'abababab-abab-4bab-8bab-000000000001'),
  ('77777777-7777-4777-8777-000000000002', 'under_scrutiny', 'abababab-abab-4bab-8bab-000000000002'),
  ('77777777-7777-4777-8777-000000000003', 'submitted', 'abababab-abab-4bab-8bab-000000000003')) v(u, s, a);
insert into app.applicant_sensitive (lead_id, tenant_id, category, religion, family_income_enc, passport_no_enc, apaar_id_enc)
select u::uuid, '11111111-1111-4111-8111-000000000001', 'sc', 'zzreligionzz', decode('0102', 'hex'), decode('0304', 'hex'), decode('0506', 'hex')
from unnest(array['77777777-7777-4777-8777-000000000001', '77777777-7777-4777-8777-000000000002', '77777777-7777-4777-8777-000000000003']) as u;
-- L2 has a row in every other R2 table that hangs off a lead or an application too, before it is restricted.
do $f$
declare
  v_t uuid := '11111111-1111-4111-8111-000000000001'; v_prog uuid := '33333333-3333-4333-8333-000000000001';
  v_intake uuid := 'eeeeeeee-eeee-4eee-8eee-000000000001'; v_lead uuid := '77777777-7777-4777-8777-000000000002';
  v_app uuid := 'abababab-abab-4bab-8bab-000000000002'; v_pay uuid; v_list uuid; v_cell uuid;
begin
  insert into app.applicants (lead_id, tenant_id) values (v_lead, v_t);
  insert into app.guardians (tenant_id, lead_id, relation) values (v_t, v_lead, 'mother');
  insert into app.academic_records (tenant_id, lead_id, kind) values (v_t, v_lead, 'class_12');
  insert into app.application_status_history (tenant_id, application_id, to_status) values (v_t, v_app, 'under_scrutiny');
  insert into app.documents (tenant_id, application_id, doc_type, s3_key) values (v_t, v_app, 'class_10', 'a');
  insert into app.offers (tenant_id, application_id, programme_id) values (v_t, v_app, v_prog);
  insert into app.payments (tenant_id, application_id, payer, purpose, amount_paise) values (v_t, v_app, 'applicant', 'application_fee', 1) returning id into v_pay;
  insert into app.refunds (tenant_id, application_id, payment_id, reason, amount_paise) values (v_t, v_app, v_pay, 'test', 1);
  insert into app.merit_rules (tenant_id, programme_id, intake_id, version, rules) values (v_t, v_prog, v_intake, 1, '{}');
  insert into app.merit_lists (tenant_id, programme_id, intake_id, round, category) values (v_t, v_prog, v_intake, 1, 'sc') returning id into v_list;
  insert into app.merit_list_entries (tenant_id, merit_list_id, application_id, rank_overall, rank_category, score) values (v_t, v_list, v_app, 1, 1, 1);
  insert into app.waitlist_entries (tenant_id, programme_id, intake_id, round, category, application_id, position) values (v_t, v_prog, v_intake, 1, 'sc', v_app, 1);
  insert into app.seat_matrix (tenant_id, programme_id, intake_id, category, sanctioned) values (v_t, v_prog, v_intake, 'sc', 1) returning id into v_cell;
  insert into app.seat_allocations (tenant_id, seat_matrix_id, application_id, lead_id, intake_id, status) values (v_t, v_cell, v_app, v_lead, v_intake, 'held');
end
$f$;
-- How many of L2's rows the director's policies let through, table by table, read as app_owner as every api function reads.
-- The ids are written out: looking the application up would itself be hidden by the applications policy.
create function pg_temp.l2_rows() returns text
language plpgsql as $fn$
declare t record; v_out text[] := '{}'; v_n bigint;
begin
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', '44444444-4444-4444-8444-000000000001', 'aal', 'aal2')::text, true);
  set local role app_owner;
  for t in
    select * from (values
      ('applicants', 'lead_id'), ('applicant_sensitive', 'lead_id'), ('guardians', 'lead_id'), ('academic_records', 'lead_id'), ('applications', 'lead_id'),
      ('application_status_history', 'application_id'), ('documents', 'application_id'), ('offers', 'application_id'), ('payments', 'application_id'),
      ('refunds', 'application_id'), ('merit_list_entries', 'application_id'), ('waitlist_entries', 'application_id'), ('seat_allocations', 'application_id')
    ) as v(name, col)
  loop
    execute format('select count(*) from app.%I where %I = %L', t.name, t.col,
      case t.col when 'lead_id' then '77777777-7777-4777-8777-000000000002' else 'abababab-abab-4bab-8bab-000000000002' end) into v_n;
    v_out := v_out || (t.name || '=' || v_n);
  end loop;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return array_to_string(v_out, ' ');
end
$fn$;
select is(pg_temp.l2_rows(),
  'applicants=1 applicant_sensitive=1 guardians=1 academic_records=1 applications=1 application_status_history=1 documents=1 offers=1 payments=1 refunds=1 merit_list_entries=1 waitlist_entries=1 seat_allocations=1',
  'before the restriction the director reads a row of L2 in each table');
update app.leads set erasure_state = 'restricted', restricted_at = now() where id = '77777777-7777-4777-8777-000000000002';
select is(pg_temp.l2_rows(),
  'applicants=0 applicant_sensitive=0 guardians=0 academic_records=0 applications=0 application_status_history=0 documents=0 offers=0 payments=0 refunds=0 merit_list_entries=0 waitlist_entries=0 seat_allocations=0',
  'after it, none: a restricted profile is closed to the director in every R2 table');

create temp table answer (who text primary key, j jsonb);
insert into answer values ('scr', pg_temp.read('44444444-4444-4444-8444-000000000009', '77777777-7777-4777-8777-000000000001'));

-- ---- a granted read ------------------------------------------------------------------------------------------------------------
select is((select j ->> 'code' from answer where who = 'scr'), 'ok', 'the scrutiny officer reads the record of an applicant in their queue');
select is((select j -> 'data' ->> 'category' from answer where who = 'scr'), 'sc', 'with the category');
select is((select string_agg(k, ',' order by k) from answer, jsonb_object_keys(j -> 'data') k where who = 'scr'), 'category', 'the category and nothing else: religion and minority status wait for the reveal (4.4), the encrypted columns for their readers');
select is(
  (select string_agg(concat_ws(' ', action, table_name, row_id, detail ->> 'kind'), '; ') from app.audit_log where actor_id = '44444444-4444-4444-8444-000000000009'),
  'privileged_read applicant_sensitive 77777777-7777-4777-8777-000000000001 single_record',
  'one read, one privileged_read row naming the record');
select is(
  (select array_to_string(fields, ',') from app.audit_log where actor_id = '44444444-4444-4444-8444-000000000009' and action = 'privileged_read'),
  'category',
  'and the names of the columns that left');
select is((select pg_temp.read('44444444-4444-4444-8444-000000000010', '77777777-7777-4777-8777-000000000001') ->> 'code'), 'ok', 'the merit and offers officer reads it too');
select is((select pg_temp.read('55555555-5555-4555-8555-000000000001', '77777777-7777-4777-8777-000000000001', null) ->> 'code'), 'ok', 'and the applicant reads their own');
select is((select count(*) from app.audit_log where action = 'privileged_read' and table_name = 'applicant_sensitive'), 3::bigint, 'three reads, three rows');

-- ---- refused reads -------------------------------------------------------------------------------------------------------------
select is((select pg_temp.read('44444444-4444-4444-8444-000000000006', '77777777-7777-4777-8777-000000000001') ->> 'code'), 'no_access', 'the counsellor who owns the lead is refused');
select is(
  (select string_agg(concat_ws(' ', action, table_name, row_id, detail ->> 'kind', detail ->> 'code'), '; ') from app.audit_log where actor_id = '44444444-4444-4444-8444-000000000006'),
  'access_denied applicant_sensitive 77777777-7777-4777-8777-000000000001 sensitive_read no_access',
  'and the refusal is in the log');
select is((select string_agg(pg_temp.read(u::uuid, '77777777-7777-4777-8777-000000000001') ->> 'code', ',') from unnest(array['44444444-4444-4444-8444-000000000011', '44444444-4444-4444-8444-000000000004']) u),
  'no_access,no_access', 'accounts and the team leader are refused');
select is((select pg_temp.read('55555555-5555-4555-8555-000000000003', '77777777-7777-4777-8777-000000000001', null) ->> 'code'), 'no_access', 'so is a parent linked by an adult applicant');
select is((select pg_temp.read('44444444-4444-4444-8444-000000000009', '77777777-7777-4777-8777-000000000001', 'aal1') ->> 'code'), 'no_access', 'so is the scrutiny officer without a second factor');
select is((select pg_temp.read('44444444-4444-4444-8444-000000000009', '77777777-7777-4777-8777-000000000003') ->> 'code'), 'no_access', 'and for an applicant who is not in their queue');
select is((select pg_temp.read('44444444-4444-4444-8444-000000000001', '77777777-7777-4777-8777-000000000002') ->> 'code'), 'no_access', 'a restricted profile is closed to the director');
select is((select pg_temp.read('44444444-4444-4444-8444-000000000001', '77777777-7777-4777-8777-0000000000ff') ->> 'code'), 'no_access', 'a lead that does not exist gets the same answer');
select is((select count(*) from app.audit_log where action = 'privileged_read' and table_name = 'applicant_sensitive'), 3::bigint, 'no refused call is logged as a read');
select is(pg_temp.val(null, null, $$ select api.get_applicant_sensitive('77777777-7777-4777-8777-000000000001')::text $$), 'error:42501', 'the anon role cannot call it at all');

-- ---- the accessibility flag on a lead record (R2-M2) -----------------------------------------------------------------------------
-- A counsellor may read "needs accessibility support" of their own lead and nothing else of the sensitive record.
update app.applicant_sensitive set needs_support = true where lead_id = '77777777-7777-4777-8777-000000000001';
update app.leads set owner_id = null where id = '77777777-7777-4777-8777-000000000003';
create function pg_temp.flag(p_sub uuid, p_lead uuid, p_aal text default 'aal2') returns text
language sql as $fn$ select pg_temp.val(p_sub, p_aal, format('select api.accessibility_support(%L)::text', p_lead)) $fn$;
select is(pg_temp.flag('44444444-4444-4444-8444-000000000006', '77777777-7777-4777-8777-000000000001')::jsonb, '{"granted": true, "code": "ok", "needs_support": true}'::jsonb,
  'the counsellor who owns the lead reads the flag, and the answer holds nothing else');
select is(
  (select string_agg(concat_ws(' ', action, table_name, row_id, array_to_string(fields, ',')), '; ') from app.audit_log
    where actor_id = '44444444-4444-4444-8444-000000000006' and action = 'privileged_read'),
  'privileged_read applicant_sensitive 77777777-7777-4777-8777-000000000001 needs_support',
  'one call, one privileged_read row');
select is(
  (select string_agg(pg_temp.flag(u::uuid, '77777777-7777-4777-8777-000000000001')::jsonb ->> 'needs_support', ',') from unnest(array[
    '44444444-4444-4444-8444-000000000001', '44444444-4444-4444-8444-000000000009', '44444444-4444-4444-8444-000000000010']) u),
  'true,true,true', 'director, scrutiny and merit officers, with the full sensitive grant, read it');
select is(pg_temp.flag('55555555-5555-4555-8555-000000000001', '77777777-7777-4777-8777-000000000001', null)::jsonb ->> 'needs_support', 'true', 'and the applicant their own');
select is(pg_temp.flag('44444444-4444-4444-8444-000000000001', '77777777-7777-4777-8777-000000000003')::jsonb ->> 'needs_support', 'false', 'nothing answered is no');
select is(
  (select string_agg(pg_temp.flag(u::uuid, '77777777-7777-4777-8777-000000000001')::jsonb ->> 'code', ',') from unnest(array[
    '44444444-4444-4444-8444-000000000004', '44444444-4444-4444-8444-000000000011']) u),
  'no_access,no_access', 'the team leader and accounts, whose grant is limited, are refused');
select is(pg_temp.flag('44444444-4444-4444-8444-000000000006', '77777777-7777-4777-8777-000000000003')::jsonb,
  '{"granted": false, "code": "no_access"}'::jsonb, 'a counsellor who does not own the lead gets no answer');
select is(pg_temp.flag('44444444-4444-4444-8444-000000000006', '77777777-7777-4777-8777-000000000002')::jsonb ->> 'code', 'no_access', 'nor for their own lead once it is restricted');
select is(pg_temp.flag('44444444-4444-4444-8444-000000000006', '77777777-7777-4777-8777-000000000001', 'aal1')::jsonb ->> 'code', 'no_access', 'nor without the second factor');
select is(pg_temp.flag('55555555-5555-4555-8555-000000000003', '77777777-7777-4777-8777-000000000001', null)::jsonb ->> 'code', 'no_access', 'nor a parent linked by an adult applicant');
select is(pg_temp.flag(null, '77777777-7777-4777-8777-000000000001', null), 'error:42501', 'anonymous cannot call it');
select is(
  (select count(*)::int from app.audit_log where actor_id = '44444444-4444-4444-8444-000000000006' and action = 'access_denied' and detail ->> 'kind' = 'sensitive_read'),
  4, 'every refusal of the counsellor is in the log (one of them from before)');

-- ---- no other reader of a P3 row -----------------------------------------------------------------------------------------------
-- R2-M4's document functions: open_document hands out a file and audits it. The others are the owner's own rows (no key in
-- my_documents), the upload steps, and the service jobs, whose every write is in the log.
select is(
  (select string_agg(n.nspname || '.' || p.proname, ',' order by n.nspname || '.' || p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname in ('api', 'app') and p.prosrc ~* 'app\.(applicant_sensitive|guardians|documents|merit_list_entries|waitlist_entries|seat_allocations)\M'),
  'api.document_upload_opened,api.finish_document,api.get_applicant_sensitive,api.my_upload,api.open_document,api.start_document,app.accept_offer,app.applicant_needs_support,app.application_last_processing,app.application_values,app.applications_impl,app.capture_payment,app.check_office_payment_impl,app.clear_guardian_contact,app.confirm_seat,app.decide_document_impl,app.decline_offer,app.document_day_full,app.document_refusal,app.draft_left_at,app.expire_holds_impl,app.fee_due,app.finish_scrutiny_impl,app.hold_seat,app.mandatory_for,app.merit_applicants,app.merit_home_impl,app.merit_list_impl,app.merit_stale,app.my_documents_impl,app.privacy_export_rows,app.promote_waitlist,app.publish_merit_impl,app.queue_seat_lost,app.raise_deficiency_impl,app.release_row,app.release_seat,app.release_seats,app.remove_document_impl,app.save_merit_draft_impl,app.save_seats_impl,app.scrutiny_page_impl,app.scrutiny_states,app.scrutiny_summary_impl,app.seat_breaks,app.seat_eligible,app.seat_enqueue,app.seat_lock,app.seat_lost_waits,app.seat_matrix_impl,app.seat_payments,app.seat_settled,app.seat_to_give,app.seat_waiting,app.seats_owed,app.seats_taken,app.start_payment_impl,app.svc_digilocker_document_impl,app.svc_document_result_impl,app.svc_documents_to_scan_impl,app.write_application_fields',
  'of the functions that name a P3 table of R2, only get_applicant_sensitive and open_document give staff what is in one, and both are audited; the other document functions are named above. application_last_processing returns a date and clear_guardian_contact empties two columns. draft_left_at returns the date a draft was last changed, documents included. privacy_export_rows puts the names of the sensitive fields that hold something in the access export and never a value; api.privacy_export writes the privileged_read row. application_values and write_application_fields serve the application form: only api functions that have checked app.owns_profile call them, a person reading their own values is audited by get_my_application, and nothing goes to staff. applicant_needs_support is one yes or no and applications_impl only filters on the category: api.accessibility_support and api.list_applications check the grant first and write the privileged_read row. R2-M5: scrutiny_page_impl shows staff a file''s facts, only behind api.scrutiny_application, which checks the officer''s scope and writes the privileged_read row; the other new ones act on a file or count, and answer with a code, type names or numbers to an officer who holds the sensitive grant. R2-M9: the seat functions are reached by no client: they move seat claims and answer with a code or a count; seat_matrix_impl gives the counts of a cell (taken, held, confirmed) only to the merit officer and the director, and save_seats_impl only answers whether a number is too low. R2-M9 money: fee_due, start_payment_impl, capture_payment and check_office_payment_impl only ask whether the offer''s own seat is held or paid; seat_settled answers whether an application has a confirmed seat as good (yes or no) to the queue alone; seat_lost_waits answers whether a person still waits (yes or no, no category), to themselves and before a message leaves; queue_seat_lost looks for the person''s own place before it queues a message with no variable; seat_breaks is read by the nightly check only and names ids, never a category. R2-M8: merit_applicants is what the engine is given and merit_list_impl the list page: api.merit_inputs and api.merit_list check the grant and write the privileged_read row. merit_home_impl counts how many are on a list, seated and waiting, with no name and no category, to the merit officer of the programme and the director. save_merit_draft_impl (the web server only), merit_stale and publish_merit_impl write the entries and waitlists or answer with a code. A new one must be audited or added here with its reason');

select * from finish();
rollback;
