-- Memberships (blueprint 4.5 items 2 and 7, 7.33 Users and Roles; R1-M3 review follow-up 2).
--   A. A membership outside its window grants nothing, through every helper and the api surface: expired,
--      not started, revoked, and exactly at its end. Each membership is judged on its own.
--   B. No one grants themselves a role or changes their own membership, and the director role needs a
--      second approver who is neither the requester nor the person who receives it.
--   C. The grant record only moves forward and keeps what was asked for.
begin;
select plan(56);

-- Run one statement as one caller (role, user, aal). A select returns its row count, a write the rows it
-- touched, a refused statement 'error:<sqlstate>'. Nothing it does is kept.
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

-- What every helper says about one person right now, in one line.
create function pg_temp.sig(p_sub uuid) returns text
language plpgsql as $fn$
declare v_out text; v_msg text;
begin
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', p_sub, 'aal', 'aal2')::text, true);
  begin
    set local role app_owner;
    select format('wide=%s can=%s teams=%s progs=%s leads=%s roles=%s',
      app.can_wide('user.manage'),
      app.can('lead.read', app.lead_scope('77777777-7777-4777-8777-000000000001')),
      cardinality(app.my_teams()),
      cardinality(app.my_programmes('lead.read')),
      (select count(*) from app.leads),
      coalesce((select string_agg(x, ',' order by x) from jsonb_array_elements_text(api.whoami() -> 'roles') x), ''))
      into v_out;
    raise exception '__undo__';
  exception when others then
    get stacked diagnostics v_msg = message_text;
    if v_msg is distinct from '__undo__' then
      perform set_config('request.jwt.claims', '', true);
      return 'error:' || v_msg;
    end if;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v_out;
end
$fn$;

-- One college, one team, one programme, three leads.
insert into auth.users (id, email) values
  ('44444444-4444-4444-8444-000000000001', 'adm1@mem.invalid'),
  ('44444444-4444-4444-8444-000000000002', 'adm2@mem.invalid'),
  ('44444444-4444-4444-8444-000000000003', 'dir@mem.invalid'),
  ('44444444-4444-4444-8444-000000000004', 'target@mem.invalid'),
  ('44444444-4444-4444-8444-000000000005', 'window@mem.invalid');
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
insert into app.teams (id, tenant_id, name) values ('22222222-2222-4222-8222-000000000001', '11111111-1111-4111-8111-000000000001', 'Team A');
insert into app.programmes (id, tenant_id, name, level) values
  ('33333333-3333-4333-8333-000000000001', '11111111-1111-4111-8111-000000000001', 'BSc', 'UG'),
  ('33333333-3333-4333-8333-000000000002', '11111111-1111-4111-8111-000000000001', 'MSc', 'PG');
insert into app.staff_users (id, tenant_id, name) values
  ('44444444-4444-4444-8444-000000000001', '11111111-1111-4111-8111-000000000001', 'Admin One'),
  ('44444444-4444-4444-8444-000000000002', '11111111-1111-4111-8111-000000000001', 'Admin Two'),
  ('44444444-4444-4444-8444-000000000003', '11111111-1111-4111-8111-000000000001', 'Director'),
  ('44444444-4444-4444-8444-000000000004', '11111111-1111-4111-8111-000000000001', 'Target'),
  ('44444444-4444-4444-8444-000000000005', '11111111-1111-4111-8111-000000000001', 'Window');
insert into app.leads (id, tenant_id, enquiry_ref, team_id, stage, interested_programme_ids) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'NA-27-MEM001', '22222222-2222-4222-8222-000000000001', 'new', array['33333333-3333-4333-8333-000000000001']::uuid[]),
  ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000001', 'NA-27-MEM002', '22222222-2222-4222-8222-000000000001', 'contacted', array['33333333-3333-4333-8333-000000000001']::uuid[]),
  ('77777777-7777-4777-8777-000000000003', '11111111-1111-4111-8111-000000000001', 'NA-27-MEM003', null, 'new', array['33333333-3333-4333-8333-000000000002']::uuid[]);
-- Two administrators, a director, and a person with three memberships: administrator, team leader, tele-caller.
insert into app.memberships (id, tenant_id, staff_user_id, role_id, team_id, programme_ids, queue_stages)
select v.mid::uuid, '11111111-1111-4111-8111-000000000001', v.sid::uuid, (select id from app.roles where code = v.role), v.team::uuid, v.progs, v.stages
from (values
  ('88888888-8888-4888-8888-000000000001', '44444444-4444-4444-8444-000000000001', 'ADM', null, '{}'::uuid[], '{}'::text[]),
  ('88888888-8888-4888-8888-000000000002', '44444444-4444-4444-8444-000000000002', 'ADM', null, '{}', '{}'),
  ('88888888-8888-4888-8888-000000000003', '44444444-4444-4444-8444-000000000003', 'DIR', null, '{}', '{}'),
  ('88888888-8888-4888-8888-000000000011', '44444444-4444-4444-8444-000000000005', 'ADM', null, '{}', '{}'),
  ('88888888-8888-4888-8888-000000000012', '44444444-4444-4444-8444-000000000005', 'TL', '22222222-2222-4222-8222-000000000001', '{}', '{}'),
  ('88888888-8888-4888-8888-000000000013', '44444444-4444-4444-8444-000000000005', 'TC', '22222222-2222-4222-8222-000000000001', array['33333333-3333-4333-8333-000000000001']::uuid[], array['new'])
) as v(mid, sid, role, team, progs, stages);

-- A. Windows. The three memberships of 'Window' are moved together, then one at a time.
select is(pg_temp.sig('44444444-4444-4444-8444-000000000005'), 'wide=t can=t teams=1 progs=1 leads=3 roles=ADM,TC,TL', 'in window (open ended): every helper sees the three roles');
update app.memberships set valid_from = now() - interval '2 days', valid_to = now() + interval '1 hour' where staff_user_id = '44444444-4444-4444-8444-000000000005';
select is(pg_temp.sig('44444444-4444-4444-8444-000000000005'), 'wide=t can=t teams=1 progs=1 leads=3 roles=ADM,TC,TL', 'in window (ends in an hour): still granted');
update app.memberships set valid_from = now() where staff_user_id = '44444444-4444-4444-8444-000000000005';
select is(pg_temp.sig('44444444-4444-4444-8444-000000000005'), 'wide=t can=t teams=1 progs=1 leads=3 roles=ADM,TC,TL', 'starting this instant: granted');
update app.memberships set valid_from = now() - interval '2 days', valid_to = now() - interval '1 day' where staff_user_id = '44444444-4444-4444-8444-000000000005';
select is(pg_temp.sig('44444444-4444-4444-8444-000000000005'), 'wide=f can=f teams=0 progs=0 leads=0 roles=', 'expired yesterday: nothing granted anywhere');
update app.memberships set valid_from = now() - interval '2 days', valid_to = now() where staff_user_id = '44444444-4444-4444-8444-000000000005';
select is(pg_temp.sig('44444444-4444-4444-8444-000000000005'), 'wide=f can=f teams=0 progs=0 leads=0 roles=', 'ends exactly now: nothing granted (the end is exclusive)');
update app.memberships set valid_from = now() + interval '1 day', valid_to = now() + interval '2 days' where staff_user_id = '44444444-4444-4444-8444-000000000005';
select is(pg_temp.sig('44444444-4444-4444-8444-000000000005'), 'wide=f can=f teams=0 progs=0 leads=0 roles=', 'not started yet: nothing granted');
update app.memberships set valid_from = now() - interval '2 days', valid_to = null, revoked_at = now() where staff_user_id = '44444444-4444-4444-8444-000000000005';
select is(pg_temp.sig('44444444-4444-4444-8444-000000000005'), 'wide=f can=f teams=0 progs=0 leads=0 roles=', 'revoked: nothing granted');
-- Each membership on its own: only the administrator role has run out.
update app.memberships set revoked_at = null, valid_to = null where staff_user_id = '44444444-4444-4444-8444-000000000005';
update app.memberships set valid_to = now() - interval '1 minute' where id = '88888888-8888-4888-8888-000000000011';
select is(pg_temp.sig('44444444-4444-4444-8444-000000000005'), 'wide=f can=t teams=1 progs=1 leads=2 roles=TC,TL', 'only the administrator membership expired: the other two still grant');
update app.memberships set valid_to = null where id = '88888888-8888-4888-8888-000000000011';
update app.memberships set revoked_at = now() where id = '88888888-8888-4888-8888-000000000012';
select is(pg_temp.sig('44444444-4444-4444-8444-000000000005'), 'wide=t can=t teams=1 progs=1 leads=3 roles=ADM,TC', 'only the team leader membership revoked: the other two stay');
update app.memberships set valid_to = now() - interval '1 minute' where id = '88888888-8888-4888-8888-000000000011';
select is(pg_temp.sig('44444444-4444-4444-8444-000000000005'), 'wide=f can=t teams=1 progs=1 leads=1 roles=TC', 'administrator expired and team leader revoked: only the tele-caller queue is left');
update app.memberships set revoked_at = null where id = '88888888-8888-4888-8888-000000000012';
update app.memberships set valid_to = null where id = '88888888-8888-4888-8888-000000000011';
select is(pg_temp.sig('44444444-4444-4444-8444-000000000005'), 'wide=t can=t teams=1 progs=1 leads=3 roles=ADM,TC,TL', 'restored: granted again on the next query');
-- The api surface and the staff list stop showing the person's roles; they can still read their own row.
update app.memberships set valid_to = now() - interval '1 day' where staff_user_id = '44444444-4444-4444-8444-000000000005';
select is(pg_temp.run('authenticated', '44444444-4444-4444-8444-000000000005', 'aal2', 'select 1 from api.list_leads()'), '0', 'expired: api.list_leads is empty');
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000005', 'aal2', 'select id from app.staff_users'), '1', 'expired: the person still reads their own staff row, and no other');

-- B. Self-grant and the director role. Two administrators; the second one is the approver.
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000001', 'aal2', $$insert into app.memberships (tenant_id, staff_user_id, role_id) values ('11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000001', (select id from app.roles where code = 'DIR'))$$), 'error:42501', 'an administrator cannot give themselves the director role');
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000001', 'aal2', $$insert into app.memberships (tenant_id, staff_user_id, role_id) values ('11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000001', (select id from app.roles where code = 'CNS'))$$), 'error:42501', 'nor any other role');
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000001', 'aal2', $$update app.memberships set valid_to = null, updated_at = now() where staff_user_id = '44444444-4444-4444-8444-000000000001'$$), '0', 'nor change their own membership');
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000001', 'aal2', $$update app.memberships set revoked_at = now() where staff_user_id = '44444444-4444-4444-8444-000000000001'$$), '0', 'nor revoke it');
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000002', 'aal2', $$update app.memberships set updated_at = now() where staff_user_id = '44444444-4444-4444-8444-000000000001'$$), '1', 'but the other administrator can change it');
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000001', 'aal2', $$insert into app.memberships (tenant_id, staff_user_id, role_id) values ('11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000004', (select id from app.roles where code = 'CNS'))$$), '1', 'an administrator can give someone else a counsellor role');
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000001', 'aal1', $$insert into app.memberships (tenant_id, staff_user_id, role_id) values ('11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000004', (select id from app.roles where code = 'CNS'))$$), 'error:42501', 'not without the second factor');
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000001', 'aal2', $$insert into app.memberships (tenant_id, staff_user_id, role_id) values ('11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000004', (select id from app.roles where code = 'DIR'))$$), 'error:42501', 'the director role for someone else is refused without an approved grant');
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000001', 'aal2', $$update app.memberships set role_id = (select id from app.roles where code = 'DIR') where staff_user_id = '44444444-4444-4444-8444-000000000005' and role_id = (select id from app.roles where code = 'TL')$$), 'error:42501', 'a role cannot be switched to director by an update either');

-- A grant that someone else approved is what lets the director role in.
insert into app.membership_grants (id, tenant_id, target_staff_user_id, role_id, second_approval_required, requested_by, approved_by, status)
  values ('aaaaaaaa-aaaa-4aaa-8aaa-000000000001', '11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000004',
          (select id from app.roles where code = 'DIR'), true, '44444444-4444-4444-8444-000000000001', '44444444-4444-4444-8444-000000000002', 'approved');
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000001', 'aal2', $$insert into app.memberships (id, tenant_id, staff_user_id, role_id) values ('88888888-8888-4888-8888-000000000021', '11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000004', (select id from app.roles where code = 'DIR'))$$), '1', 'with a grant approved by the other administrator, the director role goes in');
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000001', 'aal2', $$insert into app.memberships (tenant_id, staff_user_id, role_id) values ('11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000005', (select id from app.roles where code = 'DIR'))$$), 'error:42501', 'the grant names one person: it does not open the director role for anyone else');
-- An approval that was only pencilled in on a still-pending request does not count.
insert into app.membership_grants (id, tenant_id, target_staff_user_id, role_id, second_approval_required, requested_by, approved_by, status)
  values ('aaaaaaaa-aaaa-4aaa-8aaa-000000000004', '11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000005',
          (select id from app.roles where code = 'DIR'), true, '44444444-4444-4444-8444-000000000001', '44444444-4444-4444-8444-000000000002', 'pending');
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000001', 'aal2', $$insert into app.memberships (tenant_id, staff_user_id, role_id) values ('11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000005', (select id from app.roles where code = 'DIR'))$$), 'error:42501', 'a request that is still pending opens nothing, even with an approver filled in');
delete from app.membership_grants where id = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000004';
-- Once applied to a membership, the same approval cannot be used again.
insert into app.memberships (id, tenant_id, staff_user_id, role_id) values ('88888888-8888-4888-8888-000000000021', '11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000004', (select id from app.roles where code = 'DIR'));
update app.membership_grants set status = 'applied', applied_membership_id = '88888888-8888-4888-8888-000000000021' where id = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001';
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000001', 'aal2', $$insert into app.memberships (tenant_id, staff_user_id, role_id) values ('11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000004', (select id from app.roles where code = 'DIR'))$$), 'error:42501', 'an applied grant is spent: a second director membership for the same person needs a new approval');
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000002', 'aal2', $$update app.memberships set revoked_at = now() where id = '88888888-8888-4888-8888-000000000021'$$), '1', 'the membership the grant produced can still be revoked by an administrator');
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000001', 'aal2', $$update app.memberships set valid_to = now() + interval '30 days' where id = '88888888-8888-4888-8888-000000000021'$$), '1', 'and edited, because the update names the same applied grant');

-- The bootstrap director (no grant behind the membership) can be revoked by an administrator, not restored or edited.
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000001', 'aal2', $$update app.memberships set revoked_at = now() where id = '88888888-8888-4888-8888-000000000003'$$), '1', 'a director who leaves is revoked by one administrator, no approver needed');
update app.memberships set revoked_at = now() where id = '88888888-8888-4888-8888-000000000003';
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000001', 'aal2', $$update app.memberships set revoked_at = null where id = '88888888-8888-4888-8888-000000000003'$$), 'error:42501', 'but a revoked director membership cannot be brought back without an approver');
update app.memberships set revoked_at = null where id = '88888888-8888-4888-8888-000000000003';
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000001', 'aal2', $$update app.memberships set valid_to = now() + interval '1 year' where id = '88888888-8888-4888-8888-000000000003'$$), 'error:42501', 'nor can a live director membership be extended without an approver');

-- The grant record itself.
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000001', 'aal2', $$insert into app.membership_grants (tenant_id, target_email, role_id, requested_by, status) values ('11111111-1111-4111-8111-000000000001', 'new@college.invalid', (select id from app.roles where code = 'CNS'), '44444444-4444-4444-8444-000000000001', 'approved')$$), '1', 'an administrator records a request in their own name');
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000001', 'aal2', $$insert into app.membership_grants (tenant_id, target_email, role_id, requested_by, status) values ('11111111-1111-4111-8111-000000000001', 'new@college.invalid', (select id from app.roles where code = 'CNS'), '44444444-4444-4444-8444-000000000002', 'approved')$$), 'error:42501', 'but not in another administrator''s name');
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000003', 'aal2', $$insert into app.membership_grants (tenant_id, target_email, role_id, requested_by, status) values ('11111111-1111-4111-8111-000000000001', 'new@college.invalid', (select id from app.roles where code = 'CNS'), '44444444-4444-4444-8444-000000000003', 'approved')$$), 'error:42501', 'the director holds no user.manage and records nothing');
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000001', 'aal2', $$insert into app.membership_grants (tenant_id, target_staff_user_id, role_id, requested_by) values ('11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000001', (select id from app.roles where code = 'CNS'), '44444444-4444-4444-8444-000000000001')$$), 'error:23514', 'a request for oneself breaks the table check');
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000001', 'aal2', $$insert into app.membership_grants (tenant_id, target_staff_user_id, role_id, second_approval_required, requested_by, approved_by, status) values ('11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000004', (select id from app.roles where code = 'DIR'), true, '44444444-4444-4444-8444-000000000001', '44444444-4444-4444-8444-000000000001', 'approved')$$), 'error:23514', 'the requester cannot approve their own request: the table check refuses it');
insert into app.membership_grants (id, tenant_id, target_staff_user_id, role_id, second_approval_required, requested_by, status)
  values ('aaaaaaaa-aaaa-4aaa-8aaa-000000000003', '11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000002', (select id from app.roles where code = 'DIR'), true, '44444444-4444-4444-8444-000000000001', 'pending');
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000002', 'aal2', $$update app.membership_grants set status = 'approved', approved_by = '44444444-4444-4444-8444-000000000002' where id = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000003'$$), 'error:23514', 'the person who would receive the role cannot approve it either');
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000001', 'aal2', $$insert into app.membership_grants (tenant_id, target_staff_user_id, role_id, second_approval_required, requested_by, status) values ('11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000004', (select id from app.roles where code = 'DIR'), true, '44444444-4444-4444-8444-000000000001', 'approved')$$), 'error:23514', 'a grant that needs a second approver is not approved without one');
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000001', 'aal2', $$insert into app.membership_grants (tenant_id, target_email, role_id, requested_by) values ('11111111-1111-4111-8111-000000000001', 'Mixed.Case@College.invalid', (select id from app.roles where code = 'CNS'), '44444444-4444-4444-8444-000000000001')$$), 'error:23514', 'an invited address is stored lower case');

-- C. The record only moves forward.
insert into app.membership_grants (id, tenant_id, target_email, role_id, requested_by, status)
  values ('aaaaaaaa-aaaa-4aaa-8aaa-000000000002', '11111111-1111-4111-8111-000000000001', 'later@college.invalid', (select id from app.roles where code = 'CNS'), '44444444-4444-4444-8444-000000000001', 'pending');
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000002', 'aal2', $$update app.membership_grants set status = 'applied' where id = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000002'$$), 'error:42501', 'pending cannot jump to applied');
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000002', 'aal2', $$update app.membership_grants set status = 'approved', approved_by = '44444444-4444-4444-8444-000000000002', decided_at = now() where id = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000002'$$), '1', 'pending can be approved, in the approver''s own name');
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000001', 'aal2', $$update app.membership_grants set approved_by = '44444444-4444-4444-8444-000000000002' where id = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000002'$$), 'error:42501', 'an approval cannot be attributed to someone else');
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000001', 'aal2', $$insert into app.membership_grants (tenant_id, target_staff_user_id, role_id, second_approval_required, requested_by, approved_by, status) values ('11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000005', (select id from app.roles where code = 'DIR'), true, '44444444-4444-4444-8444-000000000001', '44444444-4444-4444-8444-000000000002', 'approved')$$), 'error:42501', 'a request cannot be inserted already approved in another person''s name');
update app.membership_grants set status = 'cancelled' where id = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000002';
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000002', 'aal2', $$update app.membership_grants set status = 'approved' where id = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000002'$$), 'error:42501', 'a cancelled grant stays cancelled');
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000002', 'aal2', $$update app.membership_grants set role_id = (select id from app.roles where code = 'CNS') where id = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001'$$), 'error:42501', 'the role of a grant cannot be edited after the fact');
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000002', 'aal2', $$update app.membership_grants set requested_by = '44444444-4444-4444-8444-000000000002' where id = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001'$$), 'error:42501', 'nor the requester');
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000002', 'aal2', $$update app.membership_grants set second_approval_required = false where id = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001'$$), 'error:42501', 'nor the need for a second approver');
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000002', 'aal2', $$update app.membership_grants set target_email = 'else@college.invalid' where id = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000002'$$), 'error:42501', 'nor the invited address');
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000002', 'aal2', $$delete from app.membership_grants where id = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000002'$$), '0', 'no one deletes a grant');
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000004', 'aal2', 'select id from app.membership_grants'), '0', 'someone who is not an administrator sees no grant');
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000002', 'aal2', 'select id from app.membership_grants'), '3', 'an administrator at the second factor reads the grants');
select is(pg_temp.run('app_owner', '44444444-4444-4444-8444-000000000002', 'aal1', 'select id from app.membership_grants'), '0', 'the same administrator without the second factor reads none');
select is((select second_approval from app.roles where code = 'DIR'), true, 'the director role is flagged as needing a second approver');
select is((select count(*)::int from app.roles where second_approval), 1, 'and it is the only one');

-- Role changes are audit events: every write to a grant leaves an audit row (the triggers of 20261218300600).
select is((select count(*) from app.audit_log where table_name = 'membership_grants' and action = 'insert' and row_id = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000002'), 1::bigint, 'creating a grant writes an audit row');
select ok((select 'status' = any (fields) from app.audit_log where table_name = 'membership_grants' and action = 'update' and row_id = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000002' order by id desc limit 1), 'cancelling a grant writes an audit row that names the changed column');

select * from finish();
rollback;
