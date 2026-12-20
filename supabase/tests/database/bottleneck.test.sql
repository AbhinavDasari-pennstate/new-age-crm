-- R1-M15 acceptance: the Admission bottleneck view (blueprint 7.2). For each open stage, and the qualified stage, how many people wait in it, for
-- how long (the median), and how many have waited past the stage's target days, ranked by that stuck count; every number opens the list it counts.
--   A. the ranking, the numbers, "no target set" and the stages that do not appear
--   B. each number equals the rows of its list
--   C. scope: a team leader sees their team's stages, a counsellor their own; the leadership viewer sees numbers and no row
--   D. a lead that moved after the last refresh has just entered its new stage, and is not stuck in it
begin;
select plan(26);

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

-- The bottleneck view of one caller as 'code=stuck/waiting/median', best first (a null stuck is written n).
create function pg_temp.view(p_sub uuid) returns text
language sql as $fn$
  select pg_temp.val(p_sub, 'aal2', $$select string_agg((b ->> 'code') || '=' || coalesce(b ->> 'stuck', 'n') || '/' || (b ->> 'waiting') || '/' || coalesce(b ->> 'median_days', 'n'), ' ' order by ord)
    from jsonb_array_elements(api.overview() -> 'bottleneck') with ordinality t(b, ord)$$)
$fn$;

create function pg_temp.drill(p_sub uuid, p_kind text, p_stage text) returns text
language sql as $fn$
  select pg_temp.val(p_sub, 'aal2', format($$select case when (d ->> 'granted')::boolean then coalesce((select string_agg(r ->> 'enquiry_ref', ',' order by ord) from jsonb_array_elements(d -> 'rows') with ordinality t(r, ord)), 'none') else d ->> 'code' end
    from (select api.overview_drill(%L, %L) as d) x$$, p_kind, p_stage))
$fn$;

-- Staff: 01 director, 02 leadership viewer, 04 team A leader, 05 counsellor one (team A).
insert into auth.users (id, email) values
  ('44444444-4444-4444-8444-000000000001', 'dir@bn.invalid'), ('44444444-4444-4444-8444-000000000002', 'ldr@bn.invalid'),
  ('44444444-4444-4444-8444-000000000004', 'tla@bn.invalid'), ('44444444-4444-4444-8444-000000000005', 'cns1@bn.invalid');
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
insert into app.teams (id, tenant_id, name) values
  ('22222222-2222-4222-8222-000000000001', '11111111-1111-4111-8111-000000000001', 'Team A'),
  ('22222222-2222-4222-8222-000000000002', '11111111-1111-4111-8111-000000000001', 'Team B');
insert into app.staff_users (id, tenant_id, name) values
  ('44444444-4444-4444-8444-000000000001', '11111111-1111-4111-8111-000000000001', 'Dir'),
  ('44444444-4444-4444-8444-000000000002', '11111111-1111-4111-8111-000000000001', 'Ldr'),
  ('44444444-4444-4444-8444-000000000004', '11111111-1111-4111-8111-000000000001', 'Tl A'),
  ('44444444-4444-4444-8444-000000000005', '11111111-1111-4111-8111-000000000001', 'Cns One');
insert into app.memberships (tenant_id, staff_user_id, role_id, team_id)
select '11111111-1111-4111-8111-000000000001', v.sid::uuid, (select id from app.roles where code = v.role), v.team::uuid
from (values
  ('44444444-4444-4444-8444-000000000001', 'DIR', null), ('44444444-4444-4444-8444-000000000002', 'LDR', null),
  ('44444444-4444-4444-8444-000000000004', 'TL', '22222222-2222-4222-8222-000000000001'), ('44444444-4444-4444-8444-000000000005', 'CNS', '22222222-2222-4222-8222-000000000001')
) as v(sid, role, team);
-- New must be left within 2 days, contacted within 5; the qualified stage has no target; lost is closed.
insert into app.stages (tenant_id, code, name_en, name_hi, position, kind, target_days) values
  ('11111111-1111-4111-8111-000000000001', 'new', 'New', 'New', 10, 'open', 2),
  ('11111111-1111-4111-8111-000000000001', 'contacted', 'Contacted', 'Contacted', 20, 'open', 5),
  ('11111111-1111-4111-8111-000000000001', 'qualified', 'Qualified', 'Qualified', 30, 'qualified', null),
  ('11111111-1111-4111-8111-000000000001', 'lost', 'Lost', 'Lost', 40, 'closed', 3);

-- New: N1, N2 (counsellor one) and N3 (team B) made 5 days ago and still new: stuck. N4 made 1 day ago: waiting, not stuck. Median of 5, 5, 5 and 1 days is 5.
-- Contacted: made earlier, moved to contacted 10, 8, 3, 2, 1 and 1 days ago, so two are past 5 days (stuck 2) and six wait; median of 1, 1, 2, 3, 8, 10 is 2.5.
-- Qualified: one waits, no target so no stuck count. Lost: one, a closed stage: not in the view at all.
-- By waiting alone contacted (6) would lead; by stuck count new (3) leads.
insert into app.leads (tenant_id, enquiry_ref, first_name, phone_masked, phone_bidx, owner_id, team_id, stage, dob_declared, created_at)
select '11111111-1111-4111-8111-000000000001', v.ref, 'Name', '98xxxxxx00', 'ph-' || v.ref, v.owner::uuid, v.team::uuid, v.stage, '2000-01-01', v.created
from (values
  ('NA-27-N00001', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', now() - interval '5 days'),
  ('NA-27-N00002', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', now() - interval '5 days'),
  ('NA-27-N00003', null, '22222222-2222-4222-8222-000000000002', 'new', now() - interval '5 days'),
  ('NA-27-N00004', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', now() - interval '1 day'),
  ('NA-27-C00001', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'contacted', now() - interval '20 days'),
  ('NA-27-C00002', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'contacted', now() - interval '20 days'),
  ('NA-27-C00003', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'contacted', now() - interval '20 days'),
  ('NA-27-C00004', null, '22222222-2222-4222-8222-000000000001', 'contacted', now() - interval '20 days'),
  ('NA-27-C00005', null, '22222222-2222-4222-8222-000000000002', 'contacted', now() - interval '20 days'),
  ('NA-27-C00006', null, '22222222-2222-4222-8222-000000000002', 'contacted', now() - interval '20 days'),
  ('NA-27-Q00001', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'qualified', now() - interval '30 days'),
  ('NA-27-L00001', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'lost', now() - interval '30 days')
) as v(ref, owner, team, stage, created);
insert into app.interactions (tenant_id, lead_id, kind, actor_id, actor_kind, detail, occurred_at)
select '11111111-1111-4111-8111-000000000001', l.id, 'stage_change', '44444444-4444-4444-8444-000000000005', 'staff', '{"from":"new","to":"contacted"}'::jsonb, now() - v.days * interval '1 day'
from (values ('NA-27-C00001', 10), ('NA-27-C00002', 8), ('NA-27-C00003', 3), ('NA-27-C00004', 2), ('NA-27-C00005', 1), ('NA-27-C00006', 1)) v(ref, days)
join app.leads l on l.enquiry_ref = v.ref;
set local role service_role;
select api.svc_refresh_overview();
reset role;

-- ---- A. the ranking and the numbers --------------------------------------------------------------------------------------------------------------

select is(pg_temp.view('44444444-4444-4444-8444-000000000001'), 'new=3/4/5.0 contacted=2/6/2.5 qualified=n/1/30.0',
  'the director''s view: new has 3 stuck of 4 waiting and leads although contacted has more waiting; qualified has no target, so no stuck count (n), and lost is a closed stage and not here');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select api.overview() #>> '{bottleneck,0,target_days}'$$), '2', 'each stage carries its target');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select count(*)::text from jsonb_array_elements(api.overview() -> 'bottleneck') b where b ->> 'code' = 'lost'$$), '0', 'a closed stage is never in it');
update app.stages set target_days = 4 where code = 'contacted';
select is(pg_temp.view('44444444-4444-4444-8444-000000000001'), 'new=3/4/5.0 contacted=2/6/2.5 qualified=n/1/30.0', 'a target of 4 days for contacted leaves the same two stuck (10 and 8 days)');
update app.stages set target_days = 1 where code = 'contacted';
select is(pg_temp.view('44444444-4444-4444-8444-000000000001'), 'contacted=4/6/2.5 new=3/4/5.0 qualified=n/1/30.0', 'with a target of 1 day four are stuck (10, 8, 3 and 2 days; one who entered exactly a day ago is not past it), and the ranking turns over: it follows the stuck count');
update app.stages set target_days = 5 where code = 'contacted';

-- ---- B. each number opens its list -------------------------------------------------------------------------------------------------------------------

select is(pg_temp.drill('44444444-4444-4444-8444-000000000001', 'stuck', 'new'), 'NA-27-N00001,NA-27-N00002,NA-27-N00003', 'the stuck list of new: the three made 5 days ago');
select is(pg_temp.drill('44444444-4444-4444-8444-000000000001', 'waiting', 'new'), 'NA-27-N00001,NA-27-N00002,NA-27-N00003,NA-27-N00004', 'the waiting list holds the fourth, who has not waited long, and is oldest first');
select is(pg_temp.drill('44444444-4444-4444-8444-000000000001', 'stuck', 'contacted'), 'NA-27-C00001,NA-27-C00002', 'the stuck list of contacted: the two past 5 days, the one waiting longest first');
select is(pg_temp.drill('44444444-4444-4444-8444-000000000001', 'waiting', 'contacted'), 'NA-27-C00001,NA-27-C00002,NA-27-C00003,NA-27-C00004,NA-27-C00005,NA-27-C00006', 'and its waiting list is six, longest first');
select is(pg_temp.drill('44444444-4444-4444-8444-000000000001', 'stuck', 'qualified'), 'none', 'a stage with no target has no stuck list');
select is(pg_temp.drill('44444444-4444-4444-8444-000000000001', 'waiting', 'qualified'), 'NA-27-Q00001', 'but it has people waiting');
select is(pg_temp.drill('44444444-4444-4444-8444-000000000001', 'stuck', 'lost'), 'bad_stage', 'a closed stage has no list');
select is(pg_temp.drill('44444444-4444-4444-8444-000000000001', 'stuck', 'nowhere'), 'bad_stage', 'nor does a stage the college has not defined');
select is(
  (select count(*) from (values ('new'), ('contacted'), ('qualified')) s(code)
   cross join (values ('stuck'), ('waiting')) k(kind)
   where coalesce(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', format($$select (select b ->> %L from jsonb_array_elements(api.overview() -> 'bottleneck') b where b ->> 'code' = %L)$$, k.kind, s.code)), '0')
         is distinct from pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', format($$select api.overview_drill(%L, %L) ->> 'total'$$, k.kind, s.code))
     and not (s.code = 'qualified' and k.kind = 'stuck')),
  0::bigint, 'every number of the view equals the row count of the list it opens, for each stage and both numbers');

-- ---- C. scope --------------------------------------------------------------------------------------------------------------------------------------------

select is(pg_temp.view('44444444-4444-4444-8444-000000000004'), 'contacted=2/4/5.5 new=2/3/5.0 qualified=n/1/30.0', 'team A''s leader sees team A: N3 and two contacted are team B''s, so new has 2 stuck of 3, and contacted (4 waiting) comes first on the tie');
select is(pg_temp.drill('44444444-4444-4444-8444-000000000004', 'stuck', 'new'), 'NA-27-N00001,NA-27-N00002', 'and its list is the same two');
select is(pg_temp.view('44444444-4444-4444-8444-000000000005'), 'new=2/3/5.0 contacted=2/3/8.0 qualified=n/1/30.0', 'counsellor one sees only their own: C00004, C00005 and C00006 have no owner');
select is(pg_temp.drill('44444444-4444-4444-8444-000000000005', 'waiting', 'contacted'), 'NA-27-C00001,NA-27-C00002,NA-27-C00003', 'and so does their list');
select is(pg_temp.view('44444444-4444-4444-8444-000000000002'), 'new=3/4/5.0 contacted=2/6/2.5 qualified=n/1/30.0', 'the leadership viewer sees the college''s numbers');
select is(pg_temp.drill('44444444-4444-4444-8444-000000000002', 'stuck', 'new'), 'no_drill', 'and no list');

-- ---- D. a lead that moved after the refresh ----------------------------------------------------------------------------------------------------------------

update app.leads set stage = 'contacted' where enquiry_ref = 'NA-27-N00001';
select is(pg_temp.view('44444444-4444-4444-8444-000000000001'), 'contacted=2/7/2.0 new=2/3/5.0 qualified=n/1/30.0', 'N1 moved to contacted after the refresh: it leaves new at once, and joins contacted as just arrived, so not stuck there');
select is(pg_temp.drill('44444444-4444-4444-8444-000000000001', 'stuck', 'contacted'), 'NA-27-C00001,NA-27-C00002', 'its stuck list is unchanged');
select is(pg_temp.drill('44444444-4444-4444-8444-000000000001', 'waiting', 'contacted'), 'NA-27-C00001,NA-27-C00002,NA-27-C00003,NA-27-C00004,NA-27-C00005,NA-27-C00006,NA-27-N00001', 'and the waiting list has it last');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select api.overview_drill('waiting', 'contacted') #>> '{rows,6,days_in_stage}'$$), '0.0', 'at zero days');

-- ---- stage targets are set by the administrator only -----------------------------------------------------------------------------------------------

select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', format($$select api.set_stage_target(%L, 9) ->> 'code'$$, (select id from app.stages where code = 'new'))), 'not_permitted', 'the director cannot change a stage target: it is Setup''s, for the administrator');
select is((select target_days from app.stages where code = 'new'), 2, 'and it did not change');

select * from finish();
rollback;
