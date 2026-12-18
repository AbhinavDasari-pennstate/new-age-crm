-- Reveal (blueprint 4.4 "R", 4.5 item 6): app.reveal(field, subject_id, reason) checks pii.reveal_with_reason, needs a
-- reason, allows 30 reveals per user per day, writes an audit row, and returns ciphertext only. A refusal is
-- returned, not raised, so its audit row survives; callers reach it through api.reveal.
begin;
select plan(61);

-- Call api.reveal as an authenticated user. Nothing is undone: the audit rows it writes are the point.
-- Returns 'granted:code:ciphertext-as-hex'.
create function pg_temp.reveal(p_sub uuid, p_aal text, p_field text, p_subject uuid, p_reason text) returns text
language plpgsql as $fn$
declare r record;
begin
  perform set_config('request.jwt.claims', jsonb_strip_nulls(jsonb_build_object('role', 'authenticated', 'sub', p_sub, 'aal', p_aal))::text, true);
  set local role authenticated;
  select * into r from api.reveal(p_field, p_subject, p_reason);
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return r.granted::text || ':' || r.code || ':' || coalesce(encode(r.ciphertext, 'hex'), '');
end
$fn$;

-- Run one statement as `p_role` with a JWT; a select returns its row count, a refused statement its SQLSTATE. Undone.
create function pg_temp.run(p_role text, p_sub uuid, p_aal text, p_stmt text) returns text
language plpgsql as $fn$
declare v_n bigint; v_state text; v_msg text;
begin
  perform set_config('request.jwt.claims', jsonb_strip_nulls(jsonb_build_object('role', 'authenticated', 'sub', p_sub, 'aal', p_aal))::text, true);
  begin
    execute format('set local role %I', p_role);
    if p_stmt ilike 'select%' then
      execute 'select count(*) from (' || p_stmt || ') s' into v_n;
    else
      execute p_stmt;
      get diagnostics v_n = row_count;
    end if;
    raise exception '__undo__';
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
    if v_msg is distinct from '__undo__' then
      perform set_config('request.jwt.claims', '', true);
      return 'error:' || v_state;
    end if;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v_n::text;
end
$fn$;

-- One college: a director, an administrator, a DPO, a team leader (team A), a counsellor (team A, owns lead 1), a tele-caller,
-- a leader and an applicant. Lead 1 is in team A, lead 2 in team B, lead 3 has no contact details.
insert into auth.users (id, email) values
  ('44444444-4444-4444-8444-000000000001', 'dir@reveal.invalid'),
  ('44444444-4444-4444-8444-000000000002', 'adm@reveal.invalid'),
  ('44444444-4444-4444-8444-000000000003', 'dpo@reveal.invalid'),
  ('44444444-4444-4444-8444-000000000004', 'tl@reveal.invalid'),
  ('44444444-4444-4444-8444-000000000005', 'cns@reveal.invalid'),
  ('44444444-4444-4444-8444-000000000006', 'tc@reveal.invalid'),
  ('44444444-4444-4444-8444-000000000007', 'ldr@reveal.invalid'),
  ('55555555-5555-4555-8555-000000000001', 'apl@reveal.invalid');
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
insert into app.teams (id, tenant_id, name) values
  ('22222222-2222-4222-8222-000000000001', '11111111-1111-4111-8111-000000000001', 'Team A'),
  ('22222222-2222-4222-8222-000000000002', '11111111-1111-4111-8111-000000000001', 'Team B');
insert into app.staff_users (id, tenant_id, name) values
  ('44444444-4444-4444-8444-000000000001', '11111111-1111-4111-8111-000000000001', 'Dir'),
  ('44444444-4444-4444-8444-000000000002', '11111111-1111-4111-8111-000000000001', 'Adm'),
  ('44444444-4444-4444-8444-000000000003', '11111111-1111-4111-8111-000000000001', 'Dpo'),
  ('44444444-4444-4444-8444-000000000004', '11111111-1111-4111-8111-000000000001', 'Tl'),
  ('44444444-4444-4444-8444-000000000005', '11111111-1111-4111-8111-000000000001', 'Cns'),
  ('44444444-4444-4444-8444-000000000006', '11111111-1111-4111-8111-000000000001', 'Tc'),
  ('44444444-4444-4444-8444-000000000007', '11111111-1111-4111-8111-000000000001', 'Ldr');
insert into app.memberships (tenant_id, staff_user_id, role_id, team_id)
select '11111111-1111-4111-8111-000000000001', v.sid::uuid, (select id from app.roles where code = v.role), v.team::uuid
from (values
  ('44444444-4444-4444-8444-000000000001', 'DIR', null),
  ('44444444-4444-4444-8444-000000000002', 'ADM', null),
  ('44444444-4444-4444-8444-000000000003', 'DPO', null),
  ('44444444-4444-4444-8444-000000000004', 'TL', '22222222-2222-4222-8222-000000000001'),
  ('44444444-4444-4444-8444-000000000005', 'CNS', '22222222-2222-4222-8222-000000000001'),
  ('44444444-4444-4444-8444-000000000006', 'TC', '22222222-2222-4222-8222-000000000001'),
  ('44444444-4444-4444-8444-000000000007', 'LDR', null)
) as v(sid, role, team);
insert into app.account_holders (id, tenant_id, kind) values ('55555555-5555-4555-8555-000000000001', '11111111-1111-4111-8111-000000000001', 'self');
insert into app.leads (id, tenant_id, enquiry_ref, owner_id, team_id, phone_masked) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'NA-27-REV001', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', '98xxxxxx01'),
  ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000001', 'NA-27-REV002', null, '22222222-2222-4222-8222-000000000002', '98xxxxxx02'),
  ('77777777-7777-4777-8777-000000000003', '11111111-1111-4111-8111-000000000001', 'NA-27-REV003', null, '22222222-2222-4222-8222-000000000001', '98xxxxxx03');
insert into app.lead_contact (lead_id, tenant_id, phone_enc, email_enc, alt_phone_enc) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', decode('a1b2c3d4e5f60718', 'hex'), decode('1122334455667788', 'hex'), decode('99aabbccddeeff00', 'hex')),
  ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000001', decode('deadbeef0badc0de', 'hex'), null, null);
insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view)
  values ('11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000001', '77777777-7777-4777-8777-000000000001', 'self', true, true);

-- ---- what comes back -----------------------------------------------------------------------------------------------
select is(pg_get_function_result('api.reveal(text,uuid,text)'::regprocedure), 'TABLE(granted boolean, code text, ciphertext bytea)', 'api.reveal returns a verdict and ciphertext, nothing else');
select is(pg_temp.reveal('44444444-4444-4444-8444-000000000001', 'aal2', 'phone', '77777777-7777-4777-8777-000000000001', 'parent called back, confirming number'), 'true:ok:a1b2c3d4e5f60718', 'the director reveals a phone and gets the stored ciphertext');
select is(pg_temp.reveal('44444444-4444-4444-8444-000000000001', 'aal2', 'email', '77777777-7777-4777-8777-000000000001', 'sending the prospectus by hand'), 'true:ok:1122334455667788', 'the email field returns the email ciphertext');
select is(pg_temp.reveal('44444444-4444-4444-8444-000000000001', 'aal2', 'alt_phone', '77777777-7777-4777-8777-000000000001', 'father asked us to use this number'), 'true:ok:99aabbccddeeff00', 'the alternate phone field returns its ciphertext');
select is(pg_temp.reveal('44444444-4444-4444-8444-000000000003', 'aal2', 'phone', '77777777-7777-4777-8777-000000000001', 'DPO checking an access request'), 'true:ok:a1b2c3d4e5f60718', 'the DPO can reveal');
select is(pg_temp.reveal('44444444-4444-4444-8444-000000000004', 'aal2', 'phone', '77777777-7777-4777-8777-000000000001', 'team leader follow up on a lead'), 'true:ok:a1b2c3d4e5f60718', 'a team leader can reveal a lead of their own team');
-- ADM holds the reveal but no right to read lead_contact: the reveal is the only way it sees a contact value.
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000002', 'aal2', 'select lead_id from app.lead_contact'), '0', 'the administrator cannot read lead_contact rows');
select is(pg_temp.reveal('44444444-4444-4444-8444-000000000002', 'aal2', 'phone', '77777777-7777-4777-8777-000000000002', 'fixing a duplicate for the import'), 'true:ok:deadbeef0badc0de', 'the administrator can reveal with a reason, in any team');

-- ---- one audit row per reveal --------------------------------------------------------------------------------------
select is((select count(*) from app.audit_log where action = 'reveal'), 6::bigint, 'six reveals so far, six audit rows');
select is(
  (select actor_id::text || '|' || table_name || '|' || row_id || '|' || array_to_string(fields, ',') || '|' || reason || '|' || (detail ->> 'field')
   from app.audit_log where action = 'reveal' and reason = 'parent called back, confirming number'),
  '44444444-4444-4444-8444-000000000001|lead_contact|77777777-7777-4777-8777-000000000001|phone_enc|parent called back, confirming number|phone',
  'the reveal row names who, which record, which column and the reason, and holds no value'
);
select is((select count(*) from app.audit_log a where a::text ilike '%a1b2c3d4e5f60718%' or a::text ilike '%deadbeef0badc0de%'), 0::bigint, 'no audit row carries the ciphertext either');

-- ---- refusals: each returns a code and writes one access_denied row --------------------------------------------------
create temp table denied_before as select count(*) as n from app.audit_log where action = 'access_denied';
select is(pg_temp.reveal('44444444-4444-4444-8444-000000000005', 'aal2', 'phone', '77777777-7777-4777-8777-000000000001', 'counsellor wants to see the number'), 'false:not_permitted:', 'a counsellor does not hold pii.reveal_with_reason: refused');
select is(pg_temp.reveal('44444444-4444-4444-8444-000000000006', 'aal2', 'phone', '77777777-7777-4777-8777-000000000001', 'tele-caller wants to see the number'), 'false:not_permitted:', 'a tele-caller: refused');
select is(pg_temp.reveal('44444444-4444-4444-8444-000000000007', 'aal2', 'phone', '77777777-7777-4777-8777-000000000001', 'leader wants to see the number'), 'false:not_permitted:', 'a leadership viewer: refused');
select is(pg_temp.reveal('55555555-5555-4555-8555-000000000001', null, 'phone', '77777777-7777-4777-8777-000000000001', 'applicant asks for their own number'), 'false:not_permitted:', 'an applicant, even for their own lead: refused');
select is((select count(*) from app.audit_log where action = 'access_denied') - (select n from denied_before), 4::bigint, 'four refusals, four access_denied rows');
select is(
  (select detail::text from app.audit_log where action = 'access_denied' order by id desc limit 1),
  '{"code": "not_permitted", "kind": "reveal"}',
  'the refusal row names the kind and the code and nothing the caller typed'
);
select is((select count(*) from app.audit_log where action = 'reveal'), 6::bigint, 'a refusal is not recorded as a reveal');

select is(pg_temp.reveal('44444444-4444-4444-8444-000000000001', 'aal2', 'phone', '77777777-7777-4777-8777-000000000001', null), 'false:reason_required:', 'a null reason: refused');
select is(pg_temp.reveal('44444444-4444-4444-8444-000000000001', 'aal2', 'phone', '77777777-7777-4777-8777-000000000001', ''), 'false:reason_required:', 'an empty reason: refused');
select is(pg_temp.reveal('44444444-4444-4444-8444-000000000001', 'aal2', 'phone', '77777777-7777-4777-8777-000000000001', '       '), 'false:reason_required:', 'a blank reason: refused');
select is(pg_temp.reveal('44444444-4444-4444-8444-000000000001', 'aal2', 'phone', '77777777-7777-4777-8777-000000000001', 'ok'), 'false:reason_required:', 'a two letter reason: refused');
select is(pg_temp.reveal('44444444-4444-4444-8444-000000000001', 'aal2', 'phone', '77777777-7777-4777-8777-000000000001', repeat('x', 501)), 'false:reason_required:', 'a reason over 500 characters: refused');
select is(pg_temp.reveal('44444444-4444-4444-8444-000000000001', 'aal2', 'phone', '77777777-7777-4777-8777-000000000001', repeat('x', 8)), 'true:ok:a1b2c3d4e5f60718', 'eight characters is enough');
select is(pg_temp.reveal('44444444-4444-4444-8444-000000000001', 'aal1', 'phone', '77777777-7777-4777-8777-000000000001', 'director without a second factor'), 'false:mfa_required:', 'staff at aal1 cannot reveal');
select is(pg_temp.reveal('44444444-4444-4444-8444-000000000001', null, 'phone', '77777777-7777-4777-8777-000000000001', 'director with no aal claim at all'), 'false:mfa_required:', 'staff with no aal claim cannot reveal');
select is(pg_temp.reveal('44444444-4444-4444-8444-000000000004', 'aal2', 'phone', '77777777-7777-4777-8777-000000000002', 'team leader looking at the other team'), 'false:no_access:', 'a team leader cannot reveal a lead of another team');
select is(pg_temp.reveal('44444444-4444-4444-8444-000000000001', 'aal2', 'phone', '77777777-7777-4777-8777-0000000000ff', 'a lead that does not exist'), 'false:no_access:', 'a lead that does not exist: the same answer as one out of scope');
select is(pg_temp.reveal('44444444-4444-4444-8444-000000000001', 'aal2', 'dob', '77777777-7777-4777-8777-000000000001', 'asking for a field that cannot be revealed'), 'false:unknown_field:', 'a field that cannot be revealed: refused');
select is(pg_temp.reveal('44444444-4444-4444-8444-000000000001', 'aal2', 'passport 9876543210', '77777777-7777-4777-8777-000000000001', 'someone typed a value into the field name'), 'false:unknown_field:', 'a value typed into the field name: refused');
select is((select count(*) from app.audit_log a where a::text like '%9876543210%'), 0::bigint, 'and the refusal row does not keep what was typed');
select is(pg_temp.reveal('44444444-4444-4444-8444-000000000001', 'aal2', 'phone', '77777777-7777-4777-8777-000000000003', 'a lead with no contact details'), 'false:no_value:', 'a lead with no contact row: nothing to reveal');
select is(pg_temp.reveal('44444444-4444-4444-8444-000000000001', 'aal2', 'email', '77777777-7777-4777-8777-000000000002', 'a lead with a phone but no email'), 'false:no_value:', 'a lead with no email: nothing to reveal');
select is((select count(*) from app.audit_log where action = 'reveal'), 7::bigint, 'only the eight character reveal was added to the six');
select is(
  (select count(*) from app.audit_log where action = 'access_denied' and detail ->> 'kind' = 'reveal') - (select n from denied_before),
  15::bigint, 'every refusal wrote one access_denied row: 4 not permitted, 5 reason, 2 second factor, 2 scope, 2 unknown field; nothing to reveal is not a refusal'
);

-- ---- 30 a day ------------------------------------------------------------------------------------------------------
-- The director has revealed 4 times so far; 26 more reach 30.
create function pg_temp.reveal_many(p_n integer) returns integer language plpgsql as $fn$
declare i integer; ok integer := 0;
begin
  for i in 1..p_n loop
    if pg_temp.reveal('44444444-4444-4444-8444-000000000001', 'aal2', 'phone', '77777777-7777-4777-8777-000000000001', 'bulk follow up number ' || i) like 'true:%' then ok := ok + 1; end if;
  end loop;
  return ok;
end
$fn$;
select is((select count(*) from app.audit_log where action = 'reveal' and actor_id = '44444444-4444-4444-8444-000000000001'), 4::bigint, 'the director has made four reveals so far (the administrator, DPO and team leader made the rest)');
select is(pg_temp.reveal_many(26), 26, 'twenty six more reveals are granted');
select is((select count(*) from app.audit_log where action = 'reveal' and actor_id = '44444444-4444-4444-8444-000000000001'), 30::bigint, 'the director is now at 30 reveals today');
select is((select count(*) from app.audit_log where action = 'alert'), 0::bigint, 'no alert yet');
select is(pg_temp.reveal('44444444-4444-4444-8444-000000000001', 'aal2', 'phone', '77777777-7777-4777-8777-000000000001', 'the thirty first reveal today'), 'false:rate_limited:', 'the 31st reveal in a day is refused');
select is((select count(*) from app.audit_log where action = 'reveal' and actor_id = '44444444-4444-4444-8444-000000000001'), 30::bigint, 'and is not counted as a reveal');
select is((select detail::text from app.audit_log where action = 'access_denied' order by id desc limit 1), '{"code": "rate_limited", "kind": "reveal", "limit": 30}', 'it wrote an access_denied row naming the limit');
select is((select count(*) from app.audit_log where action = 'alert'), 1::bigint, 'and one alert row');
select is(
  (select actor_id::text || ' ' || (detail ->> 'kind') || ' ' || (detail ->> 'limit') from app.audit_log where action = 'alert'),
  '44444444-4444-4444-8444-000000000001 reveal_limit 30', 'the alert names the user and the limit'
);
select is(pg_temp.reveal('44444444-4444-4444-8444-000000000001', 'aal2', 'phone', '77777777-7777-4777-8777-000000000001', 'the thirty second reveal today'), 'false:rate_limited:', 'the 32nd is refused too');
select is((select count(*) from app.audit_log where action = 'alert'), 1::bigint, 'but raises no second alert in the same day');
select is(pg_temp.reveal('44444444-4444-4444-8444-000000000002', 'aal2', 'phone', '77777777-7777-4777-8777-000000000001', 'the administrator is counted separately'), 'true:ok:a1b2c3d4e5f60718', 'the count is per user: another user is unaffected');
-- Reveals older than 24 hours stop counting. History is immutable, so age the rows the way an attacker with DDL rights would.
alter table app.audit_log disable trigger audit_log_no_change;
update app.audit_log set at = at - interval '25 hours' where action = 'reveal' and actor_id = '44444444-4444-4444-8444-000000000001';
alter table app.audit_log enable trigger audit_log_no_change;
select is(pg_temp.reveal('44444444-4444-4444-8444-000000000001', 'aal2', 'phone', '77777777-7777-4777-8777-000000000001', 'a new day, the count starts again'), 'true:ok:a1b2c3d4e5f60718', 'reveals older than a day no longer count');
select is(pg_temp.reveal_many(29), 29, 'twenty nine more are granted (30 in the new window)');
select is(pg_temp.reveal('44444444-4444-4444-8444-000000000001', 'aal2', 'phone', '77777777-7777-4777-8777-000000000001', 'over the limit again'), 'false:rate_limited:', 'and the next is refused again');
select is((select count(*) from app.audit_log where action = 'alert'), 1::bigint, 'the first alert is still inside its 24 hours, so there is no second one');
alter table app.audit_log disable trigger audit_log_no_change;
update app.audit_log set at = at - interval '25 hours' where action = 'alert';
alter table app.audit_log enable trigger audit_log_no_change;
select is(pg_temp.reveal('44444444-4444-4444-8444-000000000001', 'aal2', 'phone', '77777777-7777-4777-8777-000000000001', 'refused again the next day'), 'false:rate_limited:', 'still refused at the limit');
select is((select count(*) from app.audit_log where action = 'alert'), 2::bigint, 'an alert older than a day does not suppress a new one');

-- ---- the surface ---------------------------------------------------------------------------------------------------
select is(pg_temp.run('anon', null, null, $$select * from api.reveal('phone', '77777777-7777-4777-8777-000000000001', 'anonymous caller reason')$$), 'error:42501', 'the anon role cannot call api.reveal');
select is(pg_temp.run('authenticated', '44444444-4444-4444-8444-000000000001', 'aal2', $$select * from app.reveal('phone', '77777777-7777-4777-8777-000000000001', 'direct call into the app schema')$$), 'error:42501', 'the authenticated role cannot call app.reveal directly');
select is((select has_function_privilege('authenticated', 'api.reveal(text,uuid,text)', 'execute')), true, 'the authenticated role can call api.reveal');
select is((select has_function_privilege('anon', 'api.reveal(text,uuid,text)', 'execute')), false, 'the anon role holds no execute on api.reveal');
select is((select pg_get_userbyid(proowner)::text from pg_proc where oid = 'api.reveal(text,uuid,text)'::regprocedure), 'app_owner', 'api.reveal is owned by app_owner like the rest of the api schema');
select is((select prosecdef from pg_proc where oid = 'app.reveal(text,uuid,text)'::regprocedure), true, 'app.reveal is security definer');
select ok((select proconfig = array['search_path=""'] from pg_proc where oid = 'app.reveal(text,uuid,text)'::regprocedure), 'app.reveal pins its search_path');
select is_empty(
  $$ select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname in ('app', 'api') and p.prosrc ~* '(decrypt|pgp_sym|pgp_pub|kms)' $$,
  'no SQL function decrypts anything: the server decrypts with KMS'
);

select * from finish();
rollback;
