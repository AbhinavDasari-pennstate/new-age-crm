-- A soft-deleted person has no access (R1-M3 review follow-up 3). The identity helpers used to check
-- status only, so a staff row with deleted_at set and status still 'active' kept every permission.
-- Every helper, the policies on the identity tables and the api surface must agree: deleted means
-- nobody. A live control with the same roles runs beside each deleted case, so a blanket deny cannot
-- pass, and un-deleting the same row brings access back, so deleted_at is the only difference.
begin;
select plan(33);

-- A scalar expression as one caller (role, user, aal); the result as text, or 'error:<sqlstate>'.
create function pg_temp.val(p_role text, p_sub uuid, p_aal text, p_expr text) returns text
language plpgsql as $fn$
declare v_out text; v_state text; v_msg text;
begin
  perform set_config('request.jwt.claims', jsonb_strip_nulls(jsonb_build_object('role', 'authenticated', 'sub', p_sub, 'aal', p_aal))::text, true);
  begin
    execute format('set local role %I', p_role);
    execute 'select (' || p_expr || ')::text' into v_out;
    raise exception '__undo__';
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
    if v_msg is distinct from '__undo__' then
      perform set_config('request.jwt.claims', '', true);
      return 'error:' || v_state;
    end if;
  end;
  perform set_config('request.jwt.claims', '', true);
  return coalesce(v_out, 'NULL');
end
$fn$;

-- One college, one team, one programme, three leads. Two staff members with the same four
-- memberships (director, administrator, team leader, tele-caller): one live, one soft-deleted.
-- Two applicants linked to the same lead: one live, one soft-deleted.
insert into auth.users (id, email) values
  ('44444444-4444-4444-8444-000000000001', 'live@sd.invalid'),
  ('44444444-4444-4444-8444-000000000002', 'gone@sd.invalid'),
  ('55555555-5555-4555-8555-000000000001', 'apl-live@sd.invalid'),
  ('55555555-5555-4555-8555-000000000002', 'apl-gone@sd.invalid');
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id, parent_path_signoff_ref) values (true, '11111111-1111-4111-8111-000000000001', 'fixture');
insert into app.teams (id, tenant_id, name) values ('22222222-2222-4222-8222-000000000001', '11111111-1111-4111-8111-000000000001', 'Team A');
insert into app.programmes (id, tenant_id, name, level) values ('33333333-3333-4333-8333-000000000001', '11111111-1111-4111-8111-000000000001', 'BSc', 'UG');
insert into app.staff_users (id, tenant_id, name, status, deleted_at) values
  ('44444444-4444-4444-8444-000000000001', '11111111-1111-4111-8111-000000000001', 'Live', 'active', null),
  ('44444444-4444-4444-8444-000000000002', '11111111-1111-4111-8111-000000000001', 'Gone', 'active', now());
insert into app.memberships (tenant_id, staff_user_id, role_id, team_id, programme_ids, queue_stages)
  select '11111111-1111-4111-8111-000000000001', s.id, r.id,
         case when r.code = 'TL' then '22222222-2222-4222-8222-000000000001'::uuid end,
         case when r.code = 'TC' then array['33333333-3333-4333-8333-000000000001']::uuid[] else '{}'::uuid[] end,
         case when r.code = 'TC' then array['new'] else '{}'::text[] end
  from (values ('44444444-4444-4444-8444-000000000001'::uuid), ('44444444-4444-4444-8444-000000000002'::uuid)) s(id)
  cross join app.roles r where r.code in ('DIR', 'ADM', 'TL', 'TC');
insert into app.leads (id, tenant_id, enquiry_ref, team_id, stage, interested_programme_ids) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'NA-27-SD0001', '22222222-2222-4222-8222-000000000001', 'new', array['33333333-3333-4333-8333-000000000001']::uuid[]),
  ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000001', 'NA-27-SD0002', '22222222-2222-4222-8222-000000000001', 'new', array['33333333-3333-4333-8333-000000000001']::uuid[]),
  ('77777777-7777-4777-8777-000000000003', '11111111-1111-4111-8111-000000000001', 'NA-27-SD0003', null, 'new', '{}'::uuid[]);
-- The second holder is a parent (a parent link belongs to a parent account, R1-M7), verified, then soft-deleted.
insert into app.account_holders (id, tenant_id, kind, deleted_at, interim_ref, interim_verified_at) values
  ('55555555-5555-4555-8555-000000000001', '11111111-1111-4111-8111-000000000001', 'self', null, null, null),
  ('55555555-5555-4555-8555-000000000002', '11111111-1111-4111-8111-000000000001', 'parent', null, 'fixture', now());
insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view) values
  ('11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000001', '77777777-7777-4777-8777-000000000001', 'self', true, true),
  ('11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000002', '77777777-7777-4777-8777-000000000001', 'parent', false, true);

-- The parent account is deleted after it was linked (a parent link needs a live verified parent account).
update app.account_holders set deleted_at = now() where id = '55555555-5555-4555-8555-000000000002';

-- Staff: the live person is the control.
select is(pg_temp.val('app_owner', '44444444-4444-4444-8444-000000000001', 'aal2', 'app.is_staff()'), 'true', 'live staff: is_staff');
select is(pg_temp.val('app_owner', '44444444-4444-4444-8444-000000000002', 'aal2', 'app.is_staff()'), 'false', 'soft-deleted staff (status still active): not staff');
select is(pg_temp.val('app_owner', '44444444-4444-4444-8444-000000000001', 'aal2', 'app.can_wide(''user.manage'')'), 'true', 'live staff: can_wide user.manage');
select is(pg_temp.val('app_owner', '44444444-4444-4444-8444-000000000002', 'aal2', 'app.can_wide(''user.manage'')'), 'false', 'soft-deleted staff: no wide permission');
select is(pg_temp.val('app_owner', '44444444-4444-4444-8444-000000000001', 'aal2', 'app.can(''lead.read'', app.lead_scope(''77777777-7777-4777-8777-000000000001''))'), 'true', 'live staff: can lead.read');
select is(pg_temp.val('app_owner', '44444444-4444-4444-8444-000000000002', 'aal2', 'app.can(''lead.read'', app.lead_scope(''77777777-7777-4777-8777-000000000001''))'), 'false', 'soft-deleted staff: cannot lead.read');
select is(pg_temp.val('app_owner', '44444444-4444-4444-8444-000000000001', 'aal2', 'cardinality(app.my_teams())'), '1', 'live staff: one team');
select is(pg_temp.val('app_owner', '44444444-4444-4444-8444-000000000002', 'aal2', 'cardinality(app.my_teams())'), '0', 'soft-deleted staff: no teams');
select is(pg_temp.val('app_owner', '44444444-4444-4444-8444-000000000001', 'aal2', 'cardinality(app.my_programmes(''lead.read''))'), '1', 'live staff: one programme in their queue');
select is(pg_temp.val('app_owner', '44444444-4444-4444-8444-000000000002', 'aal2', 'cardinality(app.my_programmes(''lead.read''))'), '0', 'soft-deleted staff: no programmes');
select is(pg_temp.val('app_owner', '44444444-4444-4444-8444-000000000001', 'aal2', '(select count(*) from app.leads)'), '3', 'live director: sees the leads');
select is(pg_temp.val('app_owner', '44444444-4444-4444-8444-000000000002', 'aal2', '(select count(*) from app.leads)'), '0', 'soft-deleted director: sees no lead');
select is(pg_temp.val('app_owner', '44444444-4444-4444-8444-000000000002', 'aal2', '(select count(*) from app.staff_users)'), '0', 'soft-deleted staff: cannot read even their own staff row');
select is(pg_temp.val('app_owner', '44444444-4444-4444-8444-000000000001', 'aal2', '(select count(*) from app.staff_users)'), '2', 'live administrator: reads the staff rows');
select is(pg_temp.val('authenticated', '44444444-4444-4444-8444-000000000001', 'aal2', 'api.whoami() ->> ''kind'''), 'staff', 'live staff: whoami says staff');
select is(pg_temp.val('authenticated', '44444444-4444-4444-8444-000000000002', 'aal2', 'api.whoami() ->> ''kind'''), 'none', 'soft-deleted staff: whoami says none');
select is(pg_temp.val('authenticated', '44444444-4444-4444-8444-000000000001', 'aal2', '(select count(*) from api.list_leads())'), '3', 'live staff: api.list_leads returns the leads');
select is(pg_temp.val('authenticated', '44444444-4444-4444-8444-000000000002', 'aal2', '(select count(*) from api.list_leads())'), '0', 'soft-deleted staff: api.list_leads returns nothing');

-- Account holders.
select is(pg_temp.val('app_owner', '55555555-5555-4555-8555-000000000001', null, 'app.is_holder()'), 'true', 'live applicant: is_holder');
select is(pg_temp.val('app_owner', '55555555-5555-4555-8555-000000000002', null, 'app.is_holder()'), 'false', 'soft-deleted applicant: not a holder');
select is(pg_temp.val('app_owner', '55555555-5555-4555-8555-000000000001', null, 'app.can_wide(''ai.ask'')'), 'true', 'live applicant: holds a wide permission');
select is(pg_temp.val('app_owner', '55555555-5555-4555-8555-000000000002', null, 'app.can_wide(''ai.ask'')'), 'false', 'soft-deleted applicant: holds no wide permission');
select is(pg_temp.val('app_owner', '55555555-5555-4555-8555-000000000001', null, '(select count(*) from app.leads)'), '1', 'live applicant: sees the linked lead');
select is(pg_temp.val('app_owner', '55555555-5555-4555-8555-000000000002', null, '(select count(*) from app.leads)'), '0', 'soft-deleted applicant: sees no lead');
select is(pg_temp.val('app_owner', '55555555-5555-4555-8555-000000000001', null, '(select count(*) from app.account_holders)'), '1', 'live applicant: reads their own holder row');
select is(pg_temp.val('app_owner', '55555555-5555-4555-8555-000000000002', null, '(select count(*) from app.account_holders)'), '0', 'soft-deleted applicant: cannot read their own holder row');
select is(pg_temp.val('authenticated', '55555555-5555-4555-8555-000000000001', null, 'api.whoami() ->> ''kind'''), 'account_holder', 'live applicant: whoami says account_holder');
select is(pg_temp.val('authenticated', '55555555-5555-4555-8555-000000000002', null, 'api.whoami() ->> ''kind'''), 'none', 'soft-deleted applicant: whoami says none');
select is(pg_temp.val('authenticated', '55555555-5555-4555-8555-000000000002', null, '(select count(*) from api.list_leads())'), '0', 'soft-deleted applicant: api.list_leads returns nothing');

-- Un-deleting is the only change needed to bring access back.
update app.staff_users set deleted_at = null where id = '44444444-4444-4444-8444-000000000002';
select is(pg_temp.val('app_owner', '44444444-4444-4444-8444-000000000002', 'aal2', '(select count(*) from app.leads)'), '3', 'staff un-deleted: the leads are back on the next query');
select is(pg_temp.val('authenticated', '44444444-4444-4444-8444-000000000002', 'aal2', 'api.whoami() ->> ''kind'''), 'staff', 'staff un-deleted: whoami says staff again');
update app.account_holders set deleted_at = null where id = '55555555-5555-4555-8555-000000000002';
select is(pg_temp.val('app_owner', '55555555-5555-4555-8555-000000000002', null, '(select count(*) from app.leads)'), '1', 'applicant un-deleted: the lead is back on the next query');
-- Deleting again closes it again, with no other change.
update app.staff_users set deleted_at = now() where id = '44444444-4444-4444-8444-000000000002';
select is(pg_temp.val('app_owner', '44444444-4444-4444-8444-000000000002', 'aal2', '(select count(*) from app.leads)'), '0', 'staff deleted again: no leads');

select * from finish();
rollback;
