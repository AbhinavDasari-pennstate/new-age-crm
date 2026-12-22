-- R2-M1 acceptance: every read of a single P3 record is in the audit log (blueprint 2.2, 4.5 item 10, C-3). The one reader of a
-- P3 row so far is api.get_applicant_sensitive; no function reads the other P3 tables yet, and the last check keeps it so.
begin;
select plan(19);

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
insert into app.applications (tenant_id, lead_id, intake_id, programme_ids, status)
select '11111111-1111-4111-8111-000000000001', u::uuid, 'eeeeeeee-eeee-4eee-8eee-000000000001', array['33333333-3333-4333-8333-000000000001']::uuid[], s
from (values ('77777777-7777-4777-8777-000000000001', 'under_scrutiny'), ('77777777-7777-4777-8777-000000000002', 'under_scrutiny'), ('77777777-7777-4777-8777-000000000003', 'submitted')) v(u, s);
insert into app.applicant_sensitive (lead_id, tenant_id, category, religion, family_income_enc, passport_no_enc, apaar_id_enc)
select u::uuid, '11111111-1111-4111-8111-000000000001', 'sc', 'zzreligionzz', decode('0102', 'hex'), decode('0304', 'hex'), decode('0506', 'hex')
from unnest(array['77777777-7777-4777-8777-000000000001', '77777777-7777-4777-8777-000000000002', '77777777-7777-4777-8777-000000000003']) as u;
update app.leads set erasure_state = 'restricted', restricted_at = now() where id = '77777777-7777-4777-8777-000000000002';

create temp table answer (who text primary key, j jsonb);
insert into answer values ('scr', pg_temp.read('44444444-4444-4444-8444-000000000009', '77777777-7777-4777-8777-000000000001'));

-- ---- a granted read ------------------------------------------------------------------------------------------------------------
select is((select j ->> 'code' from answer where who = 'scr'), 'ok', 'the scrutiny officer reads the record of an applicant in their queue');
select is((select j -> 'data' ->> 'category' from answer where who = 'scr'), 'sc', 'with the category');
select is((select string_agg(k, ',' order by k) from answer, jsonb_object_keys(j -> 'data') k where who = 'scr'), 'category,minority_status,religion', 'and no encrypted column (income, disability, government ids): those have no reader yet');
select is(
  (select string_agg(concat_ws(' ', action, table_name, row_id, detail ->> 'kind'), '; ') from app.audit_log where actor_id = '44444444-4444-4444-8444-000000000009'),
  'privileged_read applicant_sensitive 77777777-7777-4777-8777-000000000001 single_record',
  'one read, one privileged_read row naming the record');
select is(
  (select array_to_string(fields, ',') from app.audit_log where actor_id = '44444444-4444-4444-8444-000000000009' and action = 'privileged_read'),
  'category,minority_status,religion',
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

-- ---- no other reader of a P3 row -----------------------------------------------------------------------------------------------
select is(
  (select string_agg(n.nspname || '.' || p.proname, ',' order by 1) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname in ('api', 'app') and p.prosrc ~* 'app\.(applicant_sensitive|guardians|documents|merit_list_entries|waitlist_entries|seat_allocations)\M'),
  'api.get_applicant_sensitive',
  'get_applicant_sensitive is the only function that reads a P3 table of R2: a new one must be audited and added here');

select * from finish();
rollback;
