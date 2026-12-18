-- Role changes take effect on the next query (blueprint 4.5 item 7). Nothing about a person's roles
-- is held in the JWT or cached: the same token gets a different answer the moment the database row changes.
begin;
select plan(12);

-- Run one statement as app_owner with the same JWT every time. A select returns its row count.
create function pg_temp.run(p_sub uuid, p_stmt text) returns text
language plpgsql as $fn$
declare v_n bigint; v_msg text;
begin
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', p_sub, 'aal', 'aal2')::text, true);
  begin
    set local role app_owner;
    execute 'select count(*) from (' || p_stmt || ') s' into v_n;
    raise exception '__undo__';
  exception when others then
    get stacked diagnostics v_msg = message_text;
    if v_msg is distinct from '__undo__' then
      perform set_config('request.jwt.claims', '', true);
      return 'error:' || v_msg;
    end if;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v_n::text;
end
$fn$;

-- One college, one team, four leads (two owned by the counsellor), one person with one membership.
insert into auth.users (id, email) values ('44444444-4444-4444-8444-000000000001', 'person@role.invalid');
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
insert into app.teams (id, tenant_id, name) values ('22222222-2222-4222-8222-000000000001', '11111111-1111-4111-8111-000000000001', 'Team A');
insert into app.staff_users (id, tenant_id, name) values ('44444444-4444-4444-8444-000000000001', '11111111-1111-4111-8111-000000000001', 'Person');
insert into app.memberships (id, tenant_id, staff_user_id, role_id, team_id) values
  ('88888888-8888-4888-8888-000000000001', '11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000001',
   (select id from app.roles where code = 'DIR'), null);
insert into app.leads (id, tenant_id, enquiry_ref, owner_id, team_id) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'NA-27-ROLE01', '44444444-4444-4444-8444-000000000001', '22222222-2222-4222-8222-000000000001'),
  ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000001', 'NA-27-ROLE02', '44444444-4444-4444-8444-000000000001', '22222222-2222-4222-8222-000000000001'),
  ('77777777-7777-4777-8777-000000000003', '11111111-1111-4111-8111-000000000001', 'NA-27-ROLE03', null, '22222222-2222-4222-8222-000000000001'),
  ('77777777-7777-4777-8777-000000000004', '11111111-1111-4111-8111-000000000001', 'NA-27-ROLE04', null, null);

select is(pg_temp.run('44444444-4444-4444-8444-000000000001', 'select id from app.leads'), '4', 'a director sees every lead');

-- The role is swapped for a narrower one: the next query is narrower.
update app.memberships set role_id = (select id from app.roles where code = 'CNS'), team_id = '22222222-2222-4222-8222-000000000001'
  where id = '88888888-8888-4888-8888-000000000001';
select is(pg_temp.run('44444444-4444-4444-8444-000000000001', 'select id from app.leads'), '2', 'swapped to a counsellor: only own leads');

-- And a wider one: the next query is wider.
update app.memberships set role_id = (select id from app.roles where code = 'TL') where id = '88888888-8888-4888-8888-000000000001';
select is(pg_temp.run('44444444-4444-4444-8444-000000000001', 'select id from app.leads'), '3', 'swapped to a team leader: the whole team');

-- Revoked.
update app.memberships set revoked_at = now() where id = '88888888-8888-4888-8888-000000000001';
select is(pg_temp.run('44444444-4444-4444-8444-000000000001', 'select id from app.leads'), '0', 'revoked membership: no leads on the next query');

-- A new membership restores access without anything else changing.
insert into app.memberships (tenant_id, staff_user_id, role_id)
  values ('11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000001', (select id from app.roles where code = 'DIR'));
select is(pg_temp.run('44444444-4444-4444-8444-000000000001', 'select id from app.leads'), '4', 'a new membership restores access on the next query');

-- Expiry: a membership past its valid_to stops working, one not yet started has not begun.
update app.memberships set valid_from = now() - interval '2 days', valid_to = now() - interval '1 day'
  where staff_user_id = '44444444-4444-4444-8444-000000000001' and revoked_at is null;
select is(pg_temp.run('44444444-4444-4444-8444-000000000001', 'select id from app.leads'), '0', 'an expired membership gives no access');
update app.memberships set valid_from = now() + interval '1 day', valid_to = now() + interval '2 days'
  where staff_user_id = '44444444-4444-4444-8444-000000000001' and revoked_at is null;
select is(pg_temp.run('44444444-4444-4444-8444-000000000001', 'select id from app.leads'), '0', 'a membership that has not started gives no access');
update app.memberships set valid_from = now() - interval '1 day', valid_to = now() + interval '1 day'
  where staff_user_id = '44444444-4444-4444-8444-000000000001' and revoked_at is null;
select is(pg_temp.run('44444444-4444-4444-8444-000000000001', 'select id from app.leads'), '4', 'a membership inside its window gives access');

-- A suspended person loses everything while their membership rows stay.
update app.staff_users set status = 'suspended' where id = '44444444-4444-4444-8444-000000000001';
select is(pg_temp.run('44444444-4444-4444-8444-000000000001', 'select id from app.leads'), '0', 'a suspended staff member sees no leads');
update app.staff_users set status = 'active' where id = '44444444-4444-4444-8444-000000000001';
select is(pg_temp.run('44444444-4444-4444-8444-000000000001', 'select id from app.leads'), '4', 'reactivated: access is back on the next query');

-- A permission taken from a role takes effect on the next query too.
delete from app.role_permissions
  where role_id = (select id from app.roles where code = 'DIR') and permission_id = (select id from app.permissions where code = 'lead.read');
select is(pg_temp.run('44444444-4444-4444-8444-000000000001', 'select id from app.leads'), '0', 'lead.read removed from the role: no leads on the next query');
select is(pg_temp.run('44444444-4444-4444-8444-000000000001', 'select id from app.staff_users'), '1', 'the person can still read their own staff record');

select * from finish();
rollback;
