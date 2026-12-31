-- Users and Roles (blueprint 7.33) and the staff sign-in claim (blueprint 1.1, 4.5; R1-M5).
--   A. The page: who sees what at which assurance level, the users-without-MFA count.
--   B. Inviting staff and granting roles; the second approver; no self-service.
--   C. Offboarding and revoking.
--   D. Claiming access after SSO: only a verified college address with an approved invitation gets in.
--   E. The scrutiny and merit roles (R2-M5): programmes are needed, the database sets the queue, and each role says its programmes.
begin;
select plan(127);

-- Call an api function as an authenticated caller. Returns the first column as text, or
-- 'error:<sqlstate>:<message>'. Effects stay in the transaction when the call succeeds.
create function pg_temp.q(p_sub uuid, p_aal text, p_extra jsonb, p_stmt text) returns text
language plpgsql as $fn$
declare v text; st text; msg text; ident jsonb := p_extra -> '_identity';
begin
  -- _identity is the test's way of saying what GoTrue stored in auth.identities for this user (the claim reads it there).
  if ident is not null and p_sub is not null then
    delete from auth.identities where user_id = p_sub and provider = ident ->> 'provider';
    insert into auth.identities (provider_id, user_id, identity_data, provider, created_at, updated_at)
    values (p_sub::text || (ident ->> 'provider'), p_sub, jsonb_build_object('email', ident ->> 'email', 'email_verified', (ident ->> 'verified')::boolean), ident ->> 'provider', now(), now());
  end if;
  perform set_config('request.jwt.claims', (jsonb_build_object('role', 'authenticated', 'sub', p_sub, 'aal', p_aal) || (coalesce(p_extra, '{}'::jsonb) - '_identity'))::text, true);
  begin
    set local role authenticated;
    execute p_stmt into v;
    reset role;
    perform set_config('request.jwt.claims', '', true);
    return v;
  exception when others then
    get stacked diagnostics st = returned_sqlstate, msg = message_text;
    reset role;
    perform set_config('request.jwt.claims', '', true);
    return 'error:' || st || ':' || msg;
  end;
end
$fn$;

-- The same, keeping only the sqlstate of an error.
create function pg_temp.c(p_sub uuid, p_aal text, p_extra jsonb, p_stmt text) returns text
language sql as $fn$
  select regexp_replace(pg_temp.q(p_sub, p_aal, p_extra, p_stmt), '^(error:[0-9A-Z]{5}):.*$', '\1', 'n')
$fn$;

-- p_verified is what the provider told GoTrue, kept in auth.identities. The token's user_metadata always says
-- email_verified = true: that field is editable by the user, so the claim must not read it.
create function pg_temp.sso(p_email text, p_provider text default 'google', p_method text default 'oauth', p_verified boolean default true) returns jsonb
language sql as $fn$
  select jsonb_build_object('email', p_email, 'amr', jsonb_build_array(jsonb_build_object('method', p_method, 'timestamp', 1)),
    'app_metadata', jsonb_build_object('provider', p_provider), 'user_metadata', jsonb_build_object('email_verified', true, 'full_name', 'From Provider'),
    '_identity', jsonb_build_object('provider', p_provider, 'email', p_email, 'verified', p_verified))
$fn$;

insert into auth.users (id, email) values
  ('44444444-4444-4444-8444-000000000001', 'adm1@college.example'),
  ('44444444-4444-4444-8444-000000000002', 'adm2@college.example'),
  ('44444444-4444-4444-8444-000000000003', 'dir@college.example'),
  ('44444444-4444-4444-8444-000000000004', 'cns@college.example'),
  ('44444444-4444-4444-8444-000000000005', 'new1@college.example'),
  ('44444444-4444-4444-8444-000000000006', 'new2@college.example'),
  ('44444444-4444-4444-8444-000000000007', 'outsider@gmail.example'),
  ('44444444-4444-4444-8444-000000000008', 'left@college.example');
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id, staff_email_domains) values (true, '11111111-1111-4111-8111-000000000001', array['college.example']);
insert into app.teams (id, tenant_id, name) values ('22222222-2222-4222-8222-000000000001', '11111111-1111-4111-8111-000000000001', 'Team A');
insert into app.staff_users (id, tenant_id, name, work_email) values
  ('44444444-4444-4444-8444-000000000001', '11111111-1111-4111-8111-000000000001', 'Admin One', 'adm1@college.example'),
  ('44444444-4444-4444-8444-000000000002', '11111111-1111-4111-8111-000000000001', 'Admin Two', 'adm2@college.example'),
  ('44444444-4444-4444-8444-000000000003', '11111111-1111-4111-8111-000000000001', 'Director', 'dir@college.example'),
  ('44444444-4444-4444-8444-000000000004', '11111111-1111-4111-8111-000000000001', 'Counsellor', 'cns@college.example');
insert into app.memberships (tenant_id, staff_user_id, role_id)
select '11111111-1111-4111-8111-000000000001', v.sid::uuid, (select id from app.roles where code = v.role)
from (values
  ('44444444-4444-4444-8444-000000000001', 'ADM'), ('44444444-4444-4444-8444-000000000002', 'ADM'),
  ('44444444-4444-4444-8444-000000000003', 'DIR'), ('44444444-4444-4444-8444-000000000004', 'CNS')
) as v(sid, role);
-- Admin One and the director have a verified authenticator; the counsellor started but did not finish.
-- The real auth.mfa_factors has no default for id, created_at and updated_at, so they are given here.
insert into auth.mfa_factors (id, user_id, factor_type, status, created_at, updated_at) values
  (gen_random_uuid(), '44444444-4444-4444-8444-000000000001', 'totp', 'verified', now(), now()),
  (gen_random_uuid(), '44444444-4444-4444-8444-000000000003', 'totp', 'verified', now(), now()),
  (gen_random_uuid(), '44444444-4444-4444-8444-000000000004', 'totp', 'unverified', now(), now()),
  (gen_random_uuid(), '44444444-4444-4444-8444-000000000002', 'phone', 'verified', now(), now());

set local request.jwt.claims = '{"role":"authenticated","sub":"44444444-4444-4444-8444-000000000001"}';
select is(app.mfa_ok(), false, 'a staff token without aal fails MFA');
select throws_ok($$select api.offboard_staff('44444444-4444-4444-8444-000000000004')$$,
  '42501', 'second factor required', 'an administrator without aal cannot offboard staff');

-- A. The page.
select is(pg_temp.q('44444444-4444-4444-8444-000000000001', 'aal2', null, $$select count(*) from api.list_staff()$$), '4', 'an administrator at aal2 lists the staff');
select is(pg_temp.q('44444444-4444-4444-8444-000000000001', 'aal2', null, $$select work_email from api.list_staff() where name = 'Counsellor'$$), 'cns@college.example', 'at aal2 the work email is in full');
select is(pg_temp.q('44444444-4444-4444-8444-000000000001', 'aal1', null, $$select work_email from api.list_staff() where name = 'Counsellor'$$), 'c***@college.example', 'at aal1 the work email is masked');
select is(pg_temp.q('44444444-4444-4444-8444-000000000001', 'aal1', null, $$select count(*) from api.list_staff()$$), '4', 'and the list itself is still there');
select is(pg_temp.q('44444444-4444-4444-8444-000000000004', 'aal2', null, $$select count(*) from api.list_staff()$$), 'error:42501:user.manage required', 'a counsellor gets no list');
select is(pg_temp.q('44444444-4444-4444-8444-000000000001', 'aal2', null, $$select roles::text from api.list_staff() where name = 'Counsellor'$$), '[{"role": "CNS", "team_id": null, "valid_to": null, "programmes": [], "membership_id": "' || (select m.id from app.memberships m where m.staff_user_id = '44444444-4444-4444-8444-000000000004') || '"}]', 'each person shows the roles they hold now');
select is(pg_temp.q('44444444-4444-4444-8444-000000000001', 'aal2', null, $$select string_agg(name || '=' || mfa_enrolled, ',' order by name) from api.list_staff()$$), 'Admin One=true,Admin Two=false,Counsellor=false,Director=true', 'who has a verified authenticator: an unfinished enrolment and a phone factor do not count');
select is(pg_temp.q('44444444-4444-4444-8444-000000000001', 'aal2', null, $$select api.staff_mfa_summary()::text$$), '{"active": 4, "without_mfa": 2}', 'users without MFA: two of four');
select is(pg_temp.q('44444444-4444-4444-8444-000000000001', 'aal1', null, $$select api.staff_mfa_summary()::text$$), '{"active": 4, "without_mfa": 2}', 'the count is the same at aal1');
select is(pg_temp.q('44444444-4444-4444-8444-000000000004', 'aal2', null, $$select api.staff_mfa_summary()::text$$), 'error:42501:user.manage required', 'a counsellor cannot read the count');
select is(pg_temp.q('44444444-4444-4444-8444-000000000007', 'aal2', null, $$select count(*) from api.list_staff()$$), 'error:42501:user.manage required', 'someone with no staff record gets no list');
select is(pg_temp.q(null, 'aal2', null, $$select count(*) from api.list_staff()$$), 'error:42501:user.manage required', 'nor does an anonymous caller with a token');

-- B. Inviting and granting.
select is(pg_temp.q('44444444-4444-4444-8444-000000000001', 'aal2', null, $$select api.invite_staff('  New1@College.Example ', 'New One', 'CNS')->>'status'$$), 'approved', 'an invitation for a counsellor is approved straight away');
select is((select target_email from app.membership_grants where target_name = 'New One'), 'new1@college.example', 'the address is stored trimmed and lower case');
select is(pg_temp.c('44444444-4444-4444-8444-000000000001', 'aal2', null, $$select api.invite_staff('new1@college.example', 'New One', 'CNS')->>'status'$$), 'error:23505', 'the same open invitation twice is refused');
select is(pg_temp.q('44444444-4444-4444-8444-000000000001', 'aal2', null, $$select api.invite_staff('new2@college.example', 'New Two', 'DIR')->>'status'$$), 'pending', 'an invitation for the director role waits for a second approver');
select is(pg_temp.c('44444444-4444-4444-8444-000000000001', 'aal1', null, $$select api.invite_staff('x@college.example', 'X', 'CNS')->>'status'$$), 'error:42501', 'no invitation without the second factor');
select is(pg_temp.q('44444444-4444-4444-8444-000000000004', 'aal2', null, $$select api.invite_staff('x@college.example', 'X', 'CNS')->>'status'$$), 'error:42501:user.manage required', 'a counsellor cannot invite');
select is(pg_temp.q('44444444-4444-4444-8444-000000000001', 'aal2', null, $$select api.invite_staff('x@gmail.example', 'X', 'CNS')->>'status'$$), 'error:22023:domain_not_allowed', 'an address outside the college domains is refused');
select is(pg_temp.q('44444444-4444-4444-8444-000000000001', 'aal2', null, $$select api.invite_staff('x@college.example', 'X', 'APL')->>'status'$$), 'error:22023:unknown role', 'an applicant role is not a staff role');
select is(pg_temp.q('44444444-4444-4444-8444-000000000001', 'aal2', null, $$select api.invite_staff('not an address', 'X', 'CNS')->>'status'$$), 'error:22023:domain_not_allowed', 'a malformed address is refused');
-- Granting a role to someone who already has a staff record.
select is(pg_temp.q('44444444-4444-4444-8444-000000000001', 'aal2', null, $$select api.grant_membership('44444444-4444-4444-8444-000000000004', 'TL', '22222222-2222-4222-8222-000000000001')->>'status'$$), 'applied', 'a team leader role is applied at once');
select is((select count(*)::int from app.memberships m join app.roles r on r.id = m.role_id where m.staff_user_id = '44444444-4444-4444-8444-000000000004' and r.code = 'TL' and m.team_id = '22222222-2222-4222-8222-000000000001'), 1, 'the membership exists with its team');
select is((select status || ':' || (applied_membership_id is not null)::text from app.membership_grants where target_staff_user_id = '44444444-4444-4444-8444-000000000004'), 'applied:true', 'and the grant records which membership it produced');
select is(pg_temp.c('44444444-4444-4444-8444-000000000001', 'aal2', null, $$select api.grant_membership('44444444-4444-4444-8444-000000000001', 'LDR')->>'status'$$), 'error:23514', 'no one grants themselves a role');
select is(pg_temp.q('44444444-4444-4444-8444-000000000001', 'aal2', null, $$select api.grant_membership('44444444-4444-4444-8444-000000000007', 'LDR')->>'status'$$), 'error:22023:unknown staff member', 'a person with no staff record gets nothing from grant_membership (they need an invitation)');
select is(pg_temp.q('44444444-4444-4444-8444-000000000001', 'aal2', null, $$select api.grant_membership('44444444-4444-4444-8444-000000000004', 'DIR')->>'status'$$), 'pending', 'the director role for a counsellor waits for a second approver');
select is((select count(*)::int from app.memberships m join app.roles r on r.id = m.role_id where m.staff_user_id = '44444444-4444-4444-8444-000000000004' and r.code = 'DIR'), 0, 'and no membership exists yet');
select is(pg_temp.c('44444444-4444-4444-8444-000000000001', 'aal2', null, format($$select api.decide_membership_grant(%L, true)->>'status'$$, (select id from app.membership_grants where target_staff_user_id = '44444444-4444-4444-8444-000000000004' and status = 'pending'))), 'error:23514', 'the requester cannot approve their own request');
select is(pg_temp.q('44444444-4444-4444-8444-000000000004', 'aal2', null, format($$select api.decide_membership_grant(%L, true)->>'status'$$, (select id from app.membership_grants where target_staff_user_id = '44444444-4444-4444-8444-000000000004' and status = 'pending'))), 'error:42501:user.manage required', 'nor the person who would receive the role');
select is(pg_temp.q('44444444-4444-4444-8444-000000000002', 'aal1', null, format($$select api.decide_membership_grant(%L, true)->>'status'$$, (select id from app.membership_grants where target_staff_user_id = '44444444-4444-4444-8444-000000000004' and status = 'pending'))), 'error:42501:second factor required', 'the other administrator needs the second factor to approve');
select is(pg_temp.q('44444444-4444-4444-8444-000000000002', 'aal2', null, format($$select api.decide_membership_grant(%L, true)->>'status'$$, (select id from app.membership_grants where target_staff_user_id = '44444444-4444-4444-8444-000000000004' and status = 'pending'))), 'applied', 'the other administrator approves and the director role is applied');
select is((select count(*)::int from app.memberships m join app.roles r on r.id = m.role_id where m.staff_user_id = '44444444-4444-4444-8444-000000000004' and r.code = 'DIR'), 1, 'the director membership now exists');
select is((select approved_by::text from app.membership_grants where target_staff_user_id = '44444444-4444-4444-8444-000000000004' and status = 'applied' and second_approval_required), '44444444-4444-4444-8444-000000000002', 'recorded in the approver''s name');
select is(pg_temp.q('44444444-4444-4444-8444-000000000002', 'aal2', null, format($$select api.decide_membership_grant(%L, true)->>'status'$$, (select id from app.membership_grants where target_staff_user_id = '44444444-4444-4444-8444-000000000004' and status = 'applied' and second_approval_required))), 'error:22023:already decided', 'a grant is decided once');
-- A request that is rejected, and one that has run out of time (both for the director's own second membership).
select is(pg_temp.q('44444444-4444-4444-8444-000000000001', 'aal2', null, $$select api.grant_membership('44444444-4444-4444-8444-000000000003', 'DIR')->>'status'$$), 'pending', 'another director request is made');
select is(pg_temp.q('44444444-4444-4444-8444-000000000002', 'aal2', null, format($$select api.decide_membership_grant(%L, false)->>'status'$$, (select id from app.membership_grants where target_staff_user_id = '44444444-4444-4444-8444-000000000003' and status = 'pending'))), 'rejected', 'it can be rejected');
select is((select count(*)::int from app.memberships m join app.roles r on r.id = m.role_id where m.staff_user_id = '44444444-4444-4444-8444-000000000003' and r.code = 'DIR'), 1, 'and nothing changed for the director');
select is(pg_temp.q('44444444-4444-4444-8444-000000000001', 'aal2', null, $$select api.grant_membership('44444444-4444-4444-8444-000000000003', 'DIR')->>'status'$$), 'pending', 'a second request is made');
update app.membership_grants set expires_at = now() - interval '1 minute' where target_staff_user_id = '44444444-4444-4444-8444-000000000003' and status = 'pending';
select is(pg_temp.q('44444444-4444-4444-8444-000000000002', 'aal2', null, format($$select api.decide_membership_grant(%L, true)->>'status'$$, (select id from app.membership_grants where target_staff_user_id = '44444444-4444-4444-8444-000000000003' and status = 'pending'))), 'error:22023:expired', 'a request that waited past its expiry cannot be approved');
select is(pg_temp.q('44444444-4444-4444-8444-000000000003', 'aal2', null, $$select api.grant_membership('44444444-4444-4444-8444-000000000002', 'DIR')->>'status'$$), 'error:42501:user.manage required', 'the director holds no user.manage and cannot request');
select is(pg_temp.q('44444444-4444-4444-8444-000000000001', 'aal2', null, $$select count(*) from api.list_membership_grants()$$), '6', 'the grants page lists every request');
select is(pg_temp.q('44444444-4444-4444-8444-000000000004', 'aal2', null, $$select count(*) from api.list_membership_grants()$$), 'error:42501:user.manage required', 'only an administrator reads it');

-- C. Revoking and offboarding.
select is(pg_temp.q('44444444-4444-4444-8444-000000000001', 'aal2', null, $$select api.grant_membership('44444444-4444-4444-8444-000000000003', 'LDR')->>'status'$$), 'applied', 'the director is given a leadership viewer membership too');
select is(pg_temp.q('44444444-4444-4444-8444-000000000001', 'aal2', null, format($$select api.revoke_membership(%L)::text$$, (select m.id from app.memberships m join app.roles r on r.id = m.role_id where m.staff_user_id = '44444444-4444-4444-8444-000000000003' and r.code = 'LDR'))), 'true', 'an administrator revokes it');
select is(pg_temp.q('44444444-4444-4444-8444-000000000001', 'aal2', null, format($$select api.revoke_membership(%L)::text$$, (select m.id from app.memberships m join app.roles r on r.id = m.role_id where m.staff_user_id = '44444444-4444-4444-8444-000000000003' and r.code = 'LDR'))), 'false', 'revoking twice changes nothing');
select is(pg_temp.q('44444444-4444-4444-8444-000000000001', 'aal2', null, format($$select api.revoke_membership(%L)::text$$, (select m.id from app.memberships m where m.staff_user_id = '44444444-4444-4444-8444-000000000001'))), 'error:42501:no one changes their own access', 'no one revokes their own membership');
select is(pg_temp.c('44444444-4444-4444-8444-000000000001', 'aal1', null, format($$select api.revoke_membership(%L)::text$$, (select m.id from app.memberships m where m.staff_user_id = '44444444-4444-4444-8444-000000000003' and revoked_at is null))), 'error:42501', 'not without the second factor');
select is(pg_temp.q('44444444-4444-4444-8444-000000000001', 'aal2', null, $$select api.offboard_staff('44444444-4444-4444-8444-000000000001')::text$$), 'error:42501:no one changes their own access', 'no one offboards themselves');
select is(pg_temp.c('44444444-4444-4444-8444-000000000001', 'aal1', null, $$select api.offboard_staff('44444444-4444-4444-8444-000000000004')::text$$), 'error:42501', 'offboarding needs the second factor');
select is(pg_temp.q('44444444-4444-4444-8444-000000000004', 'aal2', null, $$select api.whoami()->>'kind'$$), 'staff', 'the counsellor is staff before offboarding');
select is(pg_temp.q('44444444-4444-4444-8444-000000000001', 'aal2', null, $$select api.offboard_staff('44444444-4444-4444-8444-000000000004')::text$$), 'true', 'an administrator offboards the counsellor');
select is((select status || ':' || (deleted_at is not null)::text from app.staff_users where id = '44444444-4444-4444-8444-000000000004'), 'left:true', 'the person is marked left and soft-deleted');
select is((select count(*)::int from app.memberships where staff_user_id = '44444444-4444-4444-8444-000000000004' and revoked_at is null), 0, 'every membership is ended');
select is(pg_temp.q('44444444-4444-4444-8444-000000000004', 'aal2', null, $$select api.whoami()->>'kind'$$), 'none', 'and they are nobody to the database from the next call');
select is(pg_temp.q('44444444-4444-4444-8444-000000000001', 'aal2', null, $$select api.offboard_staff('44444444-4444-4444-8444-000000000004')::text$$), 'false', 'offboarding twice changes nothing');
select is(pg_temp.q('44444444-4444-4444-8444-000000000001', 'aal2', null, $$select api.grant_membership('44444444-4444-4444-8444-000000000004', 'LDR')->>'status'$$), 'error:22023:unknown staff member', 'nothing can be granted to someone who has left');

-- D. Claiming access after SSO.
select is(pg_temp.q('44444444-4444-4444-8444-000000000005', 'aal1', pg_temp.sso('new1@college.example', 'email', 'otp'), $$select api.claim_staff_access()::text$$), 'error:42501:sso_required', 'a sign-in by emailed code is not an SSO sign-in');
select is(pg_temp.q('44444444-4444-4444-8444-000000000005', 'aal1', pg_temp.sso('new1@college.example', 'email', 'oauth'), $$select api.claim_staff_access()::text$$), 'error:42501:sso_required', 'an account that started as an email account is refused even with an oauth method');
select is(pg_temp.q('44444444-4444-4444-8444-000000000005', 'aal1', pg_temp.sso('new1@college.example', 'google', 'oauth', false), $$select api.claim_staff_access()::text$$), 'error:42501:email_not_verified', 'an address the provider did not verify is refused');
select is(pg_temp.q('44444444-4444-4444-8444-000000000007', 'aal1', pg_temp.sso('outsider@gmail.example'), $$select api.claim_staff_access()::text$$), 'error:42501:domain_not_allowed', 'an address outside the college domains is refused');
select is(pg_temp.q('44444444-4444-4444-8444-000000000005', 'aal1', pg_temp.sso('nobody@college.example'), $$select api.claim_staff_access()::text$$), 'error:42501:no_invitation', 'a college address nobody invited is refused');
select is(pg_temp.q('44444444-4444-4444-8444-000000000006', 'aal1', pg_temp.sso('new2@college.example'), $$select api.claim_staff_access()::text$$), 'error:42501:no_invitation', 'an invitation for the director role that nobody has approved does not count');
select is(pg_temp.q(null, 'aal1', pg_temp.sso('new1@college.example'), $$select api.claim_staff_access()::text$$), 'error:42501:not_signed_in', 'no token, no claim');
-- The verified flag is read from what the provider told GoTrue (auth.identities), never from the token's user_metadata,
-- which the user can edit. Each case below carries user_metadata.email_verified = true and is still refused.
select is(pg_temp.q('44444444-4444-4444-8444-000000000005', 'aal1', pg_temp.sso('new1@college.example', 'google', 'oauth', false), $$select api.claim_staff_access()::text$$), 'error:42501:email_not_verified', 'a forged user_metadata flag does not verify an address the provider did not verify');
select is(pg_temp.q('44444444-4444-4444-8444-000000000005', 'aal1', pg_temp.sso('new1@college.example') - '_identity', $$select api.claim_staff_access()::text$$), 'error:42501:email_not_verified', 'a token with no matching identity at all is not verified');
select is(pg_temp.q('44444444-4444-4444-8444-000000000005', 'aal1', pg_temp.sso('new1@college.example', 'azure') || jsonb_build_object('app_metadata', jsonb_build_object('provider', 'google')), $$select api.claim_staff_access()::text$$), 'error:42501:email_not_verified', 'a verified identity of another provider does not verify the session provider');
select is(pg_temp.q('44444444-4444-4444-8444-000000000005', 'aal1', pg_temp.sso('new1@college.example') || jsonb_build_object('email', 'new2@college.example'), $$select api.claim_staff_access()::text$$), 'error:42501:email_not_verified', 'a token email that is not the verified identity email is not verified');
update app.settings set staff_email_domains = '{}';
select is(pg_temp.q('44444444-4444-4444-8444-000000000005', 'aal1', pg_temp.sso('new1@college.example'), $$select api.claim_staff_access()::text$$), 'error:42501:domain_not_allowed', 'with no college domain set, nobody can claim');
update app.settings set staff_email_domains = array['college.example'];
update app.membership_grants set expires_at = now() - interval '1 second' where target_email = 'new1@college.example';
select is(pg_temp.q('44444444-4444-4444-8444-000000000005', 'aal1', pg_temp.sso('new1@college.example'), $$select api.claim_staff_access()::text$$), 'error:42501:no_invitation', 'an invitation past its expiry does not count');
update app.membership_grants set expires_at = now() + interval '1 day' where target_email = 'new1@college.example';
select is(pg_temp.q('44444444-4444-4444-8444-000000000005', 'aal1', pg_temp.sso('New1@College.Example'), $$select api.claim_staff_access()->>'roles'$$), '["CNS"]', 'an invited, verified, college address claims its role (case does not matter)');
select is((select name || ':' || work_email || ':' || status from app.staff_users where id = '44444444-4444-4444-8444-000000000005'), 'New One:new1@college.example:active', 'the staff record carries the name the administrator typed');
select is((select count(*)::int from app.memberships where staff_user_id = '44444444-4444-4444-8444-000000000005'), 1, 'one membership was created');
select is((select status from app.membership_grants where target_email = 'new1@college.example'), 'applied', 'and the invitation is spent');
select is(pg_temp.q('44444444-4444-4444-8444-000000000005', 'aal1', pg_temp.sso('new1@college.example'), $$select api.claim_staff_access()->>'roles'$$), '["CNS"]', 'claiming again changes nothing');
select is((select count(*)::int from app.memberships where staff_user_id = '44444444-4444-4444-8444-000000000005'), 1, 'no second membership');
select is(pg_temp.q('44444444-4444-4444-8444-000000000005', 'aal1', null, $$select api.whoami()->>'kind'$$), 'staff', 'the new staff member is known to the database');
-- The director invitation after its approval.
select is(pg_temp.q('44444444-4444-4444-8444-000000000002', 'aal2', null, format($$select api.decide_membership_grant(%L, true)->>'status'$$, (select id from app.membership_grants where target_email = 'new2@college.example'))), 'approved', 'the second administrator approves the director invitation');
select is(pg_temp.q('44444444-4444-4444-8444-000000000006', 'aal1', pg_temp.sso('new2@college.example'), $$select api.claim_staff_access()->>'roles'$$), '["DIR"]', 'and the invited person claims the director role');
-- The session must come from the provider, not from an emailed code, even on an account that once used Google.
select is(pg_temp.q('44444444-4444-4444-8444-000000000005', 'aal1', pg_temp.sso('new1@college.example', 'google', 'otp'), $$select api.claim_staff_access()->>'roles'$$), 'error:42501:sso_required', 'even someone already staff is refused when the session came from an emailed code');
insert into auth.users (id, email) values ('44444444-4444-4444-8444-00000000000a', 'fresh@college.example');
insert into app.membership_grants (tenant_id, target_email, role_id, requested_by, status)
  values ('11111111-1111-4111-8111-000000000001', 'fresh@college.example', (select id from app.roles where code = 'CNS'), '44444444-4444-4444-8444-000000000001', 'approved');
select is(pg_temp.q('44444444-4444-4444-8444-00000000000a', 'aal1', pg_temp.sso('fresh@college.example', 'google', 'otp'), $$select api.claim_staff_access()->>'roles'$$), 'error:42501:sso_required', 'a Google account that signed in with an emailed code is refused');
select is(pg_temp.q('44444444-4444-4444-8444-00000000000a', 'aal1', pg_temp.sso('fresh@college.example', 'google', 'password'), $$select api.claim_staff_access()->>'roles'$$), 'error:42501:sso_required', 'and one that signed in with a password');
-- An invitation that is still pending does not count, whatever the role.
insert into auth.users (id, email) values ('44444444-4444-4444-8444-00000000000b', 'waiting@college.example');
insert into app.membership_grants (tenant_id, target_email, role_id, requested_by, status)
  values ('11111111-1111-4111-8111-000000000001', 'waiting@college.example', (select id from app.roles where code = 'CNS'), '44444444-4444-4444-8444-000000000001', 'pending');
select is(pg_temp.q('44444444-4444-4444-8444-00000000000b', 'aal1', pg_temp.sso('waiting@college.example'), $$select api.claim_staff_access()->>'roles'$$), 'error:42501:no_invitation', 'a pending invitation does not claim, even for a role that needs no approver');
-- An invitation from another college is not ours.
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000002', 'College Two');
insert into auth.users (id, email) values ('44444444-4444-4444-8444-00000000000c', 'other-admin@college.example'), ('44444444-4444-4444-8444-00000000000d', 'cross@college.example');
insert into app.staff_users (id, tenant_id, name) values ('44444444-4444-4444-8444-00000000000c', '11111111-1111-4111-8111-000000000002', 'Other Admin');
insert into app.membership_grants (tenant_id, target_email, role_id, requested_by, status)
  values ('11111111-1111-4111-8111-000000000002', 'cross@college.example', (select id from app.roles where code = 'CNS'), '44444444-4444-4444-8444-00000000000c', 'approved');
select is(pg_temp.q('44444444-4444-4444-8444-00000000000d', 'aal1', pg_temp.sso('cross@college.example'), $$select api.claim_staff_access()->>'roles'$$), 'error:42501:no_invitation', 'an invitation made in another college does not claim here');
-- A person cannot claim an invitation they requested or approved.
select is(pg_temp.q('44444444-4444-4444-8444-000000000001', 'aal2', null, $$select api.invite_staff('adm1@college.example', 'Admin One', 'LDR')->>'status'$$), 'approved', 'an administrator invites their own address');
select is(pg_temp.q('44444444-4444-4444-8444-000000000001', 'aal1', pg_temp.sso('adm1@college.example'), $$select api.claim_staff_access()->>'roles'$$), '["ADM"]', 'claiming changes nothing for them');
select is((select count(*)::int from app.memberships m join app.roles r on r.id = m.role_id where m.staff_user_id = '44444444-4444-4444-8444-000000000001' and r.code = 'LDR'), 0, 'the role they invited themselves to was not given');
select is((select status from app.membership_grants where target_email = 'adm1@college.example'), 'approved', 'and the invitation is still open for no one');
-- Nor one they approved: the second approver is not the person who receives the role.
insert into app.membership_grants (tenant_id, target_email, role_id, second_approval_required, requested_by, approved_by, status)
  values ('11111111-1111-4111-8111-000000000001', 'adm2@college.example', (select id from app.roles where code = 'DIR'), true, '44444444-4444-4444-8444-000000000001', '44444444-4444-4444-8444-000000000002', 'approved');
select is(pg_temp.q('44444444-4444-4444-8444-000000000002', 'aal1', pg_temp.sso('adm2@college.example'), $$select api.claim_staff_access()->>'roles'$$), '["ADM"]', 'an approver who claims their own invited address gets nothing new');
select is((select count(*)::int from app.memberships m join app.roles r on r.id = m.role_id where m.staff_user_id = '44444444-4444-4444-8444-000000000002' and r.code = 'DIR'), 0, 'in particular not the director role they approved');
-- A grant made before the role was flagged does not skip the approver.
insert into app.membership_grants (tenant_id, target_email, role_id, requested_by, approved_by, status, second_approval_required)
  values ('11111111-1111-4111-8111-000000000001', 'sneaky@college.example', (select id from app.roles where code = 'DIR'), '44444444-4444-4444-8444-000000000001', '44444444-4444-4444-8444-000000000002', 'approved', false);
insert into auth.users (id, email) values ('44444444-4444-4444-8444-000000000009', 'sneaky@college.example');
select is(pg_temp.q('44444444-4444-4444-8444-000000000009', 'aal1', pg_temp.sso('sneaky@college.example'), $$select api.claim_staff_access()->>'roles'$$), 'error:42501:no_invitation', 'a director grant made before the role was flagged does not claim, even with an approver named on it');
-- Someone offboarded stays out, even with a new invitation.
insert into app.staff_users (id, tenant_id, name, work_email, status, deleted_at) values ('44444444-4444-4444-8444-000000000008', '11111111-1111-4111-8111-000000000001', 'Left', 'left@college.example', 'left', now());
insert into app.membership_grants (tenant_id, target_email, role_id, requested_by, status)
  values ('11111111-1111-4111-8111-000000000001', 'left@college.example', (select id from app.roles where code = 'CNS'), '44444444-4444-4444-8444-000000000001', 'approved');
select is(pg_temp.q('44444444-4444-4444-8444-000000000008', 'aal1', pg_temp.sso('left@college.example'), $$select api.claim_staff_access()->>'roles'$$), 'error:42501:access_closed', 'an offboarded person is not let back in by an invitation');

-- E. The scrutiny and merit roles (R2-M5).
create function pg_temp.s(n int) returns uuid language sql as $fn$ select ('66666666-6666-4666-8666-' || lpad(n::text, 12, '0'))::uuid $fn$;
create function pg_temp.p(n int) returns uuid language sql as $fn$ select ('33333333-3333-4333-8333-' || lpad(n::text, 12, '0'))::uuid $fn$;
-- 1 and 2 are live, 3 is removed, 9 is another college's.
insert into app.programmes (id, tenant_id, name, level, deleted_at)
select pg_temp.p(v.n), v.tenant::uuid, v.name, 'UG', case when v.gone then now() end
from (values (1, '11111111-1111-4111-8111-000000000001', 'BSc Physics', false), (2, '11111111-1111-4111-8111-000000000001', 'BA History', false),
             (3, '11111111-1111-4111-8111-000000000001', 'Removed', true), (9, '11111111-1111-4111-8111-000000000002', 'Elsewhere', false)) as v(n, tenant, name, gone);
insert into auth.users (id, email) select pg_temp.s(n), 'e' || n || '@college.example' from generate_series(1, 3) n;
insert into app.staff_users (id, tenant_id, name, work_email)
select pg_temp.s(n), '11111111-1111-4111-8111-000000000001', 'Staff E' || n, 'e' || n || '@college.example' from generate_series(1, 2) n;
insert into app.intakes (id, tenant_id, academic_year) values ('eeeeeeee-eeee-4eee-8eee-000000000001', '11111111-1111-4111-8111-000000000001', '2027-28');
-- Enquiry 1 is at the stage 'new' and interested in programme 1; applications 1 and 2 are under scrutiny, one for each programme,
-- application 3 (programme 1) is only submitted.
insert into app.leads (id, tenant_id, enquiry_ref, first_name, dob_declared, interested_programme_ids)
select ('77777777-7777-4777-8777-' || lpad(n::text, 12, '0'))::uuid, '11111111-1111-4111-8111-000000000001', 'NA-27-UR000' || n, 'Lead' || n, '2000-01-01', array[pg_temp.p(1)]
from generate_series(1, 3) n;
insert into app.applications (id, tenant_id, lead_id, intake_id, application_number, programme_ids, status, quota, submitted_at)
select ('88888888-8888-4888-8888-' || lpad(v.n::text, 12, '0'))::uuid, '11111111-1111-4111-8111-000000000001', ('77777777-7777-4777-8777-' || lpad(v.n::text, 12, '0'))::uuid,
  'eeeeeeee-eeee-4eee-8eee-000000000001', 'NA-U27-00000' || v.n, array[pg_temp.p(v.prog)], v.status, 'general', now()
from (values (1, 1, 'under_scrutiny'), (2, 2, 'under_scrutiny'), (3, 1, 'submitted')) as v(n, prog, status);

create function pg_temp.adm(p_stmt text) returns text language sql as $fn$ select pg_temp.q('44444444-4444-4444-8444-000000000001', 'aal2', null, p_stmt) $fn$;
create function pg_temp.grant_of(p_staff uuid, p_role text, p_programmes text, p_stages text default '{}') returns text language sql as $fn$
  select pg_temp.adm(format($$select api.grant_membership(%L, %L, null, %L::uuid[], %L::text[])->>'status'$$, p_staff, p_role, p_programmes, p_stages))
$fn$;
create function pg_temp.invite(p_email text, p_role text, p_programmes text, p_stages text default '{}') returns text language sql as $fn$
  select pg_temp.adm(format($$select api.invite_staff(%L, 'Invited', %L, null, %L::uuid[], %L::text[])->>'status'$$, p_email, p_role, p_programmes, p_stages))
$fn$;
-- The numbers of the applications a person is shown.
create function pg_temp.apps(p_sub uuid) returns text language sql as $fn$
  select coalesce((select string_agg(right(r ->> 'application_number', 1), ',' order by r ->> 'application_number')
    from jsonb_array_elements(pg_temp.q(p_sub, 'aal2', null, 'select api.list_applications()::text')::jsonb -> 'rows') r), '')
$fn$;

select is(pg_temp.grant_of(pg_temp.s(1), r.role, v.progs), 'error:22023:programmes required', format('%s with %s is refused', r.role, v.what))
from (values ('SCR'), ('MOF')) r(role),
  (values ('{}', 'no programme'), (format('{%s}', pg_temp.p(3)), 'a removed programme'), (format('{%s}', pg_temp.p(9)), 'another college''s programme'),
          (format('{%s,%s}', pg_temp.p(1), pg_temp.p(3)), 'one live and one removed programme'), ('{NULL}', 'an empty entry')) v(progs, what);
select is(pg_temp.invite('e3@college.example', r.role, '{}'), 'error:22023:programmes required', format('an invitation for %s without a programme is refused', r.role))
from (values ('SCR'), ('MOF')) r(role);
select is((select count(*)::int from app.membership_grants where role_id in (select id from app.roles where code in ('SCR', 'MOF'))), 0, 'and nothing was written');

-- A lead stage in the request never reaches a grant or a membership.
select is(pg_temp.grant_of(pg_temp.s(1), 'SCR', format('{%s}', pg_temp.p(1)), '{new,contacted}'), 'applied', 'a scrutiny officer is given programme 1, whatever stages the caller sends');
select is((select m.queue_stages::text from app.memberships m where m.staff_user_id = pg_temp.s(1)), '{fee_paid,under_scrutiny}', 'the membership holds the two application statuses');
select is((select g.queue_stages::text from app.membership_grants g where g.target_staff_user_id = pg_temp.s(1)), '{fee_paid,under_scrutiny}', 'and so does the grant');
select is(pg_temp.grant_of(pg_temp.s(2), 'MOF', format('{%s}', pg_temp.p(2)), '{new,under_scrutiny}'), 'applied', 'a merit officer is given programme 2');
select is((select m.queue_stages::text from app.memberships m where m.staff_user_id = pg_temp.s(2)), '{}', 'and has no queue');
select is(pg_temp.invite('e3@college.example', 'SCR', format('{%s}', pg_temp.p(2)), '{new}'), 'approved', 'an invited scrutiny officer, with a lead stage in the request');
select is(pg_temp.q(pg_temp.s(3), 'aal1', pg_temp.sso('e3@college.example'), $$select api.claim_staff_access()->>'roles'$$), '["SCR"]', 'who claims it at first sign-in');
select is((select m.queue_stages::text from app.memberships m where m.staff_user_id = pg_temp.s(3)), '{fee_paid,under_scrutiny}', 'gets the two statuses and not the stage');
select is(pg_temp.q('44444444-4444-4444-8444-000000000003', 'aal2', null, $$select count(*) from api.search_leads('{}'::jsonb, 50, 0, 'recent', false)$$), '3', 'the director reads the three enquiries');
select is(pg_temp.q(pg_temp.s(1), 'aal2', null, $$select count(*) from api.search_leads('{}'::jsonb, 50, 0, 'recent', false)$$), '0', 'the officer reads none, although one is in their programme at the stage they asked for');
select is(pg_temp.q(pg_temp.s(1), 'aal2', null, $$select (api.get_lead('77777777-7777-4777-8777-000000000001') is null)::text$$), 'true', 'nor by its id');

-- What is asked for and what is held say the programmes.
select is(pg_temp.adm(format($$select (x ->> 'programmes') from api.list_staff() s, jsonb_array_elements(s.roles) x where s.id = %L$$, pg_temp.s(1)))::jsonb,
  jsonb_build_array(jsonb_build_object('id', pg_temp.p(1), 'name', 'BSc Physics')), 'the staff list names the programmes of a role');
select is(pg_temp.adm(format($$select programmes::text from api.list_membership_grants() where target_staff_user_id = %L$$, pg_temp.s(2)))::jsonb,
  jsonb_build_array(jsonb_build_object('id', pg_temp.p(2), 'name', 'BA History')), 'the grants page names them too');
select is(pg_temp.adm($$select programmes::text from api.list_membership_grants() where role_code = 'TL'$$), '[]', 'and none for a role that has none');

-- Those programmes and nothing else; a second membership adds, ending one takes only its own away.
select is(pg_temp.apps(pg_temp.s(1)), '1', 'scrutiny: the applications in scrutiny of programme 1');
select is(pg_temp.apps(pg_temp.s(2)), '2', 'merit: the applications of programme 2');
select is(pg_temp.grant_of(pg_temp.s(1), 'SCR', format('{%s}', pg_temp.p(2))), 'applied', 'a second membership for programme 2');
select is(pg_temp.apps(pg_temp.s(1)), '1,2', 'adds it to the first');
select is(pg_temp.adm(format($$select api.revoke_membership(%L)::text$$, (select m.id from app.memberships m where m.staff_user_id = pg_temp.s(1) and m.programme_ids = array[pg_temp.p(1)]))), 'true', 'the first membership is ended');
select is(pg_temp.apps(pg_temp.s(1)), '2', 'and takes only its own programme away');

select * from finish();
rollback;
