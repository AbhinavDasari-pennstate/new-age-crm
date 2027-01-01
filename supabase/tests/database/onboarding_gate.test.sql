-- R1-M13: onboarding cannot finish without a signed processing agreement (blueprint 2.1, C-1, C-5).
--   A. who may use the checklist: the administrator with a second factor, nobody else, and a refusal is in the audit log.
--   B. each item: what it accepts and refuses.
--   C. the gate: with every confirmation in but no agreement row, finishing is refused by the function and by the table itself.
--   D. the agreement: what it records and refuses; with it the college finishes, and a college cannot finish with an item taken back.
--   E. the audit rows name columns, never the reference a person typed.
begin;
select plan(46);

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

-- Staff: 01 director, 02 administrator, 03 DPO, 05 counsellor, 06 suspended.
insert into auth.users (id, email) values
  ('44444444-4444-4444-8444-000000000001', 'dir@og.invalid'), ('44444444-4444-4444-8444-000000000002', 'adm@og.invalid'),
  ('44444444-4444-4444-8444-000000000003', 'dpo@og.invalid'), ('44444444-4444-4444-8444-000000000005', 'cns@og.invalid'), ('44444444-4444-4444-8444-000000000006', 'sus@og.invalid');
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
insert into app.staff_users (id, tenant_id, name, status) values
  ('44444444-4444-4444-8444-000000000001', '11111111-1111-4111-8111-000000000001', 'Dir', 'active'),
  ('44444444-4444-4444-8444-000000000002', '11111111-1111-4111-8111-000000000001', 'Adm', 'active'),
  ('44444444-4444-4444-8444-000000000003', '11111111-1111-4111-8111-000000000001', 'Dpo', 'active'),
  ('44444444-4444-4444-8444-000000000005', '11111111-1111-4111-8111-000000000001', 'Cns', 'active'),
  ('44444444-4444-4444-8444-000000000006', '11111111-1111-4111-8111-000000000001', 'Sus', 'suspended');
insert into app.memberships (tenant_id, staff_user_id, role_id)
select '11111111-1111-4111-8111-000000000001', v.sid::uuid, (select id from app.roles where code = v.role)
from (values
  ('44444444-4444-4444-8444-000000000001', 'DIR'), ('44444444-4444-4444-8444-000000000002', 'ADM'),
  ('44444444-4444-4444-8444-000000000003', 'DPO'), ('44444444-4444-4444-8444-000000000005', 'CNS')
) as v(sid, role);

-- ---- A. who ----------------------------------------------------------------------------------------------------------------------
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.onboarding_status())->>'granted'$$), 'true', 'the administrator with a second factor reads the checklist');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select jsonb_array_length((api.onboarding_status())->'items')::text$$), '5', 'it has five items');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.onboarding_status())->>'ready'$$), 'false', 'and none is done');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal1', $$select (api.onboarding_status())->>'code'$$), 'mfa_required', 'the administrator needs a second factor');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (api.onboarding_status())->>'code'$$), 'not_permitted', 'the DPO does not run onboarding');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.set_onboarding_item('dlt', 'DLT-REF-1'))->>'code'$$), 'not_permitted', 'a counsellor cannot confirm an item');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.finish_onboarding())->>'code'$$), 'not_permitted', 'the Director cannot finish it');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (api.record_processing_agreement('v1', current_date, 'A', 'B', 2, 'filed/x'))->>'code'$$), 'not_permitted', 'the DPO cannot record the agreement');
select is(pg_temp.val(null, null, $$select (api.onboarding_status())->>'code'$$), 'error:42501', 'a call with no sign-in is refused before it starts');
select is((select count(*) from app.audit_log where action = 'access_denied' and table_name = 'settings'), 5::bigint, 'the five refusals are in the audit log');

-- ---- B. the items ----------------------------------------------------------------------------------------------------------------
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.set_onboarding_item('nonsense', 'x'))->>'code'$$), 'bad_item', 'an unknown item is refused');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', format($$select (api.set_onboarding_item('dlt', %L))->>'code'$$, repeat('x', 201))), 'bad_value', 'a DLT reference over 200 characters is refused');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.set_onboarding_item('waba_inr', 'maybe'))->>'code'$$), 'bad_value', 'billing in INR is yes or blank');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.set_onboarding_item('cert_in_contact', '99999999-9999-4999-8999-999999999999'))->>'code'$$), 'bad_staff', 'the CERT-In contact must be one of the college''s staff');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.set_onboarding_item('cert_in_contact', '44444444-4444-4444-8444-000000000006'))->>'code'$$), 'bad_staff', 'and an active one: a suspended person cannot be the contact');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.set_onboarding_item('cert_in_contact', 'not a person'))->>'code'$$), 'bad_staff', 'and an id');
delete from app.sub_processors where tenant_id = app.tenant_id();
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.set_onboarding_item('sub_processors', 'yes'))->>'code'$$), 'register_empty', 'the sub-processor register cannot be confirmed while it is empty');
select is(app.seed_sub_processors('11111111-1111-4111-8111-000000000001'), 9, 'the register is seeded');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.set_onboarding_item('sub_processors', 'yes'))->>'saved'$$), 'true', 'and then it can');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.set_onboarding_item('dlt', 'DLT-REF-1'))->>'saved'$$), 'true', 'the DLT reference is saved');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.set_onboarding_item('waba_inr', 'yes'))->>'saved'$$), 'true', 'billing in INR is confirmed');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.set_onboarding_item('cert_in_contact', '44444444-4444-4444-8444-000000000003'))->>'saved'$$), 'true', 'the DPO is named as the CERT-In contact');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (select i->>'name' from jsonb_array_elements((api.onboarding_status())->'items') i where i->>'id' = 'cert_in_contact')$$), 'Dpo', 'the checklist shows the contact by name: no contact detail is stored');

-- ---- C. the gate -----------------------------------------------------------------------------------------------------------------
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.onboarding_status())->>'ready'$$), 'false', 'four items done is not ready: the agreement is missing');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.finish_onboarding())->>'code'$$), 'incomplete', 'finishing is refused');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.finish_onboarding())->'missing'->>0$$), 'agreement', 'and the agreement is the item it names');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select jsonb_array_length((api.finish_onboarding())->'missing')::text$$), '1', 'the only one');
select throws_ok($$ update app.settings set onboarding_finished_at = now() $$, '23514', 'onboarding cannot finish before a signed processing agreement is recorded', 'the table itself refuses to finish without an agreement row, whoever writes it');
select is((select onboarding_finished_at from app.settings), null::timestamptz, 'nothing was finished');

-- ---- D. the agreement ------------------------------------------------------------------------------------------------------------
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.record_processing_agreement('', current_date, 'A', 'B', 2, 'filed/x'))->>'code'$$), 'bad_version', 'a version is required');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.record_processing_agreement('v1', (now() at time zone 'Asia/Kolkata')::date + 1, 'A', 'B', 2, 'filed/x'))->>'code'$$), 'bad_date', 'it cannot be signed tomorrow');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.record_processing_agreement('v1', current_date, '', 'B', 2, 'filed/x'))->>'code'$$), 'bad_signatory', 'both signatories are named');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.record_processing_agreement('v1', current_date, 'A', 'B', 3, 'filed/x'))->>'code'$$), 'bad_hours', 'a breach notice slower than 2 hours is not the contract');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.record_processing_agreement('v1', current_date, 'A', 'B', 0, 'filed/x'))->>'code'$$), 'bad_hours', 'and 0 is not an hour');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.record_processing_agreement('v1', current_date, 'A', 'B', 2, '  '))->>'code'$$), 'bad_file', 'where the signed copy is filed is required');
select is((select count(*) from app.processing_agreements), 0::bigint, 'none of the refused ones was stored');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.record_processing_agreement('v1', current_date, 'A. Signatory', 'B. Signatory', 2, 'filed/agreement-v1.pdf'))->>'recorded'$$), 'true', 'the administrator records the signed agreement');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.record_processing_agreement('v1', current_date, 'A', 'B', 2, 'filed/other'))->>'code'$$), 'version_exists', 'a version is recorded once');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.onboarding_status())->>'ready'$$), 'true', 'now the checklist is ready');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.finish_onboarding())->>'finished'$$), 'true', 'and the college finishes');
select isnt((select onboarding_finished_at from app.settings), null::timestamptz, 'the date is recorded');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.finish_onboarding())->>'already'$$), 'true', 'finishing again says it is done');

-- A college that took an item back cannot be finished by writing the date: the table refuses it too.
update app.settings set onboarding_finished_at = null, onboarding_finished_by = null;
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.set_onboarding_item('dlt', ''))->>'saved'$$), 'true', 'the DLT confirmation is taken back');
select throws_ok($$ update app.settings set onboarding_finished_at = now() $$, '23514', 'onboarding cannot finish before every checklist item is confirmed', 'the table refuses to finish with an item missing');

-- ---- E. the audit rows -----------------------------------------------------------------------------------------------------------
select is((select count(*) from app.audit_log where table_name = 'settings' and detail::text like '%DLT-REF-1%'), 0::bigint, 'no audit row holds the reference that was typed');
select ok((select count(*) from app.audit_log where table_name = 'settings' and action = 'update' and 'onboarding_dlt_ref' = any (fields)) >= 1, 'but the columns that changed are named');

select * from finish();
rollback;
