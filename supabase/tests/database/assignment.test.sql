-- R1-M8 assignment: rules are written by the administrator only; the job (service role) hands unassigned leads out by round robin
-- per rule priority, team and programme, and carries on where it stopped; a lead no rule takes waits; an owner is never set by
-- writing the table except by someone who holds lead.assign. Stages: seeded once, edited by id, the code never changes.
begin;
select plan(88);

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

-- A statement as one signed-in user on the table itself (the role api functions run as), undone. Returns the rows it touched, or its SQLSTATE.
create function pg_temp.raw(p_sub uuid, p_aal text, p_stmt text) returns text
language plpgsql as $fn$
declare v_n bigint; v_state text; v_msg text;
begin
  perform set_config('request.jwt.claims', jsonb_strip_nulls(jsonb_build_object('role', 'authenticated', 'sub', p_sub, 'aal', p_aal))::text, true);
  begin
    set local role app_owner;
    execute p_stmt;
    get diagnostics v_n = row_count;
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


-- A statement as the service role (a job with the service key). Nothing is undone.
create function pg_temp.svc(p_stmt text) returns text
language plpgsql as $fn$
declare v text; v_state text;
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  begin
    set local role service_role;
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

-- Who holds each unassigned lead, by short ref: "01=05" is lead 01 owned by staff 05.
create function pg_temp.owners() returns text
language sql as $fn$
  select coalesce(string_agg(right(l.enquiry_ref, 2) || '=' || coalesce(right(l.owner_id::text, 2), '--'), ',' order by l.enquiry_ref), 'none')
  from app.leads l where l.enquiry_ref like 'NA-27-AS%'
$fn$;

-- ---- the rules: who may write them, and what a bad one does -------------------------------------------------------------------
select is(pg_temp.val('44444444-4444-4444-8444-000000000004', 'aal2', $$select (api.save_assignment_rule(null, 'Mine', '22222222-2222-4222-8222-000000000001', '{}'::uuid[], 10, true))->>'code'$$), 'not_permitted', 'a team leader cannot write assignment rules');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal1', $$select (api.save_assignment_rule(null, 'Mine', '22222222-2222-4222-8222-000000000001', '{}'::uuid[], 10, true))->>'code'$$), 'not_permitted', 'nor the administrator without a second factor');
select is((select count(*) from app.audit_log where action = 'access_denied' and detail ->> 'kind' = 'setup'), 2::bigint, 'both are in the audit log');
select is((select count(*) from app.assignment_rules), 0::bigint, 'so no rule exists yet');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.save_assignment_rule(null, 'Computing intake', '22222222-2222-4222-8222-000000000001', array['33333333-3333-4333-8333-000000000001']::uuid[], 10, true))->>'saved'$$), 'true', 'the administrator writes a rule: programme 1 goes to team A');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.save_assignment_rule(null, 'Data team', '22222222-2222-4222-8222-000000000002', array['33333333-3333-4333-8333-000000000002']::uuid[], 20, true))->>'saved'$$), 'true', 'and one for programme 2 to team B');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.save_assignment_rule(null, 'Everything else', '22222222-2222-4222-8222-000000000001', '{}'::uuid[], 100, true))->>'saved'$$), 'true', 'and a catch-all for team A, last');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.save_assignment_rule(null, 'Nowhere', gen_random_uuid(), '{}'::uuid[], 5, true))->>'code'$$), 'bad_team', 'a rule for a team that does not exist is refused');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.save_assignment_rule(gen_random_uuid(), 'Ghost', '22222222-2222-4222-8222-000000000001', '{}'::uuid[], 5, true))->>'code'$$), 'not_found', 'nor an edit of a rule that does not exist');
select is((select count(*) from app.assignment_rules), 3::bigint, 'three rules stand');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select string_agg(name || ':' || priority || ':' || members, ',' order by priority) from api.list_assignment_rules()$$), 'Computing intake:10:2,Data team:20:1,Everything else:100:2', 'the setup page lists them in order with the number of people each can hand leads to');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.save_assignment_rule(null, 'Strays', '22222222-2222-4222-8222-000000000002', array[gen_random_uuid()]::uuid[], 30, false))->>'saved'$$), 'true', 'a rule that names a programme the college does not have is saved');
select is((select cardinality(programme_ids)::text from app.assignment_rules where name = 'Strays'), '0', 'but without that programme (and, being off, it takes nothing)');
select is(pg_temp.val('44444444-4444-4444-8444-000000000004', 'aal2', format($$select (api.delete_assignment_rule(%L))->>'code'$$, (select id from app.assignment_rules where name = 'Strays'))), 'not_permitted', 'a team leader cannot delete a rule');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', format($$select (api.delete_assignment_rule(%L))->>'deleted'$$, (select id from app.assignment_rules where name = 'Strays'))), 'true', 'the administrator can');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.delete_assignment_rule(gen_random_uuid()))->>'deleted'$$), 'false', 'a rule that is not there is not deleted');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select count(*) from api.list_assignment_rules()$$), '3', 'any staff member can read the rules');
select is(pg_temp.val('55555555-5555-4555-8555-000000000001', null, $$select count(*) from api.list_assignment_rules()$$), '0', 'an applicant cannot');

-- ---- the job: round robin by team and programme --------------------------------------------------------------------------------
-- Team A counsellors are 05 and 06, ordered by id; team B has 10. Leads 01 to 04 want programme 1, 05 and 06 programme 2, 07 has no
-- programme, 08 wants both (the first rule wins), 09 is already owned, 10 was merged, 11 is deleted.
insert into app.leads (id, tenant_id, enquiry_ref, first_name, phone_masked, owner_id, team_id, stage, interested_programme_ids, dob_declared, created_at, duplicate_of, deleted_at) values
  ('99999999-9999-4999-8999-000000000001', '11111111-1111-4111-8111-000000000001', 'NA-27-AS0001', 'One', '98xxxxxx01', null, null, 'new', array['33333333-3333-4333-8333-000000000001']::uuid[], '2001-01-01', now() - interval '10 hours', null, null),
  ('99999999-9999-4999-8999-000000000002', '11111111-1111-4111-8111-000000000001', 'NA-27-AS0002', 'Two', '98xxxxxx02', null, null, 'new', array['33333333-3333-4333-8333-000000000001']::uuid[], '2001-01-01', now() - interval '9 hours', null, null),
  ('99999999-9999-4999-8999-000000000003', '11111111-1111-4111-8111-000000000001', 'NA-27-AS0003', 'Three', '98xxxxxx03', null, null, 'new', array['33333333-3333-4333-8333-000000000001']::uuid[], '2001-01-01', now() - interval '8 hours', null, null),
  ('99999999-9999-4999-8999-000000000004', '11111111-1111-4111-8111-000000000001', 'NA-27-AS0004', 'Four', '98xxxxxx04', null, null, 'new', array['33333333-3333-4333-8333-000000000001']::uuid[], '2001-01-01', now() - interval '7 hours', null, null),
  ('99999999-9999-4999-8999-000000000005', '11111111-1111-4111-8111-000000000001', 'NA-27-AS0005', 'Five', '98xxxxxx05', null, null, 'new', array['33333333-3333-4333-8333-000000000002']::uuid[], '2001-01-01', now() - interval '6 hours', null, null),
  ('99999999-9999-4999-8999-000000000006', '11111111-1111-4111-8111-000000000001', 'NA-27-AS0006', 'Six', '98xxxxxx06', null, null, 'new', array['33333333-3333-4333-8333-000000000002']::uuid[], '2001-01-01', now() - interval '5 hours', null, null),
  ('99999999-9999-4999-8999-000000000007', '11111111-1111-4111-8111-000000000001', 'NA-27-AS0007', 'Seven', '98xxxxxx07', null, null, 'new', '{}'::uuid[], '2001-01-01', now() - interval '4 hours', null, null),
  ('99999999-9999-4999-8999-000000000008', '11111111-1111-4111-8111-000000000001', 'NA-27-AS0008', 'Eight', '98xxxxxx08', null, null, 'new', array['33333333-3333-4333-8333-000000000001', '33333333-3333-4333-8333-000000000002']::uuid[], '2001-01-01', now() - interval '3 hours', null, null),
  ('99999999-9999-4999-8999-000000000009', '11111111-1111-4111-8111-000000000001', 'NA-27-AS0009', 'Nine', '98xxxxxx09', '44444444-4444-4444-8444-000000000010', '22222222-2222-4222-8222-000000000002', 'new', array['33333333-3333-4333-8333-000000000001']::uuid[], '2001-01-01', now() - interval '2 hours', null, null),
  ('99999999-9999-4999-8999-000000000010', '11111111-1111-4111-8111-000000000001', 'NA-27-AS0010', 'Ten', '98xxxxxx10', null, null, 'new', array['33333333-3333-4333-8333-000000000001']::uuid[], '2001-01-01', now() - interval '1 hour', '99999999-9999-4999-8999-000000000009', null),
  ('99999999-9999-4999-8999-000000000011', '11111111-1111-4111-8111-000000000001', 'NA-27-AS0011', 'Eleven', '98xxxxxx11', null, null, 'new', array['33333333-3333-4333-8333-000000000001']::uuid[], '2001-01-01', now() - interval '30 minutes', null, now());

select is(pg_temp.svc($$select api.svc_run_assignment()::text$$), '8', 'one run gives eight leads an owner: not the owned one, the merged one or the deleted one');
select is(pg_temp.owners(), '01=05,02=06,03=05,04=06,05=10,06=10,07=05,08=05,09=10,10=--,11=--', 'programme 1 alternates between the two counsellors of team A in order of arrival (lead 8, which wants both programmes, took the first rule that matched), programme 2 goes to team B, the catch-all takes the rest');
select is((select string_agg(distinct right(team_id::text, 1), ',') from app.leads where enquiry_ref in ('NA-27-AS0001', 'NA-27-AS0007', 'NA-27-AS0008')), '1', 'each took the team of its rule');
select is((select right(team_id::text, 1) from app.leads where enquiry_ref = 'NA-27-AS0005'), '2', 'programme 2 went to team B');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select string_agg(name || '=' || assigned, ',' order by priority) from api.list_assignment_rules()$$), 'Computing intake=5,Data team=2,Everything else=1', 'the rules count what they handed out (5 and 1 for team A, 2 for team B)');
select is((select count(*) from app.interactions where kind = 'assignment' and actor_kind = 'system'), 8::bigint, 'each assignment is on the timeline, in the name of the system');
select is((select count(*) from app.interactions where kind = 'assignment' and actor_id is not null), 0::bigint, 'and in the name of no person');
select is(pg_temp.svc($$select api.svc_run_assignment()::text$$), '0', 'a second run finds nothing to do');
select is(pg_temp.owners(), '01=05,02=06,03=05,04=06,05=10,06=10,07=05,08=05,09=10,10=--,11=--', 'and moves nobody');

-- The rotation carries on where it stopped: it does not start again at the first person.
insert into app.leads (id, tenant_id, enquiry_ref, first_name, phone_masked, owner_id, team_id, stage, interested_programme_ids, dob_declared, created_at) values
  ('99999999-9999-4999-8999-000000000012', '11111111-1111-4111-8111-000000000001', 'NA-27-AS0012', 'Twelve', '98xxxxxx12', null, null, 'new', array['33333333-3333-4333-8333-000000000001']::uuid[], '2001-01-01', now()),
  ('99999999-9999-4999-8999-000000000013', '11111111-1111-4111-8111-000000000001', 'NA-27-AS0013', 'Thirteen', '98xxxxxx13', null, null, 'new', array['33333333-3333-4333-8333-000000000001']::uuid[], '2001-01-01', now());
select is(pg_temp.svc($$select api.svc_run_assignment()::text$$), '2', 'two more arrive and are assigned');
select is(pg_temp.owners(), '01=05,02=06,03=05,04=06,05=10,06=10,07=05,08=05,09=10,10=--,11=--,12=06,13=05', 'the next two go to 06 and 05: the rotation had stopped after five leads (the fifth went to 05)');
select is(pg_temp.svc($$select api.svc_run_assignment(1)::text$$), '0', 'a limit of one with nothing waiting does nothing');
insert into app.leads (id, tenant_id, enquiry_ref, first_name, phone_masked, owner_id, team_id, stage, interested_programme_ids, dob_declared, created_at) values
  ('99999999-9999-4999-8999-000000000014', '11111111-1111-4111-8111-000000000001', 'NA-27-AS0014', 'Fourteen', '98xxxxxx14', null, null, 'new', array['33333333-3333-4333-8333-000000000001']::uuid[], '2001-01-01', now()),
  ('99999999-9999-4999-8999-000000000015', '11111111-1111-4111-8111-000000000001', 'NA-27-AS0015', 'Fifteen', '98xxxxxx15', null, null, 'new', array['33333333-3333-4333-8333-000000000001']::uuid[], '2001-01-01', now());
select is(pg_temp.svc($$select api.svc_run_assignment(1)::text$$), '1', 'a limit of one assigns one lead (the oldest) and leaves the next for the next run');
select is((select right(owner_id::text, 2) from app.leads where enquiry_ref = 'NA-27-AS0014'), '06', 'which went to the next person in line');
select is((select count(*) from app.leads where enquiry_ref = 'NA-27-AS0015' and owner_id is null), 1::bigint, 'and the other still waits');
select is(pg_temp.svc($$select api.svc_run_assignment()::text$$), '1', 'the next run takes it');

-- A team with nobody to hand a lead to: the lead waits, and the next rule gets a go.
update app.memberships set revoked_at = now() where staff_user_id = '44444444-4444-4444-8444-000000000010';
insert into app.leads (id, tenant_id, enquiry_ref, first_name, phone_masked, owner_id, team_id, stage, interested_programme_ids, dob_declared, created_at) values
  ('99999999-9999-4999-8999-000000000016', '11111111-1111-4111-8111-000000000001', 'NA-27-AS0016', 'Sixteen', '98xxxxxx16', null, null, 'new', array['33333333-3333-4333-8333-000000000002']::uuid[], '2001-01-01', now());
select is(pg_temp.svc($$select api.svc_run_assignment()::text$$), '1', 'with team B empty, a programme 2 lead falls to the catch-all');
select is((select right(team_id::text, 1) from app.leads where enquiry_ref = 'NA-27-AS0016'), '1', 'in team A');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select string_agg(name || ':' || members, ',' order by priority) from api.list_assignment_rules()$$), 'Computing intake:2,Data team:0,Everything else:2', 'and the setup page says the team has no one');
update app.assignment_rules set active = false where name = 'Everything else';
insert into app.leads (id, tenant_id, enquiry_ref, first_name, phone_masked, owner_id, team_id, stage, interested_programme_ids, dob_declared, created_at) values
  ('99999999-9999-4999-8999-000000000017', '11111111-1111-4111-8111-000000000001', 'NA-27-AS0017', 'Seventeen', '98xxxxxx17', null, null, 'new', array['33333333-3333-4333-8333-000000000002']::uuid[], '2001-01-01', now());
select is(pg_temp.svc($$select api.svc_run_assignment()::text$$), '0', 'with the catch-all off too, it waits with no owner');
select is((select count(*) from app.leads where enquiry_ref = 'NA-27-AS0017' and owner_id is null), 1::bigint, 'and says so on the Leads page, as unassigned');

-- ---- who can run the job -------------------------------------------------------------------------------------------------------
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select api.svc_run_assignment()::text$$), 'error:42501', 'the director cannot run the job from a page');
select is(pg_temp.val('44444444-4444-4444-8444-000000000004', 'aal2', $$select api.svc_run_assignment()::text$$), 'error:42501', 'nor a team leader');
select is(pg_temp.val(null, null, $$select api.svc_run_assignment()::text$$), 'error:42501', 'nor a visitor with no sign-in');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select app.assign_unassigned()::text$$), 'error:42501', 'and the function behind it is out of reach of every client role');

-- ---- an owner is never set by writing the table, whoever writes ------------------------------------------------------------------
-- Lead 17 has no team (no rule took it), so only the director sees it. Lead 18 waits in team A.
insert into app.leads (id, tenant_id, enquiry_ref, first_name, phone_masked, owner_id, team_id, stage, interested_programme_ids, dob_declared, created_at) values
  ('99999999-9999-4999-8999-000000000018', '11111111-1111-4111-8111-000000000001', 'NA-27-AS0018', 'Eighteen', '98xxxxxx18', null, '22222222-2222-4222-8222-000000000001', 'new', '{}'::uuid[], '2001-01-01', now());
select is(pg_temp.raw('44444444-4444-4444-8444-000000000005', 'aal2', $$update app.leads set owner_id = '44444444-4444-4444-8444-000000000005' where enquiry_ref = 'NA-27-AS0018'$$), '0', 'a counsellor cannot see a waiting lead, so cannot claim it by writing the table');
select is(pg_temp.raw('44444444-4444-4444-8444-000000000004', 'aal2', $$update app.leads set owner_id = '44444444-4444-4444-8444-000000000005' where enquiry_ref = 'NA-27-AS0018'$$), '1', 'but a team leader can hand it to someone, which is the assign right');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select count(*) from api.search_leads('{"quick":"unassigned"}'::jsonb, 100, 0)$$), '0', 'a counsellor sees no unassigned lead');
select is(pg_temp.val('44444444-4444-4444-8444-000000000004', 'aal2', $$select string_agg(enquiry_ref, ',') from api.search_leads('{"quick":"unassigned"}'::jsonb, 100, 0)$$), 'NA-27-AS0018', 'a team leader sees the one that waits in their team, and not lead 17, which has no team');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select string_agg(enquiry_ref, ',' order by enquiry_ref) from api.search_leads('{"quick":"unassigned"}'::jsonb, 100, 0)$$), 'NA-27-AS0017,NA-27-AS0018', 'the director sees both, and can assign either');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', format($$select (api.assign_leads(array[%L]::uuid[], '44444444-4444-4444-8444-000000000006'))->>'assigned'$$, (select id from app.leads where enquiry_ref = 'NA-27-AS0017'))), '1', 'the director assigns it to a counsellor of team A');
select is((select right(team_id::text, 1) from app.leads where enquiry_ref = 'NA-27-AS0017'), '1', 'and the lead takes the team of its new owner');

-- ---- a lead added by a person goes through the same rules --------------------------------------------------------------------
update app.assignment_rules set active = true where name = 'Everything else';
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.create_lead('99999999-9999-4999-8999-000000000020', 'Walk In', null, '2000-01-01', decode('c0de', 'hex'), 'bidx-as-20', '98xxxxxx20', null, null, null, null, null, array['33333333-3333-4333-8333-000000000001']::uuid[], 'walk-in', true))->>'created'$$), 'true', 'the director adds a walk-in for programme 1');
select is((select right(owner_id::text, 2) || '|' || right(team_id::text, 1) from app.leads where id = '99999999-9999-4999-8999-000000000020'), '06|1', 'the rules gave it to the next counsellor of team A in the rotation (06: the last one went to 05)');
select is((select count(*) from app.interactions where lead_id = '99999999-9999-4999-8999-000000000020' and kind = 'assignment' and actor_kind = 'system'), 1::bigint, 'and the timeline says the system assigned it');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.create_lead('99999999-9999-4999-8999-000000000021', 'Own', null, '2000-01-01', decode('c0df', 'hex'), 'bidx-as-21', '98xxxxxx21', null, null, null, null, null, array['33333333-3333-4333-8333-000000000002']::uuid[], 'walk-in', true))->>'created'$$), 'true', 'a counsellor adds a lead of their own');
select is((select right(owner_id::text, 2) || '|' || right(team_id::text, 1) from app.leads where id = '99999999-9999-4999-8999-000000000021'), '05|1', 'it is theirs, in their team, and does not enter the rotation');

-- ---- stages: the setup page ------------------------------------------------------------------------------------------------------
select is(pg_temp.val('44444444-4444-4444-8444-000000000004', 'aal2', $$select (api.seed_default_stages())->>'code'$$), 'not_permitted', 'a team leader cannot seed the stages');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal1', $$select (api.seed_default_stages())->>'code'$$), 'not_permitted', 'nor the administrator without a second factor');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.seed_default_stages())->>'seeded'$$), 'true', 'the administrator seeds the four defaults');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.seed_default_stages())->>'code'$$), 'already_has_stages', 'once, never over a college''s own stages');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select string_agg(code, ',' order by position) from api.list_stages()$$), 'new,contacted,qualified,lost', 'every staff member reads them in order');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.save_stage(null, 'visit', 'Campus visit', 'कैंपस दौरा', 25, 'open', '[]'::jsonb, true))->>'code'$$), 'not_permitted', 'a counsellor cannot write one');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.save_stage(null, 'visit', 'Campus visit', 'कैंपस दौरा', 25, 'open', '[]'::jsonb, true))->>'saved'$$), 'true', 'the administrator adds a stage between two others');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select string_agg(code, ',' order by position) from api.list_stages()$$), 'new,contacted,visit,qualified,lost', 'and it sits there');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.save_stage(null, 'Bad Code', 'x', 'x', 1, 'open', '[]'::jsonb, true))$$), 'error:23514', 'a code with capitals or spaces is refused by the table');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.save_stage(null, 'visit', 'Again', 'x', 1, 'open', '[]'::jsonb, true))$$), 'error:23505', 'and so is a code that is taken');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.save_stage(null, 'odd', 'Odd', 'विषम', 1, 'sideways', '[]'::jsonb, true))$$), 'error:23514', 'and a kind that is not open, qualified or closed');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.save_stage(null, 'odd', 'Odd', 'विषम', 1, 'open', '[{"code":"BAD","name_en":"x","name_hi":"y"}]'::jsonb, true))->>'code'$$), 'bad_sub_reason', 'a sub-reason needs a lowercase code and a name in both languages');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.save_stage(null, 'odd', 'Odd', 'विषम', 1, 'open', '[{"code":"x1","name_en":"x","name_hi":""}]'::jsonb, true))->>'code'$$), 'bad_sub_reason', 'including the Hindi one');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', format($$select (api.save_stage(%L, 'renamed', 'Visit done', 'दौरा हुआ', 25, 'open', '[{"code":"booked","name_en":"Booked","name_hi":"बुक"}]'::jsonb, true))->>'saved'$$, (select id from app.stages where code = 'visit'))), 'true', 'a stage is edited by its id');
select is((select name_en || '|' || jsonb_array_length(sub_reasons)::text from app.stages where code = 'visit'), 'Visit done|1', 'its name and sub-reasons changed');
select is((select count(*) from app.stages where code = 'renamed'), 0::bigint, 'but its code did not: leads hold it');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.save_stage(gen_random_uuid(), 'x', 'X', 'X', 1, 'open', '[]'::jsonb, true))->>'code'$$), 'not_found', 'an id that does not exist is not found');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', format($$select (api.save_stage(%L, 'visit', 'Visit done', 'दौरा हुआ', 25, 'open', '[]'::jsonb, false))->>'saved'$$, (select id from app.stages where code = 'visit'))), 'true', 'a stage can be switched off');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select string_agg(code, ',' order by position) from api.list_stages() where active$$), 'new,contacted,qualified,lost', 'and then is not offered (the setup page still lists it, marked off)');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', format($$select (api.change_stage(array[%L]::uuid[], 'visit', null))->>'code'$$, (select id from app.leads where enquiry_ref = 'NA-27-AS0001'))), 'unknown_stage', 'a lead cannot be moved into a stage that is off');
select is((select count(*) from app.audit_log where table_name = 'stages' and action = 'insert'), 5::bigint, 'the four defaults and the new stage are in the audit log');
select is((select count(*) from app.audit_log where table_name = 'assignment_rules' and action = 'insert'), 4::bigint, 'every rule written is in the audit log');
select is((select count(*) from app.audit_log where table_name = 'assignment_rules' and action = 'delete'), 1::bigint, 'and the delete');
select is((select count(*) from app.audit_log where table_name = 'assignment_rules' and action = 'update' and 'next_index' = any (fields) and actor_kind = 'system'), 7::bigint, 'and each turn of the job''s rotation, in the name of the system');
select is((select count(*) from app.audit_log where table_name = 'assignment_rules' and action = 'update' and 'next_index' = any (fields) and actor_kind = 'user'), 1::bigint, 'and the one the director''s walk-in made, in theirs');

-- A run can be limited to the leads it is told about; nobody else's lead is touched.
insert into app.leads (id, tenant_id, enquiry_ref, first_name, phone_masked, owner_id, team_id, stage, interested_programme_ids, dob_declared, created_at) values
  ('99999999-9999-4999-8999-000000000091', '11111111-1111-4111-8111-000000000001', 'NA-27-AS0091', 'Nineteen', '98xxxxxx91', null, null, 'new', array['33333333-3333-4333-8333-000000000001']::uuid[], '2001-01-01', now()),
  ('99999999-9999-4999-8999-000000000092', '11111111-1111-4111-8111-000000000001', 'NA-27-AS0092', 'Twenty', '98xxxxxx92', null, null, 'new', array['33333333-3333-4333-8333-000000000001']::uuid[], '2001-01-01', now());
select is(pg_temp.svc($$select api.svc_run_assignment(5000, array['99999999-9999-4999-8999-000000000091']::uuid[])::text$$), '1', 'a run limited to one lead assigns that one');
select is((select count(*) from app.leads where enquiry_ref = 'NA-27-AS0092' and owner_id is null), 1::bigint, 'and leaves the other waiting');
select is(pg_temp.svc($$select api.svc_run_assignment()::text$$), '2', 'the next full run takes it, and lead 18, which waited in team A with no programme and now meets the catch-all');
select is((select count(*) from app.leads where enquiry_ref = 'NA-27-AS0092' and owner_id is not null), 1::bigint, 'so the lead the limited run left is no longer waiting');

-- R2-M5: no lead stage may carry one of the two statuses a scrutiny queue holds, or that queue would reach the enquiries in it.
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.save_stage(null, 'fee_paid', 'Fee paid', 'शुल्क जमा', 26, 'open', '[]'::jsonb, true))->>'code'$$), 'reserved_code', 'a new stage cannot be called fee_paid');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.save_stage(null, 'under_scrutiny', 'Checking', 'जाँच', 27, 'open', '[]'::jsonb, true))->>'code'$$), 'reserved_code', 'nor under_scrutiny');
select is((select count(*) from app.stages where code in ('fee_paid', 'under_scrutiny')), 0::bigint, 'and nothing was written');
insert into app.stages (tenant_id, code, name_en, name_hi, position, kind, sub_reasons) values ('11111111-1111-4111-8111-000000000001', 'fee_paid', 'Old', 'पुराना', 90, 'open', '[]');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', format($$select (api.save_stage(%L, 'fee_paid', 'Old renamed', 'पुराना', 90, 'open', '[]'::jsonb, true))->>'saved'$$, (select id from app.stages where code = 'fee_paid'))), 'true', 'a stage that already has such a code is left as it is, and can still be edited');

select * from finish();
rollback;
