-- R1-M8, the Leads list (blueprint 7.6): who sees which rows, what a row carries, what a filter can and cannot do.
-- The list is api.search_leads, a security definer function owned by app_owner, so it runs under the caller's policies:
-- a counsellor gets their own leads, a team leader the team's, the director every lead, a leadership viewer none, and the
-- administrator every lead with masked contact data only.
begin;
select plan(80);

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

select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.seed_default_stages())->>'seeded'$$), 'true', 'the administrator seeds the standard stages');

-- Six leads. 1 and 2 are team A counsellors', 3 is team B's, 4 has no owner (team A), 5 is the team A leader's own, 6 is a
-- stage the tele-caller's queue does not hold. 1 and 4 have been quiet for three days; 2 has an overdue follow-up.
insert into app.leads (id, tenant_id, enquiry_ref, first_name, last_name, phone_masked, email_masked, phone_bidx, email_bidx, owner_id, team_id, stage, interested_programme_ids, dob_declared, source, state, city, created_at, last_activity_at) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'NA-27-LS0001', 'Asha', 'Rao', '98xxxxxx01', 'a***@g***.com', 'ph-1', 'em-1', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', array['33333333-3333-4333-8333-000000000001']::uuid[], '2001-01-01', 'walk-in', 'Karnataka', 'Mysuru', now() - interval '3 days', now() - interval '3 days'),
  ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000001', 'NA-27-LS0002', 'Bhavna', 'Iyer', '98xxxxxx02', 'b***@g***.com', 'ph-2', 'em-2', '44444444-4444-4444-8444-000000000006', '22222222-2222-4222-8222-000000000001', 'new', array['33333333-3333-4333-8333-000000000001']::uuid[], '2002-02-02', 'website', 'Kerala', 'Kochi', now() - interval '2 hours', now() - interval '2 hours'),
  ('77777777-7777-4777-8777-000000000003', '11111111-1111-4111-8111-000000000001', 'NA-27-LS0003', 'Chirag', 'Shah', '99xxxxxx03', 'c***@g***.com', 'ph-3', null, '44444444-4444-4444-8444-000000000010', '22222222-2222-4222-8222-000000000002', 'new', array['33333333-3333-4333-8333-000000000002']::uuid[], '2003-03-03', 'website', 'Gujarat', 'Surat', now() - interval '1 day', now() - interval '1 day'),
  ('77777777-7777-4777-8777-000000000004', '11111111-1111-4111-8111-000000000001', 'NA-27-LS0004', 'Deepa', 'Nair', '97xxxxxx04', null, 'ph-4', null, null, '22222222-2222-4222-8222-000000000001', 'new', array['33333333-3333-4333-8333-000000000001']::uuid[], '2004-04-04', 'website', 'Kerala', 'Kochi', now() - interval '3 days', null),
  ('77777777-7777-4777-8777-000000000005', '11111111-1111-4111-8111-000000000001', 'NA-27-LS0005', 'Esha', 'Gupta', '96xxxxxx05', null, 'ph-5', null, '44444444-4444-4444-8444-000000000004', '22222222-2222-4222-8222-000000000001', 'contacted', array['33333333-3333-4333-8333-000000000001', '33333333-3333-4333-8333-000000000002']::uuid[], '2000-05-05', 'walk-in', 'Delhi', 'Delhi', now() - interval '1 hour', now() - interval '1 hour'),
  ('77777777-7777-4777-8777-000000000006', '11111111-1111-4111-8111-000000000001', 'NA-27-LS0006', 'Farhan', 'Khan', '95xxxxxx06', null, 'ph-6', null, '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'lost', array['33333333-3333-4333-8333-000000000002']::uuid[], '1999-06-06', 'website', 'Karnataka', 'Mysuru', now() - interval '9 days', now() - interval '9 days');
insert into app.lead_contact (lead_id, tenant_id, phone_enc) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', decode('a1b2c3d4e5f60718', 'hex'));
insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view)
  values ('11111111-1111-4111-8111-000000000001', '55555555-5555-4555-8555-000000000001', '77777777-7777-4777-8777-000000000001', 'self', true, true);
insert into app.tasks (tenant_id, lead_id, due_at, assignee_id) values
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000002', now() - interval '1 day', '44444444-4444-4444-8444-000000000006'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', now() + interval '2 days', '44444444-4444-4444-8444-000000000005');

-- ---- who sees which rows -------------------------------------------------------------------------------------------------
select is(pg_temp.refs('44444444-4444-4444-8444-000000000005', 'aal2'), 'NA-27-LS0001,NA-27-LS0006', 'a counsellor gets their own leads');
select is(pg_temp.refs('44444444-4444-4444-8444-000000000006', 'aal2'), 'NA-27-LS0002', 'another counsellor gets only theirs');
select is(pg_temp.refs('44444444-4444-4444-8444-000000000010', 'aal2'), 'NA-27-LS0003', 'a counsellor of team B gets team B''s lead and none of team A''s');
select is(pg_temp.refs('44444444-4444-4444-8444-000000000004', 'aal2'), 'NA-27-LS0001,NA-27-LS0002,NA-27-LS0004,NA-27-LS0005,NA-27-LS0006', 'a team leader gets the team''s leads, the unassigned one of the team included');
select is(pg_temp.refs('44444444-4444-4444-8444-000000000009', 'aal2'), 'NA-27-LS0003', 'the other team''s leader gets that team''s lead');
select is(pg_temp.refs('44444444-4444-4444-8444-000000000001', 'aal2'), 'NA-27-LS0001,NA-27-LS0002,NA-27-LS0003,NA-27-LS0004,NA-27-LS0005,NA-27-LS0006', 'the director gets every lead');
select is(pg_temp.refs('44444444-4444-4444-8444-000000000002', 'aal2'), 'NA-27-LS0001,NA-27-LS0002,NA-27-LS0003,NA-27-LS0004,NA-27-LS0005,NA-27-LS0006', 'the administrator gets every lead');
select is(pg_temp.refs('44444444-4444-4444-8444-000000000003', 'aal2'), 'NA-27-LS0001,NA-27-LS0002,NA-27-LS0003,NA-27-LS0004,NA-27-LS0005,NA-27-LS0006', 'the DPO gets every lead');
select is(pg_temp.refs('44444444-4444-4444-8444-000000000008', 'aal2'), 'none', 'a leadership viewer gets no rows (aggregates only)');
select is(pg_temp.refs('44444444-4444-4444-8444-000000000007', 'aal2'), 'NA-27-LS0001,NA-27-LS0002,NA-27-LS0004', 'a tele-caller gets the queue: stage new, programme 1');
select is(pg_temp.refs('55555555-5555-4555-8555-000000000001', null), 'none', 'an applicant reads their own lead through the portal, never through the staff list');
select is(pg_temp.val(null, null, $$select count(*) from api.search_leads()$$), 'error:42501', 'a request with no sign-in cannot call the list');

-- The administrator sees masked contact data only: the list and the record carry a masked phone, and the contact is not readable.
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select phone_masked || '|' || coalesce(email_masked, '-') from api.search_leads('{"q":"asha"}'::jsonb, 10, 0)$$), '98xxxxxx01|a***@g***.com', 'the administrator''s row carries the masked phone and email');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select (api.get_lead('77777777-7777-4777-8777-000000000001'))->>'can_see_contact'$$), 'false', 'and the record says it may not show the contact');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select granted::text || ':' || code from api.read_contact('phone', '77777777-7777-4777-8777-000000000001')$$), 'false:no_access', 'and the everyday contact read refuses the administrator');
select is(
  pg_get_function_result('api.search_leads(jsonb, integer, integer, text, boolean)'::regprocedure),
  'TABLE(id uuid, enquiry_ref text, first_name text, last_name text, phone_masked text, email_masked text, state text, city text, source text, campaign text, stage text, sub_reason text, owner_id uuid, owner_name text, team_id uuid, programme_ids uuid[], verified boolean, adult boolean, created_at timestamp with time zone, last_activity_at timestamp with time zone, next_follow_up_at timestamp with time zone, total bigint)',
  'the list returns masked contact data and no ciphertext, blind index or date of birth'
);

-- ---- the record -----------------------------------------------------------------------------------------------------------
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.get_lead('77777777-7777-4777-8777-000000000001'))->>'owner_name'$$), 'Cns One', 'the record names its owner');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.get_lead('77777777-7777-4777-8777-000000000001'))->>'can_see_contact'$$), 'true', 'a counsellor may see the contact of their own lead');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.get_lead('77777777-7777-4777-8777-000000000001'))->>'can_assign'$$), 'false', 'a counsellor may not reassign it');
select is(pg_temp.val('44444444-4444-4444-8444-000000000004', 'aal2', $$select (api.get_lead('77777777-7777-4777-8777-000000000001'))->>'can_assign'$$), 'true', 'a team leader may');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select api.get_lead('77777777-7777-4777-8777-000000000003') is null$$), 'true', 'a lead out of scope reads as nothing: the same answer as a lead that does not exist');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select api.get_lead('77777777-7777-4777-8777-0000000000ff') is null$$), 'true', 'a lead that does not exist reads as nothing');
select is(pg_temp.val('55555555-5555-4555-8555-000000000001', null, $$select api.get_lead('77777777-7777-4777-8777-000000000001') is null$$), 'true', 'an applicant cannot open the staff record of their own lead');
select is(pg_temp.val('55555555-5555-4555-8555-000000000001', null, $$select (api.lead_counts('{}'::jsonb) is null)::text$$), 'true', 'nor count staff leads');
select is(pg_temp.val('55555555-5555-4555-8555-000000000001', null, $$select count(*) from api.lead_timeline('77777777-7777-4777-8777-000000000001')$$), '0', 'nor read its timeline');
select is(pg_temp.val('55555555-5555-4555-8555-000000000001', null, $$select count(*) from api.lead_follow_ups('77777777-7777-4777-8777-000000000001')$$), '0', 'nor its follow-ups');
select is(pg_temp.val('55555555-5555-4555-8555-000000000001', null, $$select count(*) from api.list_follow_ups('open')$$), '0', 'nor the Follow-ups page');
select is(pg_temp.val('55555555-5555-4555-8555-000000000001', null, $$select (api.follow_up_summary() is null)::text$$), 'true', 'nor its figures');
select is(pg_temp.val('55555555-5555-4555-8555-000000000001', null, $$select count(*) from api.list_assignees()$$), '0', 'nor the list of people to assign to');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal1', $$select (api.get_lead('77777777-7777-4777-8777-000000000001'))->>'can_edit'$$), 'false', 'without a second factor nothing on the record is editable');

-- ---- filters -------------------------------------------------------------------------------------------------------------
select is(pg_temp.refs('44444444-4444-4444-8444-000000000001', 'aal2', '{"stage":["contacted","lost"]}'), 'NA-27-LS0005,NA-27-LS0006', 'filter: stage, several');
select is(pg_temp.refs('44444444-4444-4444-8444-000000000001', 'aal2', '{"stage":"lost"}'), 'NA-27-LS0006', 'filter: stage, one');
select is(pg_temp.refs('44444444-4444-4444-8444-000000000001', 'aal2', '{"q":"bha"}'), 'NA-27-LS0002', 'filter: a name prefix');
select is(pg_temp.refs('44444444-4444-4444-8444-000000000001', 'aal2', '{"q":"asha rao"}'), 'NA-27-LS0001', 'filter: first and last name prefixes');
select is(pg_temp.refs('44444444-4444-4444-8444-000000000001', 'aal2', '{"q":"na-27-ls0003"}'), 'NA-27-LS0003', 'filter: an enquiry reference');
select is(pg_temp.refs('44444444-4444-4444-8444-000000000001', 'aal2', '{"phone_bidx":"ph-4"}'), 'NA-27-LS0004', 'filter: an exact phone by blind index');
select is(pg_temp.refs('44444444-4444-4444-8444-000000000001', 'aal2', '{"owner_id":"none"}'), 'NA-27-LS0004', 'filter: no owner');
select is(pg_temp.refs('44444444-4444-4444-8444-000000000001', 'aal2', '{"owner_id":"44444444-4444-4444-8444-000000000005"}'), 'NA-27-LS0001,NA-27-LS0006', 'filter: one owner');
select is(pg_temp.refs('44444444-4444-4444-8444-000000000001', 'aal2', '{"team_id":"22222222-2222-4222-8222-000000000002"}'), 'NA-27-LS0003', 'filter: team');
select is(pg_temp.refs('44444444-4444-4444-8444-000000000001', 'aal2', '{"programme_id":"33333333-3333-4333-8333-000000000002"}'), 'NA-27-LS0003,NA-27-LS0005,NA-27-LS0006', 'filter: programme of interest');
select is(pg_temp.refs('44444444-4444-4444-8444-000000000001', 'aal2', '{"state":"kerala","city":"Kochi"}'), 'NA-27-LS0002,NA-27-LS0004', 'filter: state and city, not case sensitive');
select is(pg_temp.refs('44444444-4444-4444-8444-000000000001', 'aal2', '{"source":"walk-in"}'), 'NA-27-LS0001,NA-27-LS0005', 'filter: source');
select is(pg_temp.refs('44444444-4444-4444-8444-000000000001', 'aal2', '{"quick":"untouched"}'), 'NA-27-LS0001,NA-27-LS0004', 'quick view: untouched for 24 hours (a closed lead and a fresh one are not)');
select is(pg_temp.refs('44444444-4444-4444-8444-000000000001', 'aal2', '{"quick":"overdue"}'), 'NA-27-LS0002', 'quick view: an open follow-up past its time');
select is(pg_temp.refs('44444444-4444-4444-8444-000000000001', 'aal2', '{"quick":"unassigned"}'), 'NA-27-LS0004', 'quick view: unassigned');
select is(pg_temp.refs('44444444-4444-4444-8444-000000000005', 'aal2', '{"quick":"mine"}'), 'NA-27-LS0001,NA-27-LS0006', 'quick view: mine');
select is(pg_temp.refs('44444444-4444-4444-8444-000000000001', 'aal2', '{"created_from":"2020-01-01","created_to":"2020-01-02"}'), 'none', 'filter: a created range with nothing in it');
select is(pg_temp.refs('44444444-4444-4444-8444-000000000001', 'aal2', '{"minor":"true"}'), 'none', 'filter: minors (every lead here is an adult)');
select is(pg_temp.refs('44444444-4444-4444-8444-000000000001', 'aal2', '{"nonsense":"x","stage":""}'), 'NA-27-LS0001,NA-27-LS0002,NA-27-LS0003,NA-27-LS0004,NA-27-LS0005,NA-27-LS0006', 'an unknown key and an empty value change nothing');

-- A filter value is data, never SQL.
select is(pg_temp.refs('44444444-4444-4444-8444-000000000001', 'aal2', '{"q":"x''; drop table app.leads; --"}'), 'none', 'a quote and a statement in the search box find nothing');
select is(pg_temp.refs('44444444-4444-4444-8444-000000000001', 'aal2', '{"stage":["new'' or ''1''=''1"]}'), 'none', 'a quote in a stage filter finds nothing');
select is(pg_temp.refs('44444444-4444-4444-8444-000000000001', 'aal2', '{"state":"%"}'), 'none', 'a wildcard in an exact field is a literal');
select is(pg_temp.refs('44444444-4444-4444-8444-000000000001', 'aal2', '{"q":"%"}'), 'none', 'a wildcard in the name search is a literal');
select is(pg_temp.refs('44444444-4444-4444-8444-000000000001', 'aal2', '{"owner_id":"not-a-uuid"}'), 'error:22P02', 'a value that is not an id is an error, not a bypass');
select is((select count(*) from app.leads), 6::bigint, 'and all six leads are still there');

-- ---- paging, counts, sort --------------------------------------------------------------------------------------------------
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select count(*) from api.search_leads('{}'::jsonb, 2, 0)$$), '2', 'a page holds the limit');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select min(total) || '/' || max(total) from api.search_leads('{}'::jsonb, 2, 0)$$), '6/6', 'and every row carries the total the filter matches');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select count(*) from api.search_leads('{}'::jsonb, 2, 4)$$), '2', 'the last page holds the rest');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select count(*) from api.search_leads('{}'::jsonb, 100000, -5)$$), '6', 'a limit and an offset out of range are clamped');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select enquiry_ref from api.search_leads('{}'::jsonb, 1, 0, 'recent')$$), 'NA-27-LS0005', 'recent: newest first');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select enquiry_ref from api.search_leads('{}'::jsonb, 1, 0, 'quiet')$$), 'NA-27-LS0006', 'quiet: the lead quiet for longest first');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select enquiry_ref from api.search_leads('{}'::jsonb, 1, 0, 'name')$$), 'NA-27-LS0001', 'name: alphabetical');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.lead_counts('{}'::jsonb))::text$$), '{"in_view": 6, "overdue": 1, "untouched": 2, "unassigned": 1}', 'the four counts over the page');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.lead_counts('{}'::jsonb))::text$$), '{"in_view": 2, "overdue": 0, "untouched": 1, "unassigned": 0}', 'and a counsellor''s are over their own leads only');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select to_char(next_follow_up_at, 'YYYY') from api.search_leads('{"q":"asha"}'::jsonb, 5, 0)$$), to_char(now() + interval '2 days', 'YYYY'), 'the row carries the next open follow-up');

-- ---- saved views: private, or shared with the owner''s team ----------------------------------------------------------------
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select (api.save_view('Mine, quiet', '{"quick":"untouched"}'::jsonb, false))->>'saved'$$), 'true', 'a counsellor saves a private view');
select is(pg_temp.val('44444444-4444-4444-8444-000000000004', 'aal2', $$select (api.save_view('Team A unassigned', '{"quick":"unassigned"}'::jsonb, true))->>'saved'$$), 'true', 'a team leader saves a view for the team');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select string_agg(name || ':' || mine::text, ',' order by name) from api.list_saved_views()$$), 'Mine, quiet:true,Team A unassigned:false', 'the counsellor sees their own view and the team''s');
select is(pg_temp.val('44444444-4444-4444-8444-000000000006', 'aal2', $$select string_agg(name, ',' order by name) from api.list_saved_views()$$), 'Team A unassigned', 'a colleague sees the team''s view and not the private one');
select is(pg_temp.val('44444444-4444-4444-8444-000000000010', 'aal2', $$select count(*) from api.list_saved_views()$$), '0', 'the other team sees neither');
select is(pg_temp.val('44444444-4444-4444-8444-000000000006', 'aal2', $$select (api.delete_saved_view((select v.id from api.list_saved_views() v where v.name = 'Team A unassigned')))->>'deleted'$$), 'false', 'a colleague cannot delete the team''s view');
select is(pg_temp.val('44444444-4444-4444-8444-000000000004', 'aal2', $$select (api.delete_saved_view((select v.id from api.list_saved_views() v where v.name = 'Team A unassigned')))->>'deleted'$$), 'true', 'its owner can');
select is(pg_temp.val('44444444-4444-4444-8444-000000000010', 'aal2', $$select (api.save_view('Shared with nobody', '{}'::jsonb, true))->>'saved'$$), 'true', 'a counsellor of team B can share a view with team B');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.save_view('Director, shared', '{}'::jsonb, true))->>'code'$$), 'no_team', 'someone with no team cannot share a view');

select is(pg_temp.val('44444444-4444-4444-8444-000000000004', 'aal2', $$select (api.save_view('With a search', '{"q":"9876543210","stage":"new"}'::jsonb, true))->>'saved'$$), 'true', 'a view saved while a search is on');
select is(pg_temp.val('44444444-4444-4444-8444-000000000006', 'aal2', $$select (v.filters)::text from api.list_saved_views() v where v.name = 'With a search'$$), '{"stage": "new"}', 'keeps the filters and never the search text, which a team would otherwise read');

-- ---- who can be assigned a lead --------------------------------------------------------------------------------------------
select is(pg_temp.val('44444444-4444-4444-8444-000000000004', 'aal2', $$select string_agg(name, ',' order by name) from api.list_assignees()$$), 'Cns One,Cns Two', 'a team leader can assign to the counsellors of their team (not to a leader, a tele-caller or the other team)');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select string_agg(name, ',' order by name) from api.list_assignees()$$), 'Cns B,Cns One,Cns Two', 'the director can assign to any counsellor');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select count(*) from api.list_assignees()$$), '0', 'a counsellor gets nobody to assign to');

select * from finish();
rollback;
