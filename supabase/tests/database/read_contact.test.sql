-- R1-M8, the everyday full-contact read (R1-M4 follow-up 10): a counsellor on their own lead, a team leader on the team's, a
-- tele-caller on a queue lead (phone only) hold pii.contact.full and read the contact without a reason. api.read_contact returns
-- ciphertext only, for the application to open with the lead's id, and every read writes one privileged_read row. A refusal is
-- returned with a code and written to audit_log. The administrator, the DPO and a leader hold no such right and use api.reveal.
begin;
select plan(38);

-- Call a statement that returns one value as an authenticated user. Nothing is undone: a later check may read what an earlier one wrote.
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
    perform set_config('request.jwt.claims', '', true);
    return 'error:' || v_state;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v;
end
$fn$;

-- The refs one caller gets back from the list, sorted, or 'none'.
create function pg_temp.refs(p_sub uuid, p_aal text, p_filters text default '{}') returns text
language sql as $fn$
  select pg_temp.val(p_sub, p_aal, format($$select coalesce(string_agg(enquiry_ref, ',' order by enquiry_ref), 'none') from api.search_leads(%L::jsonb, 100, 0)$$, p_filters))
$fn$;

-- One college. Staff: 01 director, 02 administrator, 03 DPO, 04 team A leader, 05 and 06 team A counsellors, 07 team A
-- tele-caller (queue: stage new, programme 1), 08 leadership viewer, 09 team B leader, 10 team B counsellor.
insert into auth.users (id, email) values
  ('44444444-4444-4444-8444-000000000001', 'dir@scope.invalid'), ('44444444-4444-4444-8444-000000000002', 'adm@scope.invalid'),
  ('44444444-4444-4444-8444-000000000003', 'dpo@scope.invalid'), ('44444444-4444-4444-8444-000000000004', 'tla@scope.invalid'),
  ('44444444-4444-4444-8444-000000000005', 'cns1@scope.invalid'), ('44444444-4444-4444-8444-000000000006', 'cns2@scope.invalid'),
  ('44444444-4444-4444-8444-000000000007', 'tc@scope.invalid'), ('44444444-4444-4444-8444-000000000008', 'ldr@scope.invalid'),
  ('44444444-4444-4444-8444-000000000009', 'tlb@scope.invalid'), ('44444444-4444-4444-8444-000000000010', 'cnsb@scope.invalid'),
  ('55555555-5555-4555-8555-000000000001', 'apl@scope.invalid');
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
insert into app.programmes (id, tenant_id, name, level) values
  ('33333333-3333-4333-8333-000000000001', '11111111-1111-4111-8111-000000000001', 'BSc Computing', 'UG'),
  ('33333333-3333-4333-8333-000000000002', '11111111-1111-4111-8111-000000000001', 'MSc Data', 'PG');
insert into app.teams (id, tenant_id, name) values
  ('22222222-2222-4222-8222-000000000001', '11111111-1111-4111-8111-000000000001', 'Team A'),
  ('22222222-2222-4222-8222-000000000002', '11111111-1111-4111-8111-000000000001', 'Team B');
insert into app.staff_users (id, tenant_id, name) values
  ('44444444-4444-4444-8444-000000000001', '11111111-1111-4111-8111-000000000001', 'Dir'),
  ('44444444-4444-4444-8444-000000000002', '11111111-1111-4111-8111-000000000001', 'Adm'),
  ('44444444-4444-4444-8444-000000000003', '11111111-1111-4111-8111-000000000001', 'Dpo'),
  ('44444444-4444-4444-8444-000000000004', '11111111-1111-4111-8111-000000000001', 'Tl A'),
  ('44444444-4444-4444-8444-000000000005', '11111111-1111-4111-8111-000000000001', 'Cns One'),
  ('44444444-4444-4444-8444-000000000006', '11111111-1111-4111-8111-000000000001', 'Cns Two'),
  ('44444444-4444-4444-8444-000000000007', '11111111-1111-4111-8111-000000000001', 'Tc'),
  ('44444444-4444-4444-8444-000000000008', '11111111-1111-4111-8111-000000000001', 'Ldr'),
  ('44444444-4444-4444-8444-000000000009', '11111111-1111-4111-8111-000000000001', 'Tl B'),
  ('44444444-4444-4444-8444-000000000010', '11111111-1111-4111-8111-000000000001', 'Cns B');
insert into app.memberships (tenant_id, staff_user_id, role_id, team_id, programme_ids, queue_stages)
select '11111111-1111-4111-8111-000000000001', v.sid::uuid, (select id from app.roles where code = v.role), v.team::uuid, v.progs, v.stages
from (values
  ('44444444-4444-4444-8444-000000000001', 'DIR', null, '{}'::uuid[], '{}'::text[]),
  ('44444444-4444-4444-8444-000000000002', 'ADM', null, '{}', '{}'),
  ('44444444-4444-4444-8444-000000000003', 'DPO', null, '{}', '{}'),
  ('44444444-4444-4444-8444-000000000004', 'TL', '22222222-2222-4222-8222-000000000001', '{}', '{}'),
  ('44444444-4444-4444-8444-000000000005', 'CNS', '22222222-2222-4222-8222-000000000001', '{}', '{}'),
  ('44444444-4444-4444-8444-000000000006', 'CNS', '22222222-2222-4222-8222-000000000001', '{}', '{}'),
  ('44444444-4444-4444-8444-000000000007', 'TC', '22222222-2222-4222-8222-000000000001', array['33333333-3333-4333-8333-000000000001']::uuid[], array['new']),
  ('44444444-4444-4444-8444-000000000008', 'LDR', null, '{}', '{}'),
  ('44444444-4444-4444-8444-000000000009', 'TL', '22222222-2222-4222-8222-000000000002', '{}', '{}'),
  ('44444444-4444-4444-8444-000000000010', 'CNS', '22222222-2222-4222-8222-000000000002', '{}', '{}')
) as v(sid, role, team, progs, stages);
insert into app.account_holders (id, tenant_id, kind) values ('55555555-5555-4555-8555-000000000001', '11111111-1111-4111-8111-000000000001', 'self');

select is(pg_get_function_result('api.read_contact(text, uuid)'::regprocedure), 'TABLE(granted boolean, code text, ciphertext bytea)', 'api.read_contact returns a verdict and ciphertext, nothing else');

-- Leads: 1 and 2 are team A counsellors', 3 is team B's, 4 is unassigned in the tele-caller's queue, 5 is a stage outside it, 6 has no contact on file.
insert into app.leads (id, tenant_id, enquiry_ref, first_name, phone_masked, owner_id, team_id, stage, interested_programme_ids, dob_declared) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'NA-27-RC0001', 'Asha', '98xxxxxx01', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', array['33333333-3333-4333-8333-000000000001']::uuid[], '2001-01-01'),
  ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000001', 'NA-27-RC0002', 'Bhavna', '98xxxxxx02', '44444444-4444-4444-8444-000000000006', '22222222-2222-4222-8222-000000000001', 'new', array['33333333-3333-4333-8333-000000000001']::uuid[], '2002-02-02'),
  ('77777777-7777-4777-8777-000000000003', '11111111-1111-4111-8111-000000000001', 'NA-27-RC0003', 'Chirag', '99xxxxxx03', '44444444-4444-4444-8444-000000000010', '22222222-2222-4222-8222-000000000002', 'new', array['33333333-3333-4333-8333-000000000002']::uuid[], '2003-03-03'),
  ('77777777-7777-4777-8777-000000000004', '11111111-1111-4111-8111-000000000001', 'NA-27-RC0004', 'Deepa', '97xxxxxx04', null, '22222222-2222-4222-8222-000000000001', 'new', array['33333333-3333-4333-8333-000000000001']::uuid[], '2004-04-04'),
  ('77777777-7777-4777-8777-000000000005', '11111111-1111-4111-8111-000000000001', 'NA-27-RC0005', 'Esha', '96xxxxxx05', null, '22222222-2222-4222-8222-000000000001', 'contacted', array['33333333-3333-4333-8333-000000000001']::uuid[], '2000-05-05'),
  ('77777777-7777-4777-8777-000000000006', '11111111-1111-4111-8111-000000000001', 'NA-27-RC0006', 'Farhan', '95xxxxxx06', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', array['33333333-3333-4333-8333-000000000001']::uuid[], '1999-06-06');
insert into app.lead_contact (lead_id, tenant_id, phone_enc, email_enc, alt_phone_enc) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', decode('a1a1a1a1a1a1a1a1', 'hex'), decode('e1e1e1e1e1e1e1e1', 'hex'), decode('b1b1b1b1b1b1b1b1', 'hex')),
  ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000001', decode('a2a2a2a2a2a2a2a2', 'hex'), null, null),
  ('77777777-7777-4777-8777-000000000003', '11111111-1111-4111-8111-000000000001', decode('a3a3a3a3a3a3a3a3', 'hex'), null, null),
  ('77777777-7777-4777-8777-000000000004', '11111111-1111-4111-8111-000000000001', decode('a4a4a4a4a4a4a4a4', 'hex'), decode('e4e4e4e4e4e4e4e4', 'hex'), null),
  ('77777777-7777-4777-8777-000000000005', '11111111-1111-4111-8111-000000000001', decode('a5a5a5a5a5a5a5a5', 'hex'), null, null);
insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view)
  values ('11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000001', '77777777-7777-4777-8777-000000000001', 'self', true, true);

create function pg_temp.contact(p_sub uuid, p_aal text, p_field text, p_lead text) returns text
language sql as $fn$
  select pg_temp.val(p_sub, p_aal, format($$select granted::text || ':' || code || ':' || coalesce(encode(ciphertext, 'hex'), '') from api.read_contact(%L, %L::uuid)$$, p_field, p_lead))
$fn$;
create temp table counts as select
  (select count(*) from app.audit_log where action = 'privileged_read') as priv,
  (select count(*) from app.audit_log where action = 'access_denied') as denied;

-- ---- the everyday read: no reason, one audit row, ciphertext only ---------------------------------------------------------
select is(pg_temp.contact('44444444-4444-4444-8444-000000000005', 'aal2', 'phone', '77777777-7777-4777-8777-000000000001'), 'true:ok:a1a1a1a1a1a1a1a1', 'a counsellor reads the phone of their own lead and gets the stored ciphertext');
select is(pg_temp.contact('44444444-4444-4444-8444-000000000005', 'aal2', 'email', '77777777-7777-4777-8777-000000000001'), 'true:ok:e1e1e1e1e1e1e1e1', 'and the email');
select is(pg_temp.contact('44444444-4444-4444-8444-000000000005', 'aal2', 'alt_phone', '77777777-7777-4777-8777-000000000001'), 'true:ok:b1b1b1b1b1b1b1b1', 'and the alternate phone');
select is((select count(*) from app.audit_log where action = 'privileged_read') - (select priv from counts), 3::bigint, 'three reads wrote three privileged_read rows');
select is(
  (select actor_id::text || '|' || table_name || '|' || row_id || '|' || array_to_string(fields, ',') || '|' || (detail ->> 'kind') || '|' || (detail ->> 'field') from app.audit_log where action = 'privileged_read' order by id limit 1),
  '44444444-4444-4444-8444-000000000005|lead_contact|77777777-7777-4777-8777-000000000001|phone_enc|contact_read|phone',
  'the row names who, which lead, which column and which field, and holds no value'
);
select is((select count(*) from app.audit_log a where a::text ~* '(a1a1a1a1|e1e1e1e1|b1b1b1b1)'), 0::bigint, 'no audit row carries the ciphertext');
select is(pg_temp.contact('44444444-4444-4444-8444-000000000004', 'aal2', 'phone', '77777777-7777-4777-8777-000000000001'), 'true:ok:a1a1a1a1a1a1a1a1', 'a team leader reads a phone of their team''s lead');
select is(pg_temp.contact('44444444-4444-4444-8444-000000000004', 'aal2', 'email', '77777777-7777-4777-8777-000000000002'), 'false:no_value:', 'a lead with no email on file says so, and writes no read row');
select is(pg_temp.contact('44444444-4444-4444-8444-000000000001', 'aal2', 'phone', '77777777-7777-4777-8777-000000000003'), 'true:ok:a3a3a3a3a3a3a3a3', 'the director reads any lead''s phone');

-- A tele-caller holds the right as a limited grant: the phone of a lead in the queue, nothing else.
select is(pg_temp.contact('44444444-4444-4444-8444-000000000007', 'aal2', 'phone', '77777777-7777-4777-8777-000000000004'), 'true:ok:a4a4a4a4a4a4a4a4', 'a tele-caller reads the phone of a lead in their queue');
select is(pg_temp.contact('44444444-4444-4444-8444-000000000007', 'aal2', 'email', '77777777-7777-4777-8777-000000000004'), 'false:not_permitted:', 'but not its email');
select is(pg_temp.contact('44444444-4444-4444-8444-000000000007', 'aal2', 'alt_phone', '77777777-7777-4777-8777-000000000001'), 'false:not_permitted:', 'nor an alternate phone');
select is(pg_temp.contact('44444444-4444-4444-8444-000000000007', 'aal2', 'phone', '77777777-7777-4777-8777-000000000005'), 'false:no_access:', 'nor the phone of a lead outside the queue (another stage)');
select is(pg_temp.contact('44444444-4444-4444-8444-000000000007', 'aal2', 'phone', '77777777-7777-4777-8777-000000000003'), 'false:no_access:', 'nor one of another programme');

-- ---- refusals: a code, no value, an access_denied row, no privileged_read row ---------------------------------------------------
create temp table counts2 as select
  (select count(*) from app.audit_log where action = 'privileged_read') as priv,
  (select count(*) from app.audit_log where action = 'access_denied') as denied;
select is(pg_temp.contact('44444444-4444-4444-8444-000000000005', 'aal2', 'phone', '77777777-7777-4777-8777-000000000002'), 'false:no_access:', 'a counsellor cannot read a colleague''s lead');
select is(pg_temp.contact('44444444-4444-4444-8444-000000000005', 'aal2', 'phone', '77777777-7777-4777-8777-000000000003'), 'false:no_access:', 'nor another team''s');
select is(pg_temp.contact('44444444-4444-4444-8444-000000000004', 'aal2', 'phone', '77777777-7777-4777-8777-000000000003'), 'false:no_access:', 'a team leader cannot read another team''s lead');
select is(pg_temp.contact('44444444-4444-4444-8444-000000000002', 'aal2', 'phone', '77777777-7777-4777-8777-000000000001'), 'false:no_access:', 'the administrator, who sees masked data only, cannot');
select is(pg_temp.contact('44444444-4444-4444-8444-000000000003', 'aal2', 'phone', '77777777-7777-4777-8777-000000000001'), 'false:no_access:', 'nor the DPO (who reveals with a reason through api.reveal)');
select is(pg_temp.contact('44444444-4444-4444-8444-000000000008', 'aal2', 'phone', '77777777-7777-4777-8777-000000000001'), 'false:no_access:', 'nor a leadership viewer');
select is(pg_temp.contact('55555555-5555-4555-8555-000000000001', null, 'phone', '77777777-7777-4777-8777-000000000001'), 'false:not_permitted:', 'nor an applicant, through the staff path');
select is(pg_temp.contact('44444444-4444-4444-8444-000000000005', 'aal1', 'phone', '77777777-7777-4777-8777-000000000001'), 'false:mfa_required:', 'nor anyone without a second factor');
select is(pg_temp.contact('44444444-4444-4444-8444-000000000005', 'aal2', 'dob', '77777777-7777-4777-8777-000000000001'), 'false:unknown_field:', 'a field that is not contact data is refused');
select is(pg_temp.contact('44444444-4444-4444-8444-000000000005', 'aal2', 'phone', '77777777-7777-4777-8777-0000000000ff'), 'false:no_access:', 'a lead that does not exist reads as out of scope: the same answer');
select is(pg_temp.contact('44444444-4444-4444-8444-000000000005', 'aal2', 'phone', '77777777-7777-4777-8777-000000000006'), 'false:no_value:', 'a lead of theirs with no contact on file has nothing to give');
select is(pg_temp.val(null, null, $$select count(*) from api.read_contact('phone', '77777777-7777-4777-8777-000000000001')$$), 'error:42501', 'a request with no sign-in cannot call it');
select is((select count(*) from app.audit_log where action = 'access_denied') - (select denied from counts2), 10::bigint, 'ten refusals, ten access_denied rows');
select is((select count(*) from app.audit_log where action = 'privileged_read') - (select priv from counts2), 0::bigint, 'and none of them is recorded as a read');
select is((select count(*) from app.audit_log where action = 'access_denied' and detail ->> 'kind' = 'contact_read' and detail ->> 'code' = 'no_access'), 9::bigint, 'the access_denied rows of this kind carry the code');

-- ---- where the contact paths are ----------------------------------------------------------------------------------------------
select is_empty(
  $$ select p.proname from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname = 'read_contact' and p.prosrc ~* '(lead_contact|privileged_read)' $$,
  'api.read_contact names neither the table nor the audit action: it only calls app.read_contact'
);
select is(
  (select string_agg(p.proname, ',' order by p.proname) from pg_proc p where p.pronamespace = 'app'::regnamespace and p.prosrc ~* 'lead_contact' and p.proname not like 'audit%'),
  'read_contact,restrict_family,reveal,send_destination,store_contact,student_reachable,svc_adult_enquiry_impl,svc_parent_create_child_impl,svc_privacy_contact_impl,turning18_transfer_impl',
  'ten app functions touch lead_contact: the everyday read, the erasure approval that deletes it (R1-M12), the reveal, the number a queued message goes to (R1-M10, claimed by the worker with the service key), the staff writer, the adult enquiry''s writer, the parent''s child writer, the identification read (R1-M12), the handover at 18 (it puts the student''s own contact in place of the parent''s), and the check that a student''s own number exists (a yes or no, never the number)'
);
select is(
  (select string_agg(p.proname, ',' order by p.proname) from pg_proc p where p.pronamespace = 'app'::regnamespace and p.prosrc ~ 'privileged_read' and p.proname not like 'audit%'),
  'breach_pack_impl,export_payments_impl,read_contact,reconcile_impl,send_destination,svc_privacy_contact_impl,svc_recent_alerts_impl',
  'and only the everyday read, the send destination, the identification read, the incident pack (R1-M13, a count and a timeline, no contact) and R2-M6''s payments file and nightly check (no contact) write privileged_read rows among the app functions; the alert feed (R1-M13) only reads the break-glass ones (the others do it from api, where the guards pin them)'
);
select is(
  (select count(*) from pg_proc p where p.pronamespace = 'app'::regnamespace and p.proname in ('read_contact', 'store_contact', 'set_lead_stage', 'assign_unassigned') and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('service_role', p.oid, 'execute'))),
  0::bigint, 'no client role can execute the app functions behind them'
);

-- ---- a lead that was merged into another: its contact follows the survivor -----------------------------------------------------
-- Lead 2 (counsellor 06's) is merged into lead 1 (counsellor 05's). The person is 05's now; 06 no longer has them, so 06 may not read
-- the full contact of the lead they used to own, by its address or any other way. 05 may: the person is theirs.
select is(pg_temp.val('44444444-4444-4444-8444-000000000004', 'aal2', $$select (api.merge_leads('77777777-7777-4777-8777-000000000001', '77777777-7777-4777-8777-000000000002', '{}'::jsonb))->>'merged'$$), 'true', 'the team leader merges lead 2 into lead 1');
select is(pg_temp.contact('44444444-4444-4444-8444-000000000006', 'aal2', 'phone', '77777777-7777-4777-8777-000000000002'), 'false:no_access:', 'the former owner cannot read the contact of the lead they used to own');
select is(pg_temp.contact('44444444-4444-4444-8444-000000000005', 'aal2', 'phone', '77777777-7777-4777-8777-000000000002'), 'true:ok:a2a2a2a2a2a2a2a2', 'the survivor''s owner can');
select is(pg_temp.val('44444444-4444-4444-8444-000000000006', 'aal2', $$select (api.get_lead('77777777-7777-4777-8777-000000000002'))->>'can_see_contact'$$), 'false', 'and the record of the merged lead does not offer the former owner the contact');

select * from finish();
rollback;
