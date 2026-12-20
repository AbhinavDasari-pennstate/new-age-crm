-- R1-M15 acceptance: the four pilot metrics (blueprint section 8, R1 exit bar) on a fixture with known answers.
--   A. who may read the report
--   B. counsellor daily adoption: working days, who is on duty, what counts as an action
--   C. unassigned enquiries: the share now and at the worst moment, over live profiles only
--   D. median first response: answered ones at their time, the ones still waiting at their wait so far
--   E. unauthorised access: what is listed for review, and for whom
--   F. the baseline: none yet says so (never zero), who may record it, what it must be, what it changes
begin;
select plan(60);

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

-- One value of the report as the director sees it, by json path.
create function pg_temp.pm(p_path text) returns text
language sql as $fn$
  select pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', format($$select (api.pilot_metrics()) #>> %L$$, p_path::text[]))
$fn$;

create function pg_temp.at(p_day date, p_time time) returns timestamptz
language sql as $fn$ select (p_day + p_time) at time zone 'Asia/Kolkata' $fn$;

-- Staff: 01 director, 02 leadership viewer, 03 administrator, 05 06 07 counsellors, 08 tele-caller, 09 team leader, 10 DPO.
insert into auth.users (id, email) values
  ('44444444-4444-4444-8444-000000000001', 'dir@pm.invalid'), ('44444444-4444-4444-8444-000000000002', 'ldr@pm.invalid'),
  ('44444444-4444-4444-8444-000000000003', 'adm@pm.invalid'), ('44444444-4444-4444-8444-000000000005', 'cns1@pm.invalid'),
  ('44444444-4444-4444-8444-000000000006', 'cns2@pm.invalid'), ('44444444-4444-4444-8444-000000000007', 'cns3@pm.invalid'),
  ('44444444-4444-4444-8444-000000000008', 'tc@pm.invalid'), ('44444444-4444-4444-8444-000000000009', 'tl@pm.invalid'),
  ('44444444-4444-4444-8444-000000000010', 'dpo@pm.invalid');
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
insert into app.teams (id, tenant_id, name) values ('22222222-2222-4222-8222-000000000001', '11111111-1111-4111-8111-000000000001', 'Team A');
insert into app.staff_users (id, tenant_id, name) values
  ('44444444-4444-4444-8444-000000000001', '11111111-1111-4111-8111-000000000001', 'Dir'),
  ('44444444-4444-4444-8444-000000000002', '11111111-1111-4111-8111-000000000001', 'Ldr'),
  ('44444444-4444-4444-8444-000000000003', '11111111-1111-4111-8111-000000000001', 'Adm'),
  ('44444444-4444-4444-8444-000000000005', '11111111-1111-4111-8111-000000000001', 'Cns One'),
  ('44444444-4444-4444-8444-000000000006', '11111111-1111-4111-8111-000000000001', 'Cns Two'),
  ('44444444-4444-4444-8444-000000000007', '11111111-1111-4111-8111-000000000001', 'Cns Three'),
  ('44444444-4444-4444-8444-000000000008', '11111111-1111-4111-8111-000000000001', 'Tc'),
  ('44444444-4444-4444-8444-000000000009', '11111111-1111-4111-8111-000000000001', 'Tl'),
  ('44444444-4444-4444-8444-000000000010', '11111111-1111-4111-8111-000000000001', 'Dpo');
insert into app.stages (tenant_id, code, name_en, name_hi, position, kind) values
  ('11111111-1111-4111-8111-000000000001', 'new', 'New', 'New', 10, 'open'),
  ('11111111-1111-4111-8111-000000000001', 'qualified', 'Qualified', 'Qualified', 30, 'qualified');

-- The three most recent working days (Monday to Saturday) before today, India time: da < db < dc. And the last Sunday.
create temp table fx as
with d as (
  select g::date as d from generate_series(((now() at time zone 'Asia/Kolkata')::date - 8)::timestamp, ((now() at time zone 'Asia/Kolkata')::date - 1)::timestamp, interval '1 day') g
  where extract(dow from g) <> 0 order by g desc limit 3
)
select max(d) as dc, (array_agg(d order by d desc))[2] as db, min(d) as da,
       (select max(g::date) from generate_series(((now() at time zone 'Asia/Kolkata')::date - 7)::timestamp, ((now() at time zone 'Asia/Kolkata')::date - 1)::timestamp, interval '1 day') g where extract(dow from g) = 0) as sunday
from d;

-- Counsellors one and two have been on duty throughout; three from the start of db. The tele-caller and the others are not counsellors.
insert into app.memberships (tenant_id, staff_user_id, role_id, team_id, valid_from)
select '11111111-1111-4111-8111-000000000001', v.sid::uuid, (select id from app.roles where code = v.role), v.team::uuid, v.vf
from (values
  ('44444444-4444-4444-8444-000000000001', 'DIR', null, now() - interval '90 days'), ('44444444-4444-4444-8444-000000000002', 'LDR', null, now() - interval '90 days'),
  ('44444444-4444-4444-8444-000000000003', 'ADM', null, now() - interval '90 days'), ('44444444-4444-4444-8444-000000000010', 'DPO', null, now() - interval '90 days'),
  ('44444444-4444-4444-8444-000000000005', 'CNS', '22222222-2222-4222-8222-000000000001', now() - interval '90 days'),
  ('44444444-4444-4444-8444-000000000006', 'CNS', '22222222-2222-4222-8222-000000000001', now() - interval '90 days'),
  ('44444444-4444-4444-8444-000000000007', 'CNS', '22222222-2222-4222-8222-000000000001', (select pg_temp.at(db, '00:00') from fx)),
  ('44444444-4444-4444-8444-000000000008', 'TC', '22222222-2222-4222-8222-000000000001', now() - interval '90 days'),
  ('44444444-4444-4444-8444-000000000009', 'TL', '22222222-2222-4222-8222-000000000001', now() - interval '90 days')
) as v(sid, role, team, vf);

-- The leads. B: one hundred live, owned, made twenty days ago (before the fortnight, so they count in the unassigned share and not in the first response). U1 and U2 arrive with no owner six days ago and are given one two and three hours after;
-- U3 five days ago and stays unowned. R1 to R5 are answered after 10, 20, 30, 40 and 150 minutes, all made on db at ten in the morning. R6 and R7 are
-- not answered and were made exactly two days ago. R8 is restricted but was answered. X1 to X4, all without an owner, are restricted, frozen, deleted and merged: none of them counts.
insert into app.leads (tenant_id, enquiry_ref, first_name, phone_masked, phone_bidx, owner_id, team_id, stage, dob_declared, created_at)
select '11111111-1111-4111-8111-000000000001', 'NA-27-B' || lpad(g::text, 5, '0'), 'Bulk', '98xxxxxx00', 'ph-b' || g, '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '2000-01-01', now() - interval '20 days'
from generate_series(1, 100) g;
insert into app.leads (id, tenant_id, enquiry_ref, first_name, phone_masked, phone_bidx, owner_id, team_id, stage, dob_declared, created_at, restricted_at, erasure_state, frozen_at, deleted_at, duplicate_of) values
  ('77777777-7777-4777-8777-000000000101', '11111111-1111-4111-8111-000000000001', 'NA-27-U00001', 'U', '98xxxxxx01', 'ph-u1', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '2000-01-01', now() - interval '6 days', null, 'none', null, null, null),
  ('77777777-7777-4777-8777-000000000102', '11111111-1111-4111-8111-000000000001', 'NA-27-U00002', 'U', '98xxxxxx02', 'ph-u2', '44444444-4444-4444-8444-000000000006', '22222222-2222-4222-8222-000000000001', 'new', '2000-01-01', now() - interval '6 days' + interval '1 hour', null, 'none', null, null, null),
  ('77777777-7777-4777-8777-000000000103', '11111111-1111-4111-8111-000000000001', 'NA-27-U00003', 'U', '98xxxxxx03', 'ph-u3', null, '22222222-2222-4222-8222-000000000001', 'new', '2000-01-01', now() - interval '5 days', null, 'none', null, null, null),
  ('77777777-7777-4777-8777-000000000111', '11111111-1111-4111-8111-000000000001', 'NA-27-X00001', 'X', '98xxxxxx11', 'ph-x1', null, '22222222-2222-4222-8222-000000000001', 'new', '2000-01-01', now() - interval '5 days', now(), 'restricted', null, null, null),
  ('77777777-7777-4777-8777-000000000112', '11111111-1111-4111-8111-000000000001', 'NA-27-X00002', 'X', '98xxxxxx12', 'ph-x2', null, '22222222-2222-4222-8222-000000000001', 'new', '2000-01-01', now() - interval '5 days', null, 'none', now(), null, null),
  ('77777777-7777-4777-8777-000000000113', '11111111-1111-4111-8111-000000000001', 'NA-27-X00003', 'X', '98xxxxxx13', 'ph-x3', null, '22222222-2222-4222-8222-000000000001', 'new', '2000-01-01', now() - interval '5 days', null, 'none', null, now(), null),
  ('77777777-7777-4777-8777-000000000114', '11111111-1111-4111-8111-000000000001', 'NA-27-X00004', 'X', '98xxxxxx03', 'ph-u3', null, '22222222-2222-4222-8222-000000000001', 'new', '2000-01-01', now() - interval '5 days', null, 'none', null, null, '77777777-7777-4777-8777-000000000103');
insert into app.leads (id, tenant_id, enquiry_ref, first_name, phone_masked, phone_bidx, owner_id, team_id, stage, dob_declared, created_at, restricted_at, erasure_state)
select ('77777777-7777-4777-8777-0000000002' || lpad(g::text, 2, '0'))::uuid, '11111111-1111-4111-8111-000000000001', 'NA-27-R' || lpad(g::text, 5, '0'), 'R', '98xxxxxx2' || g, 'ph-r' || g,
       '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '2000-01-01', case when g in (6, 7) then now() - interval '2 days' else (select pg_temp.at(db, '10:00') from fx) end,
       case when g = 8 then now() end, case when g = 8 then 'restricted' else 'none' end
from generate_series(1, 8) g;

-- What staff did. The assignments are the system's, two and three hours in. Calls answer R1 to R5 after 10, 20, 30, 40 and 150 minutes (R8 after 1 minute).
insert into app.interactions (tenant_id, lead_id, kind, direction, delivery_status, actor_id, actor_kind, detail, occurred_at)
select '11111111-1111-4111-8111-000000000001', v.lead::uuid, v.kind, v.dir, null, v.actor::uuid, v.actor_kind, v.detail::jsonb, v.at
from (
  select '77777777-7777-4777-8777-000000000101' as lead, 'assignment' as kind, null as dir, null as actor, 'system' as actor_kind, '{"to":"44444444-4444-4444-8444-000000000005","rule":"r1"}' as detail, now() - interval '6 days' + interval '2 hours' as at
  union all select '77777777-7777-4777-8777-000000000102', 'assignment', null, null, 'system', '{"to":"44444444-4444-4444-8444-000000000006","rule":"r1"}', now() - interval '6 days' + interval '3 hours'
  union all select '77777777-7777-4777-8777-0000000002' || lpad(g::text, 2, '0'), 'call', 'outbound', '44444444-4444-4444-8444-000000000005', 'staff', '{}', (select pg_temp.at(db, '10:00') from fx) + (case when g = 5 then 150 else g * 10 end) * interval '1 minute'
    from generate_series(1, 5) g
  union all select '77777777-7777-4777-8777-000000000208', 'call', 'outbound', '44444444-4444-4444-8444-000000000005', 'staff', '{}', (select pg_temp.at(db, '10:00') from fx) + interval '1 minute'
) v;

-- Adoption: the counsellors' notes on the first bulk profile at eleven in the morning. da: one and two. db: all three (one also made the calls above).
-- dc: one and two; three wrote only on a restricted profile and, as the system, on a live one. A note on the last Sunday by counsellor one is not a working day.
insert into app.interactions (tenant_id, lead_id, kind, actor_id, actor_kind, detail, occurred_at)
select '11111111-1111-4111-8111-000000000001', (select id from app.leads where enquiry_ref = 'NA-27-B00001'), 'note', v.actor::uuid, 'staff', '{}', v.at
from (
  select '44444444-4444-4444-8444-000000000005' as actor, (select pg_temp.at(da, '11:00') from fx) as at
  union all select '44444444-4444-4444-8444-000000000006', (select pg_temp.at(da, '11:00') from fx)
  union all select '44444444-4444-4444-8444-000000000005', (select pg_temp.at(db, '11:00') from fx)
  union all select '44444444-4444-4444-8444-000000000006', (select pg_temp.at(db, '11:00') from fx)
  union all select '44444444-4444-4444-8444-000000000007', (select pg_temp.at(db, '11:00') from fx)
  union all select '44444444-4444-4444-8444-000000000005', (select pg_temp.at(dc, '11:00') from fx)
  union all select '44444444-4444-4444-8444-000000000006', (select pg_temp.at(dc, '11:00') from fx)
  union all select '44444444-4444-4444-8444-000000000005', (select pg_temp.at(sunday, '11:00') from fx)
) v;
insert into app.interactions (tenant_id, lead_id, kind, actor_id, actor_kind, detail, occurred_at) values
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000208', 'note', '44444444-4444-4444-8444-000000000007', 'staff', '{}', (select pg_temp.at(dc, '12:00') from fx)),
  ('11111111-1111-4111-8111-000000000001', (select id from app.leads where enquiry_ref = 'NA-27-B00001'), 'note', null, 'system', '{}', (select pg_temp.at(dc, '12:30') from fx));

set local role service_role;
select api.svc_refresh_overview();
reset role;

-- ---- A. who may read the report -----------------------------------------------------------------------------------------------------------

select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select api.pilot_metrics() ->> 'granted'$$), 'true', 'the director may');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select api.pilot_metrics() ->> 'granted'$$), 'true', 'the leadership viewer may');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select api.pilot_metrics() ->> 'granted'$$), 'true', 'the administrator may');
select is(pg_temp.val('44444444-4444-4444-8444-000000000010', 'aal2', $$select api.pilot_metrics() ->> 'granted'$$), 'true', 'the DPO may');
select is(pg_temp.val('44444444-4444-4444-8444-000000000009', 'aal2', $$select api.pilot_metrics() ->> 'code'$$), 'not_permitted', 'a team leader may not: the targets are the college''s, and their figures are the team''s');
select is(pg_temp.val('44444444-4444-4444-8444-000000000005', 'aal2', $$select api.pilot_metrics() ->> 'code'$$), 'not_permitted', 'nor a counsellor');
select is(pg_temp.val('44444444-4444-4444-8444-000000000008', 'aal2', $$select api.pilot_metrics() ->> 'code'$$), 'not_permitted', 'nor a tele-caller');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal1', $$select api.pilot_metrics() ->> 'code'$$), 'mfa_required', 'a second factor is needed');
select is(pg_temp.val(null, 'aal2', $$select api.pilot_metrics() ->> 'code'$$), 'error:42501', 'an anonymous caller cannot call it');

-- ---- B. counsellor daily adoption -----------------------------------------------------------------------------------------------------------

select is(pg_temp.pm('{adoption,days_counted}'), '3', 'three working days: the three days with an action by someone; the Sunday note makes no fourth, and a weekday with none is closed');
select is(pg_temp.pm('{adoption,days_closed}'), '9', 'the other nine Monday to Saturday days of the fortnight are shown as closed, not counted against anyone');
select is(pg_temp.pm('{adoption,rate}'), '87.5', 'pooled: 7 counsellor days active out of 8 on duty (2 of 2, 3 of 3, 2 of 3) is 87.5 percent');
select is(pg_temp.pm('{adoption,days_at_target}'), '2', 'two of the three days are above 90 percent');
select is(pg_temp.pm('{adoption,status}'), 'not_met', 'so the target of above 90 percent is not met');
select is(
  pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select string_agg((d ->> 'on_duty') || ':' || (d ->> 'active'), ',' order by d ->> 'day') from jsonb_array_elements(api.pilot_metrics() #> '{adoption,days}') d$$),
  '2:2,3:3,3:2', 'day by day, on duty and active: counsellor three joined on the middle day, and on the last day wrote only on a restricted profile and as the system, which are no action');

-- ---- C. unassigned enquiries ---------------------------------------------------------------------------------------------------------------------

select is(pg_temp.pm('{unassigned,now_total}'), '110', 'live enquiries now: 100 + 3 + 7; the restricted, frozen, deleted and merged ones are not counted, nor the restricted answered one');
select is(pg_temp.pm('{unassigned,now_unassigned}'), '1', 'one of them has no owner (U3): the unowned restricted, frozen, deleted and merged profiles do not add to it');
select is(pg_temp.pm('{unassigned,now_share}'), '0.91', 'so 1 in 110 is 0.91 percent now');
select is(pg_temp.pm('{unassigned,peak_unassigned}'), '2', 'at the worst moment, when the second of two enquiries had just arrived and the first had no owner yet, two were waiting');
select is(pg_temp.pm('{unassigned,peak_total}'), '102', 'out of 102 enquiries then');
select is(pg_temp.pm('{unassigned,peak_share}'), '1.96', 'which is 1.96 percent');
select is(pg_temp.pm('{unassigned,status}'), 'not_met', 'the target is below 1 percent, so it was not met at that moment');

-- ---- D. median first response ---------------------------------------------------------------------------------------------------------------------

-- The fortnight up to the end of yesterday holds 10 enquiries: R1 to R5 answered after 10, 20, 30, 40 and 150 minutes, and five still waiting, counted at
-- their wait so far: R6 and R7 at 2 days (2,880 minutes), U3 at 5 days (7,200), U2 at 6 days less an hour (8,580) and U1 at 6 days (8,640). The hundred
-- bulk enquiries were made before the fortnight and the restricted R8 does not count.
select is(pg_temp.pm('{first_response,answered}'), '5', 'five enquiries were answered: the restricted one that was answered after a minute is not among them');
select is(pg_temp.pm('{first_response,not_answered}'), '5', 'and five have not been, shown beside the median');
select is(pg_temp.pm('{first_response,median_minutes}'), '1515.0', 'the median of all ten is 1,515 minutes (between the 150 of the slowest answer and the 2,880 of the first still waiting): an enquiry nobody has answered counts at its wait so far, so leaving them out never flatters it');
select is(pg_temp.pm('{first_response,status}'), 'no_baseline', 'with no baseline recorded the report says so');
select is(pg_temp.pm('{first_response,baseline}'), null, 'it has no baseline figure to show, not a zero');
select is(pg_temp.pm('{first_response,target_minutes}'), null, 'and no target either');

-- ---- E. unauthorised access --------------------------------------------------------------------------------------------------------------------------

select pg_temp.val('44444444-4444-4444-8444-000000000008', 'aal2', $$select api.overview() ->> 'code'$$) from generate_series(1, 3);
select app.audit_event('privileged_read', 'leads', null, '{}', null, '{"kind":"export","rows":5}'::jsonb);
select app.audit_event('privileged_read', 'leads', null, '{}', null, '{"kind":"break_glass"}'::jsonb);
select is(pg_temp.pm('{access,denied_total}'), '7', 'seven refusals in the fortnight: four from the report above and three of the tele-caller');
select is(pg_temp.pm('{access,denied_by_kind,overview}'), '3', 'listed by kind, the Overview refusals');
select is(pg_temp.pm('{access,denied_by_kind,pilot_metrics}'), '4', 'and the report refusals');
select is(pg_temp.pm('{access,denied_by_code,not_permitted}'), '6', 'by code, not permitted six times');
select is(pg_temp.pm('{access,denied_by_code,mfa_required}'), '1', 'and a missing second factor once');
select is(pg_temp.pm('{access,repeat_actors,0,name}') || ':' || pg_temp.pm('{access,repeat_actors,0,count}'), 'Tc:4', 'the person who keeps being refused is named for review: the tele-caller, four times');
select is(pg_temp.pm('{access,repeat_actors,1}'), null, 'and nobody refused fewer than three times is');
select is(pg_temp.pm('{access,privileged_total}'), '2', 'two privileged reads');
select is(pg_temp.pm('{access,break_glass}'), '1', 'one of them break-glass');
select is(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select api.pilot_metrics() ->> 'access_visible'$$) || ':' || coalesce(pg_temp.val('44444444-4444-4444-8444-000000000002', 'aal2', $$select api.pilot_metrics() ->> 'access'$$), 'null'),
  'false:null', 'the leadership viewer, who cannot read the audit log, gets the three figures and not the access review');
select is(pg_temp.val('44444444-4444-4444-8444-000000000010', 'aal2', $$select api.pilot_metrics() ->> 'access_visible'$$), 'true', 'the DPO, who can, gets it');

-- ---- F. the baseline ----------------------------------------------------------------------------------------------------------------------------------

select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select api.set_pilot_baseline(120, (now() at time zone 'Asia/Kolkata')::date - 14, (now() at time zone 'Asia/Kolkata')::date - 1, 'college log') ->> 'code'$$), 'not_permitted', 'the director cannot record it: only Setup''s setup.manage can');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal1', $$select api.set_pilot_baseline(120, (now() at time zone 'Asia/Kolkata')::date - 14, (now() at time zone 'Asia/Kolkata')::date - 1, 'x') ->> 'code'$$), 'not_permitted', 'nor the administrator without a second factor');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select api.set_pilot_baseline(0, (now() at time zone 'Asia/Kolkata')::date - 14, (now() at time zone 'Asia/Kolkata')::date - 1) ->> 'code'$$), 'bad_minutes', 'zero minutes is refused');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select api.set_pilot_baseline(120, (now() at time zone 'Asia/Kolkata')::date - 1, (now() at time zone 'Asia/Kolkata')::date - 14) ->> 'code'$$), 'bad_dates', 'a window that ends before it starts is refused');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select api.set_pilot_baseline(120, (now() at time zone 'Asia/Kolkata')::date - 6, (now() at time zone 'Asia/Kolkata')::date + 7) ->> 'code'$$), 'future', 'a window in the future is refused: it has not been measured');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select api.set_pilot_baseline(120, (now() at time zone 'Asia/Kolkata')::date - 13, (now() at time zone 'Asia/Kolkata')::date - 1) ->> 'code'$$), 'short_window', 'a window of under two weeks is refused');
select is(pg_temp.pm('{first_response,status}'), 'no_baseline', 'and none of that changed the report');
select is(pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select api.set_pilot_baseline(120, (now() at time zone 'Asia/Kolkata')::date - 14, (now() at time zone 'Asia/Kolkata')::date - 1, '  two weeks of the front-desk register ') ->> 'saved'$$), 'true', 'the administrator records 120 minutes over two weeks');
select is(pg_temp.pm('{first_response,baseline,minutes}'), '120.0', 'it is shown');
select is(pg_temp.pm('{first_response,baseline,note}'), 'two weeks of the front-desk register', 'with its note, trimmed');
select is(pg_temp.pm('{first_response,target_minutes}'), '60.0', 'the target is half of it');
select is(pg_temp.pm('{first_response,status}'), 'not_met', 'a median of 1,515 minutes does not meet 60');
select pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select api.set_pilot_baseline(4000, (now() at time zone 'Asia/Kolkata')::date - 14, (now() at time zone 'Asia/Kolkata')::date - 1) ->> 'saved'$$);
select is(pg_temp.pm('{first_response,status}') || ':' || pg_temp.pm('{first_response,cut_pct}'), 'met:62', 'against a baseline of 4,000 the target is 2,000 and 1,515 meets it, a cut of 62 percent');
select pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select api.set_pilot_baseline(2000, (now() at time zone 'Asia/Kolkata')::date - 14, (now() at time zone 'Asia/Kolkata')::date - 1) ->> 'saved'$$);
select is(pg_temp.pm('{first_response,status}') || ':' || pg_temp.pm('{first_response,cut_pct}'), 'not_met:24', 'against 2,000 the target is 1,000 and the same 1,515 is a cut of only 24 percent, so not met');
-- The answered ones alone have a median of exactly 30 minutes, which meets a target of 30. Five more enquiries are still waiting for a first call, so it is not met.
select pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select api.set_pilot_baseline(60, (now() at time zone 'Asia/Kolkata')::date - 14, (now() at time zone 'Asia/Kolkata')::date - 1) ->> 'saved'$$);
select is(pg_temp.pm('{first_response,target_minutes}') || ':' || pg_temp.pm('{first_response,status}'), '30.0:not_met', 'a target of 30 is not met although the median of the five that were answered is exactly 30: the five still waiting count at their wait so far');
select is((select count(*) from app.audit_log a where a.table_name = 'settings' and a.action = 'update' and a.fields @> array['pilot_baseline_minutes'] and (a.fields::text || a.detail::text || coalesce(a.reason, '')) ~ '(^|[^0-9])(60|120|4000|2000)([^0-9]|$)'), 0::bigint, 'the audit row of a change names the column and never the figure');
select pg_temp.val('44444444-4444-4444-8444-000000000003', 'aal2', $$select api.set_pilot_baseline(null, null, null) ->> 'cleared'$$);
select is(pg_temp.pm('{first_response,status}') || ':' || coalesce(pg_temp.pm('{first_response,baseline}'), 'null'), 'no_baseline:null', 'cleared, the report says "no baseline" again');
select is((select count(*) from app.audit_log a where a.table_name = 'settings' and a.action = 'update' and a.fields @> array['pilot_baseline_minutes']), 5::bigint, 'and each of the five changes is in the audit log');

-- ---- G. the fortnight ends where yesterday ends --------------------------------------------------------------------------------------------------------
-- An enquiry made today is in no figure of "the last 14 days up to yesterday": not in the first response, and not among the moments the unassigned share
-- is sampled at. Both have no owner, so counted at the start of today they would make a worse moment (3 of 112) than the real worst (2 of 102).
insert into app.leads (id, tenant_id, enquiry_ref, first_name, phone_masked, phone_bidx, owner_id, team_id, stage, dob_declared, created_at)
select ('77777777-7777-4777-8777-0000000003' || lpad(g::text, 2, '0'))::uuid, '11111111-1111-4111-8111-000000000001', 'NA-27-T' || lpad(g::text, 5, '0'), 'T', '98xxxxxx4' || g, 'ph-t' || g,
       null, '22222222-2222-4222-8222-000000000001', 'new', '2000-01-01', (now() at time zone 'Asia/Kolkata')::date::timestamp at time zone 'Asia/Kolkata'
from generate_series(1, 2) g;
set local role service_role;
select api.svc_refresh_overview();
reset role;
select is(pg_temp.pm('{first_response,answered}') || ':' || pg_temp.pm('{first_response,not_answered}'), '5:5', 'two enquiries made today change neither count of the first response');
select is(pg_temp.pm('{unassigned,peak_unassigned}') || ':' || pg_temp.pm('{unassigned,peak_total}'), '2:102', 'and are not a moment the unassigned share was sampled at: the worst moment is still the same one');
select is(pg_temp.pm('{unassigned,now_total}') || ':' || pg_temp.pm('{unassigned,now_unassigned}'), '112:3', 'but they are among the enquiries now: three have no owner');

select * from finish();
rollback;
