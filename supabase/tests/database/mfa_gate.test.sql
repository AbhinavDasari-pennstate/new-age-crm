-- The MFA gate (blueprint 4.5 item 4). A staff JWT at aal1 reads the masked lead list and nothing
-- else: no contact details, no sensitive details, no lead change. Account holders sign in by OTP and
-- are not asked for a second factor.
begin;
select plan(13);

-- Run one statement as `p_role` with a JWT for p_sub at p_aal. A select returns its row count, a write
-- returns the rows it touched, a refused statement returns its SQLSTATE. Nothing it does is kept.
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

-- One college, a director, an applicant, two leads with contact and sensitive details.
insert into auth.users (id, email) values
  ('44444444-4444-4444-8444-000000000001', 'director@mfa.invalid'),
  ('55555555-5555-4555-8555-000000000001', 'applicant@mfa.invalid');
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
insert into app.staff_users (id, tenant_id, name) values ('44444444-4444-4444-8444-000000000001', '11111111-1111-4111-8111-000000000001', 'Director');
insert into app.memberships (tenant_id, staff_user_id, role_id)
  values ('11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000001', (select id from app.roles where code = 'DIR'));
insert into app.account_holders (id, tenant_id, kind) values ('55555555-5555-4555-8555-000000000001', '11111111-1111-4111-8111-000000000001', 'self');
insert into app.leads (id, tenant_id, enquiry_ref, phone_masked) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'NA-27-MFA001', '98xxxxxx01'),
  ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000001', 'NA-27-MFA002', '98xxxxxx02');
insert into app.lead_contact (lead_id, tenant_id, phone_enc) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', decode('0102', 'hex')),
  ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000001', decode('0304', 'hex'));
insert into app.lead_sensitive (lead_id, tenant_id, category_declared) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'general'),
  ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000001', 'general');
insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view)
  values ('11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000001', '77777777-7777-4777-8777-000000000001', 'self', true, true);

-- aal1: the masked list only.
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000001', 'aal1', 'select id from app.leads'), '2', 'staff at aal1 sees the masked leads');
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000001', 'aal1', 'select lead_id from app.lead_contact'), '0', 'staff at aal1 sees zero lead_contact rows');
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000001', 'aal1', 'select lead_id from app.lead_sensitive'), '0', 'staff at aal1 sees zero lead_sensitive rows');
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000001', 'aal1', 'update app.leads set updated_at = now()'), '0', 'staff at aal1 cannot change a lead');
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000001', 'aal1', $$insert into app.leads (tenant_id, enquiry_ref) values ('11111111-1111-4111-8111-000000000001', 'NA-27-MFA999')$$), 'error:42501', 'staff at aal1 cannot create a lead');

-- A staff token with no aal claim at all is not aal2 either.
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000001', null, 'select lead_id from app.lead_contact'), '0', 'staff with no aal claim sees zero lead_contact rows');

-- aal2: the same person, the same statements, now allowed.
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000001', 'aal2', 'select lead_id from app.lead_contact'), '2', 'staff at aal2 sees lead_contact');
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000001', 'aal2', 'update app.leads set updated_at = now()'), '2', 'staff at aal2 can change leads');

-- An applicant has no second factor and is not held to one.
select is(pg_temp.run('app_owner', '55555555-5555-4555-8555-000000000001', null, 'select id from app.leads'), '1', 'an account holder reads their own lead without aal2');

-- Through the exposed surface (the authenticated role calling the api schema).
select is(pg_temp.run('authenticated', '44444444-4444-4444-8444-000000000001', 'aal1', 'select id from api.list_leads()'), '2', 'api.list_leads at aal1 returns the masked list');
select is_empty(
  $$ select 1 from pg_proc p where p.oid = 'api.list_leads(integer,integer)'::regprocedure and pg_get_function_result(p.oid) ~* '(_enc|dob|income|category|pwd)' $$,
  'api.list_leads returns no contact or sensitive column'
);
-- R1-M4 added api.get_lead_sensitive, which reads the P3 record under the caller's policy and writes a privileged_read
-- row (access_denied.test.sql checks that it does). Any other function reading either table fails here.
select is_empty(
  $$ select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'api' and (p.prosrc ~* 'lead_contact' or (p.prosrc ~* 'lead_sensitive' and p.proname <> 'get_lead_sensitive')) $$,
  'no api function reads lead_contact, and only get_lead_sensitive reads lead_sensitive'
);
select is(pg_temp.run('authenticated', '44444444-4444-4444-8444-000000000001', 'aal1', 'select id from app.leads'), 'error:42501', 'the authenticated role cannot read an app table directly');

select * from finish();
rollback;
