-- R1-M8: the read policies on leads and tasks no longer call app.can() per row. They read the caller's grants once per statement
-- (app.lead_grants_for) and test each row with a pure function (app.grants_allow). This file proves the two agree: for every
-- permission, with and without limited grants, for every kind of grant (A, T, O, Q with two memberships, G, L, Y) and for people
-- with no access at all (revoked, expired, deleted, suspended, an account holder who was deleted), over every lead of a fixture
-- that includes a merged lead. It also pins what each of them sees, so that "the same as app.can()" is not the same wrong answer,
-- and that the page header's counts and the follow-up badge still add up.
begin;
select plan(44);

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

-- As the migration role, with the caller's claims: how often the two answers differ over every permission, lead and limited setting
-- (leads), and over every lead's history (tasks). Then how many leads the caller may read.
create function pg_temp.diff(p_sub uuid) returns text
language plpgsql as $fn$
declare v_bad bigint; v_bad_tasks bigint; v_read bigint; v_wider bigint;
begin
  perform set_config('request.jwt.claims', jsonb_strip_nulls(jsonb_build_object('role', 'authenticated', 'sub', p_sub, 'aal', 'aal2'))::text, true);
  select count(*) filter (where x.a is distinct from x.b) into v_bad
  from (
    select coalesce(app.can(p.code, app.lead_row_scope(l.id, l.owner_id, l.team_id, l.stage, l.interested_programme_ids), v.al), false) as a,
           coalesce(app.grants_allow(g.g, l.id, l.owner_id, l.team_id, l.stage, l.interested_programme_ids), false) as b
    from app.permissions p
    cross join (values (false), (true)) as v(al)
    cross join lateral (select app.lead_grants_for(p.code, v.al) as g) g
    cross join app.leads l
  ) x;
  -- Compare the policy sets with the original checks for every principal, including merged subjects.
  select count(*) filter (where coalesce(app.lead_grants_allow(g.g, l.id), false) is distinct from coalesce(app.can('lead.edit', app.history_scope(l.id)), false)
    or (l.id in (select h.subject_id from app.editable_history(false) h)) is distinct from coalesce(app.lead_grants_allow(g.g, l.id), false)
    or (l.id in (select h.subject_id from app.editable_history(true) h)) is distinct from coalesce(app.can('lead.edit', app.history_scope(l.id)), false)) into v_bad_tasks
  from (select app.lead_grants_for('lead.edit') as g) g cross join app.leads l;
  select count(*) filter (where app.grants_allow(g.g, l.id, l.owner_id, l.team_id, l.stage, l.interested_programme_ids)) into v_read
  from (select app.lead_grants_for('lead.read') as g) g cross join app.leads l;
  -- A permission to edit never reaches a lead the permission to read does not (the overdue badge relies on it).
  select count(*) filter (where coalesce(app.can('lead.edit', app.lead_row_scope(l.id, l.owner_id, l.team_id, l.stage, l.interested_programme_ids)), false)
                            and not coalesce(app.can('lead.read', app.lead_row_scope(l.id, l.owner_id, l.team_id, l.stage, l.interested_programme_ids)), false)) into v_wider
  from app.leads l;
  perform set_config('request.jwt.claims', '', true);
  return format('leads differ %s, tasks differ %s, edit beyond read %s, reads %s', v_bad, v_bad_tasks, v_wider, v_read);
end
$fn$;

insert into auth.users (id, email)
select ('44444444-4444-4444-8444-0000000000' || lpad(n::text, 2, '0'))::uuid, 'staff' || n || '@grants.invalid' from generate_series(1, 14) n;
insert into auth.users (id, email) values
  ('55555555-5555-4555-8555-000000000001', 'h1@grants.invalid'), ('55555555-5555-4555-8555-000000000002', 'h2@grants.invalid'), ('55555555-5555-4555-8555-000000000003', 'h3@grants.invalid');
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
insert into app.programmes (id, tenant_id, name, level) values
  ('33333333-3333-4333-8333-000000000001', '11111111-1111-4111-8111-000000000001', 'BSc Computing', 'UG'),
  ('33333333-3333-4333-8333-000000000002', '11111111-1111-4111-8111-000000000001', 'MSc Data', 'PG');
insert into app.teams (id, tenant_id, name) values
  ('22222222-2222-4222-8222-000000000001', '11111111-1111-4111-8111-000000000001', 'Team A'),
  ('22222222-2222-4222-8222-000000000002', '11111111-1111-4111-8111-000000000001', 'Team B');
-- 01 director, 02 team A leader, 03 counsellor, 04 tele-caller (new, programme 1), 05 tele-caller with two queues (contacted and
-- programme 2; lost and programme 1), 06 a programme-group role, 07 counsellor in team A and team leader of team B, 08 revoked,
-- 09 expired, 10 soft-deleted, 11 suspended, 12 leadership viewer, 13 administrator, 14 DPO.
insert into app.staff_users (id, tenant_id, name, status, deleted_at)
select ('44444444-4444-4444-8444-0000000000' || lpad(n::text, 2, '0'))::uuid, '11111111-1111-4111-8111-000000000001', 'Staff ' || n,
       case when n = 11 then 'suspended' else 'active' end, case when n = 10 then now() else null end
from generate_series(1, 14) n;
insert into app.roles (code, name, kind) values ('ZG', 'Programme group', 'staff');
insert into app.role_permissions (role_id, permission_id, scope)
select (select id from app.roles where code = 'ZG'), (select id from app.permissions where code = c.code), c.scope
from (values ('lead.read', 'G'), ('lead.edit', 'G'), ('lead.create', 'S')) as c(code, scope);
insert into app.memberships (tenant_id, staff_user_id, role_id, team_id, programme_ids, queue_stages, valid_from, valid_to, revoked_at)
select '11111111-1111-4111-8111-000000000001', v.sid::uuid, (select id from app.roles where code = v.role), v.team::uuid, v.progs, v.stages, v.vfrom, v.vto, v.revoked
from (values
  ('44444444-4444-4444-8444-000000000001', 'DIR', null, '{}'::uuid[], '{}'::text[], now(), null::timestamptz, null::timestamptz),
  ('44444444-4444-4444-8444-000000000002', 'TL', '22222222-2222-4222-8222-000000000001', '{}', '{}', now(), null, null),
  ('44444444-4444-4444-8444-000000000003', 'CNS', '22222222-2222-4222-8222-000000000001', '{}', '{}', now(), null, null),
  ('44444444-4444-4444-8444-000000000004', 'TC', '22222222-2222-4222-8222-000000000001', array['33333333-3333-4333-8333-000000000001']::uuid[], array['new'], now(), null, null),
  ('44444444-4444-4444-8444-000000000005', 'TC', '22222222-2222-4222-8222-000000000001', array['33333333-3333-4333-8333-000000000002']::uuid[], array['contacted'], now(), null, null),
  ('44444444-4444-4444-8444-000000000005', 'TC', '22222222-2222-4222-8222-000000000001', array['33333333-3333-4333-8333-000000000001']::uuid[], array['lost'], now(), null, null),
  ('44444444-4444-4444-8444-000000000006', 'ZG', null, array['33333333-3333-4333-8333-000000000001']::uuid[], '{}', now(), null, null),
  ('44444444-4444-4444-8444-000000000007', 'CNS', '22222222-2222-4222-8222-000000000001', '{}', '{}', now(), null, null),
  ('44444444-4444-4444-8444-000000000007', 'TL', '22222222-2222-4222-8222-000000000002', '{}', '{}', now(), null, null),
  ('44444444-4444-4444-8444-000000000008', 'CNS', '22222222-2222-4222-8222-000000000001', '{}', '{}', now() - interval '2 days', null, now() - interval '1 day'),
  ('44444444-4444-4444-8444-000000000009', 'CNS', '22222222-2222-4222-8222-000000000001', '{}', '{}', now() - interval '2 days', now() - interval '1 day', null),
  ('44444444-4444-4444-8444-000000000010', 'CNS', '22222222-2222-4222-8222-000000000001', '{}', '{}', now(), null, null),
  ('44444444-4444-4444-8444-000000000011', 'CNS', '22222222-2222-4222-8222-000000000001', '{}', '{}', now(), null, null),
  ('44444444-4444-4444-8444-000000000012', 'LDR', null, '{}', '{}', now(), null, null),
  ('44444444-4444-4444-8444-000000000013', 'ADM', null, '{}', '{}', now(), null, null),
  ('44444444-4444-4444-8444-000000000014', 'DPO', null, '{}', '{}', now(), null, null)
) as v(sid, role, team, progs, stages, vfrom, vto, revoked);
insert into app.account_holders (id, tenant_id, kind, deleted_at) values
  ('55555555-5555-4555-8555-000000000001', '11111111-1111-4111-8111-000000000001', 'self', null),
  ('55555555-5555-4555-8555-000000000002', '11111111-1111-4111-8111-000000000001', 'parent', null),
  ('55555555-5555-4555-8555-000000000003', '11111111-1111-4111-8111-000000000001', 'self', now());

-- Ten leads. 1: counsellor 03's, team A, new, programme 1. 2: no owner, team A, new, both programmes. 3: 07's, team B, contacted,
-- programme 2. 4: no owner, team B, lost for five days, programme 2. 5: 03's, team A, contacted, no programme. 6: no owner, no
-- team, new, programme 1. 7: merged into 1. 8: the team leader's own, team A, lost, programme 1. 9: no owner, team A, contacted, programme 1
-- (it matches neither queue of tele-caller 05: contacted needs programme 2, programme 1 needs lost).
insert into app.leads (id, tenant_id, enquiry_ref, first_name, phone_masked, phone_bidx, owner_id, team_id, stage, interested_programme_ids, dob_declared, created_at, last_activity_at, duplicate_of)
select ('77777777-7777-4777-8777-00000000000' || v.n)::uuid, '11111111-1111-4111-8111-000000000001', 'NA-27-GR000' || v.n, 'Lead ' || v.n, '98xxxxxx0' || v.n, 'ph-gr-' || v.n,
       v.owner::uuid, v.team::uuid, v.stage, v.progs, '2001-01-01', now() - interval '6 days', v.active, v.dup::uuid
from (values
  (1, '44444444-4444-4444-8444-000000000003', '22222222-2222-4222-8222-000000000001', 'new', array['33333333-3333-4333-8333-000000000001']::uuid[], now() - interval '3 days', null),
  (2, null, '22222222-2222-4222-8222-000000000001', 'new', array['33333333-3333-4333-8333-000000000001', '33333333-3333-4333-8333-000000000002']::uuid[], now(), null),
  (3, '44444444-4444-4444-8444-000000000007', '22222222-2222-4222-8222-000000000002', 'contacted', array['33333333-3333-4333-8333-000000000002']::uuid[], now(), null),
  (4, null, '22222222-2222-4222-8222-000000000002', 'lost', array['33333333-3333-4333-8333-000000000002']::uuid[], now() - interval '5 days', null),
  (5, '44444444-4444-4444-8444-000000000003', '22222222-2222-4222-8222-000000000001', 'contacted', '{}'::uuid[], now(), null),
  (6, null, null, 'new', array['33333333-3333-4333-8333-000000000001']::uuid[], now(), null),
  (7, null, '22222222-2222-4222-8222-000000000001', 'new', array['33333333-3333-4333-8333-000000000001']::uuid[], now(), '77777777-7777-4777-8777-000000000001'),
  (8, '44444444-4444-4444-8444-000000000002', '22222222-2222-4222-8222-000000000001', 'lost', array['33333333-3333-4333-8333-000000000001']::uuid[], now(), null),
  (9, null, '22222222-2222-4222-8222-000000000001', 'contacted', array['33333333-3333-4333-8333-000000000001']::uuid[], now(), null)
) as v(n, owner, team, stage, progs, active, dup);
-- 10: deleted, nobody's. Its follow-up must not count anywhere.
insert into app.leads (id, tenant_id, enquiry_ref, first_name, phone_masked, phone_bidx, stage, dob_declared, created_at, deleted_at)
values ('77777777-7777-4777-8777-000000000010', '11111111-1111-4111-8111-000000000001', 'NA-27-GR0010', 'Lead 10', '98xxxxxx10', 'ph-gr-10', 'new', '2001-01-01', now() - interval '6 days', now());
-- This file is about what a link lets an account READ, not about how a link is made, so it seeds links the product's own rules (R1-M7:
-- app.links_rules) would refuse: a parent link on an adult profile, and a self account holding a parent link, and a profile with a link
-- but no owner (app.links_one_owner). Both rules are switched off for the insert only and back on straight after.
alter table app.account_profile_links disable trigger links_rules, disable trigger links_one_owner;
insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view) values
  ('11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000001', '77777777-7777-4777-8777-000000000001', 'self', true, true),
  ('11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000001', '77777777-7777-4777-8777-000000000005', 'parent', false, false),
  ('11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000002', '77777777-7777-4777-8777-000000000003', 'parent', true, true),
  ('11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000003', '77777777-7777-4777-8777-000000000001', 'parent', false, true);
alter table app.account_profile_links enable trigger links_rules, enable trigger links_one_owner;
-- Follow-ups: overdue on 1, on 7 (which lives under 1), on 3 and on 4; one open and not yet due on 5; one overdue on the deleted lead 10.
insert into app.tasks (tenant_id, lead_id, due_at) values
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', now() - interval '1 day'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000007', now() - interval '2 days'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000003', now() - interval '1 day'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000004', now() - interval '3 days'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000005', now() + interval '2 days'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000010', now() - interval '4 days');
select is(pg_temp.val('44444444-4444-4444-8444-000000000013', 'aal2', $$select (api.seed_default_stages())->>'seeded'$$), 'true', 'the administrator seeds the standard stages (lost is a closed one)');

-- ---- the two agree, and each sees what it should -------------------------------------------------------------------------
select is(pg_temp.diff('44444444-4444-4444-8444-000000000001'), 'leads differ 0, tasks differ 0, edit beyond read 0, reads 10', 'director (scope A): the same answers, all ten rows, the merged and the deleted lead included (a policy does not look at deleted_at; the api functions do)');
select is(pg_temp.diff('44444444-4444-4444-8444-000000000002'), 'leads differ 0, tasks differ 0, edit beyond read 0, reads 6', 'team leader (scope T): the same answers, the team''s six');
select is(pg_temp.diff('44444444-4444-4444-8444-000000000003'), 'leads differ 0, tasks differ 0, edit beyond read 0, reads 2', 'counsellor (scope O): the same answers, their own two');
select is(pg_temp.diff('44444444-4444-4444-8444-000000000004'), 'leads differ 0, tasks differ 0, edit beyond read 0, reads 4', 'tele-caller (scope Q): the same answers, the queue of new leads for programme 1');
select is(pg_temp.diff('44444444-4444-4444-8444-000000000005'), 'leads differ 0, tasks differ 0, edit beyond read 0, reads 2', 'tele-caller with two queues: the same answers, each queue by itself (not stages of one with programmes of the other)');
select is(pg_temp.diff('44444444-4444-4444-8444-000000000006'), 'leads differ 0, tasks differ 0, edit beyond read 0, reads 0', 'programme group (scope G): the same answers, no lead (4.2: a programme set is over applications)');
select is(pg_temp.diff('44444444-4444-4444-8444-000000000007'), 'leads differ 0, tasks differ 0, edit beyond read 0, reads 2', 'two memberships (own leads in team A, leader of team B): the same answers, the union');
select is(pg_temp.diff('44444444-4444-4444-8444-000000000008'), 'leads differ 0, tasks differ 0, edit beyond read 0, reads 0', 'a revoked membership: the same answers, nothing');
select is(pg_temp.diff('44444444-4444-4444-8444-000000000009'), 'leads differ 0, tasks differ 0, edit beyond read 0, reads 0', 'an expired membership: the same answers, nothing');
select is(pg_temp.diff('44444444-4444-4444-8444-000000000010'), 'leads differ 0, tasks differ 0, edit beyond read 0, reads 0', 'a soft-deleted staff member: the same answers, nothing');
select is(pg_temp.diff('44444444-4444-4444-8444-000000000011'), 'leads differ 0, tasks differ 0, edit beyond read 0, reads 0', 'a suspended staff member: the same answers, nothing');
select is(pg_temp.diff('44444444-4444-4444-8444-000000000012'), 'leads differ 0, tasks differ 0, edit beyond read 0, reads 0', 'a leadership viewer: the same answers, no rows');
select is(pg_temp.diff('44444444-4444-4444-8444-000000000013'), 'leads differ 0, tasks differ 0, edit beyond read 0, reads 10', 'administrator: the same answers, all ten rows');
select is(pg_temp.diff('44444444-4444-4444-8444-000000000014'), 'leads differ 0, tasks differ 0, edit beyond read 0, reads 10', 'DPO: the same answers, all ten rows');
select is(pg_temp.diff('55555555-5555-4555-8555-000000000001'), 'leads differ 0, tasks differ 0, edit beyond read 0, reads 1', 'account holder (scope L): the same answers, the one profile they may view, not the one they may not');
select is(pg_temp.diff('55555555-5555-4555-8555-000000000002'), 'leads differ 0, tasks differ 0, edit beyond read 0, reads 1', 'a parent: the same answers, the linked child');
select is(pg_temp.diff('55555555-5555-4555-8555-000000000003'), 'leads differ 0, tasks differ 0, edit beyond read 0, reads 0', 'a deleted account holder: the same answers, nothing');
select is(pg_temp.diff('66666666-6666-4666-8666-000000000001'), 'leads differ 0, tasks differ 0, edit beyond read 0, reads 0', 'someone with no profile at all: the same answers, nothing');
select is(pg_temp.diff(null), 'leads differ 0, tasks differ 0, edit beyond read 0, reads 0', 'nobody signed in: the same answers, nothing');

-- ---- through the policies, as a signed-in caller ---------------------------------------------------------------------------
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select count(*) from api.search_leads('{}'::jsonb, 50, 0, 'recent', false)$$), '8', 'the director''s list: eight leads (the merged one is not a lead of its own)');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select count(*) from api.search_leads('{}'::jsonb, 50, 0, 'recent', false)$$), '5', 'the team leader''s list: the team''s, less the merged one');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select count(*) from api.search_leads('{}'::jsonb, 50, 0, 'recent', false)$$), '2', 'a counsellor''s list: their two');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select string_agg(enquiry_ref, ',' order by enquiry_ref) from api.search_leads('{}'::jsonb, 50, 0, 'recent', false)$$), 'NA-27-GR0003,NA-27-GR0008', 'the tele-caller with two queues: lead 3 (contacted, programme 2) and lead 8 (lost, programme 1), not lead 9');
select is(pg_temp.val('44444444-4444-4444-8444-000000000006', 'aal2', $$select count(*) from api.search_leads('{}'::jsonb, 50, 0, 'recent', false)$$), '0', 'the programme group lists no lead, not even one interested in its programme');
select is(pg_temp.val('44444444-4444-4444-8444-000000000008', 'aal2', $$select count(*) from api.search_leads('{}'::jsonb, 50, 0, 'recent', false)$$), '0', 'a revoked membership lists nothing');
select is(pg_temp.val('55555555-5555-4555-8555-000000000001', null, $$select count(*) from api.search_leads('{}'::jsonb, 50, 0, 'recent', false)$$), '0', 'an account holder lists nothing through the staff list');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select count(*) from api.search_leads('{}'::jsonb, 50, 0, 'recent', true)$$), '8', 'with the total asked for, the same page');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select total from api.search_leads('{}'::jsonb, 1, 0, 'recent', false)$$), '-1', 'and with no total asked for, minus one, not a count');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select total from api.search_leads('{}'::jsonb, 1, 0, 'recent', true)$$), '8', 'against eight when it is');

-- ---- the counts over the page, and the badge -----------------------------------------------------------------------------------
-- Director: eight leads. Quiet for 24 hours: 1 (three days), 4 (five days, but lost is closed, so no), 5, 6... no: last activity of 2, 3, 5,
-- 6, 8, 9 is now. So untouched is lead 1 only. Overdue follow-ups sit on leads 1, 3 and 4 (the one on the merged lead 7 is lead 1's). No owner: 2, 4, 6, 9.
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.lead_counts('{}'::jsonb))::text$$), '{"in_view": 8, "overdue": 3, "untouched": 1, "unassigned": 4}', 'the director''s four counts: a closed-stage lead is not untouched, and a merged lead is not counted');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (api.lead_counts('{}'::jsonb))::text$$), '{"in_view": 2, "overdue": 1, "untouched": 1, "unassigned": 0}', 'a counsellor''s: their two leads, one overdue, one untouched');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.lead_counts('{"quick":"overdue"}'::jsonb))->>'in_view'$$), '1', 'the overdue quick filter still finds the leads with an overdue follow-up (team A: lead 1)');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.lead_counts('{"quick":"untouched"}'::jsonb))->>'in_view'$$), '1', 'the untouched quick filter agrees with the count');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select api.overdue_follow_ups()$$), '4', 'the badge counts every overdue follow-up the director can see on a live lead: four, the merged lead''s included and the deleted lead''s not');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.follow_up_summary())->>'overdue'$$), '4', 'and it is the number the Follow-ups page shows');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select api.overdue_follow_ups()$$), '2', 'a counsellor''s badge: lead 1 and the merged lead 7 under it');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select (api.follow_up_summary())->>'overdue'$$), '2', 'the same as their Follow-ups page');
select is(pg_temp.val('44444444-4444-4444-8444-000000000007', 'aal2', $$select api.overdue_follow_ups()$$), '2', 'the double membership: lead 3 and lead 4 (team B)');
select is(pg_temp.val('44444444-4444-4444-8444-000000000008', 'aal2', $$select api.overdue_follow_ups()$$), '0', 'a revoked membership: none');
select is(pg_temp.val('44444444-4444-4444-8444-000000000008', 'aal1', $$select api.overdue_follow_ups()$$), '0', 'and without a second factor: none');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal1', $$select api.overdue_follow_ups()$$), '0', 'a counsellor without a second factor sees no follow-ups, as before (the tasks policy asks for it)');
select is(pg_temp.val('55555555-5555-4555-8555-000000000001', null, $$select (api.overdue_follow_ups() is null)::text$$), 'true', 'an account holder gets nothing, not a count');
select is(pg_temp.val(null, null, $$select api.overdue_follow_ups()$$), 'error:42501', 'a call with no sign-in is refused');

select * from finish();
rollback;
