-- R1-M15 acceptance: the Admissions Overview figures (enquiry, verified, contacted, qualified) and the lists behind them.
--   A. what each role sees: the director and the leadership viewer the college, a team leader the team, a counsellor their own leads
--   B. each figure equals the row count of its list for the same role, for every role that may open a list
--   C. the leadership viewer and the DPO see figures and no row; a refusal is audited; who may not even see figures
--   D. a restricted, frozen, deleted or merged profile is in no figure and no list, also when it became so after the last refresh
--   E. a list shows a name, a reference, the stage and the owner, never a contact
--   F. "qualified" is the college's own stage: with none defined the figure is null, not zero; the stale snapshot is said, not hidden
begin;
select plan(45);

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

-- The four current figures of one caller as 'leads/verified/contacted/qualified'.
create function pg_temp.kpis(p_sub uuid) returns text
language sql as $fn$
  select pg_temp.val(p_sub, 'aal2', $$select concat_ws('/', o #>> '{current,leads}', o #>> '{current,verified}', o #>> '{current,contacted}', coalesce(o #>> '{current,qualified}', 'null'))
    from (select api.overview() as o) x$$)
$fn$;

-- The rows of one list of one caller, as a sorted, comma separated list of enquiry refs (or the refusal code).
create function pg_temp.drill(p_sub uuid, p_kind text) returns text
language sql as $fn$
  select pg_temp.val(p_sub, 'aal2', format($$select case when (d ->> 'granted')::boolean then coalesce((select string_agg(r ->> 'enquiry_ref', ',' order by r ->> 'enquiry_ref') from jsonb_array_elements(d -> 'rows') r), 'none') else d ->> 'code' end
    from (select api.overview_drill(%L) as d) x$$, p_kind))
$fn$;

-- Staff: 01 director, 02 leadership viewer, 03 administrator, 04 team A leader, 05 and 06 team A counsellors, 07 tele-caller, 08 team B counsellor,
-- 09 team B leader, 10 DPO.
insert into auth.users (id, email) values
  ('44444444-4444-4444-8444-000000000001', 'dir@kpi.invalid'), ('44444444-4444-4444-8444-000000000002', 'ldr@kpi.invalid'),
  ('44444444-4444-4444-8444-000000000003', 'adm@kpi.invalid'), ('44444444-4444-4444-8444-000000000004', 'tla@kpi.invalid'),
  ('44444444-4444-4444-8444-000000000005', 'cns1@kpi.invalid'), ('44444444-4444-4444-8444-000000000006', 'cns2@kpi.invalid'),
  ('44444444-4444-4444-8444-000000000007', 'tc@kpi.invalid'), ('44444444-4444-4444-8444-000000000008', 'cnsb@kpi.invalid'),
  ('44444444-4444-4444-8444-000000000009', 'tlb@kpi.invalid'), ('44444444-4444-4444-8444-000000000010', 'dpo@kpi.invalid');
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
insert into app.teams (id, tenant_id, name) values
  ('22222222-2222-4222-8222-000000000001', '11111111-1111-4111-8111-000000000001', 'Team A'),
  ('22222222-2222-4222-8222-000000000002', '11111111-1111-4111-8111-000000000001', 'Team B');
insert into app.staff_users (id, tenant_id, name) values
  ('44444444-4444-4444-8444-000000000001', '11111111-1111-4111-8111-000000000001', 'Dir'),
  ('44444444-4444-4444-8444-000000000002', '11111111-1111-4111-8111-000000000001', 'Ldr'),
  ('44444444-4444-4444-8444-000000000003', '11111111-1111-4111-8111-000000000001', 'Adm'),
  ('44444444-4444-4444-8444-000000000004', '11111111-1111-4111-8111-000000000001', 'Tl A'),
  ('44444444-4444-4444-8444-000000000005', '11111111-1111-4111-8111-000000000001', 'Cns One'),
  ('44444444-4444-4444-8444-000000000006', '11111111-1111-4111-8111-000000000001', 'Cns Two'),
  ('44444444-4444-4444-8444-000000000007', '11111111-1111-4111-8111-000000000001', 'Tc'),
  ('44444444-4444-4444-8444-000000000008', '11111111-1111-4111-8111-000000000001', 'Cns B'),
  ('44444444-4444-4444-8444-000000000009', '11111111-1111-4111-8111-000000000001', 'Tl B'),
  ('44444444-4444-4444-8444-000000000010', '11111111-1111-4111-8111-000000000001', 'Dpo');
insert into app.memberships (tenant_id, staff_user_id, role_id, team_id)
select '11111111-1111-4111-8111-000000000001', v.sid::uuid, (select id from app.roles where code = v.role), v.team::uuid
from (values
  ('44444444-4444-4444-8444-000000000001', 'DIR', null), ('44444444-4444-4444-8444-000000000002', 'LDR', null),
  ('44444444-4444-4444-8444-000000000003', 'ADM', null), ('44444444-4444-4444-8444-000000000010', 'DPO', null),
  ('44444444-4444-4444-8444-000000000004', 'TL', '22222222-2222-4222-8222-000000000001'),
  ('44444444-4444-4444-8444-000000000005', 'CNS', '22222222-2222-4222-8222-000000000001'),
  ('44444444-4444-4444-8444-000000000006', 'CNS', '22222222-2222-4222-8222-000000000001'),
  ('44444444-4444-4444-8444-000000000007', 'TC', '22222222-2222-4222-8222-000000000001'),
  ('44444444-4444-4444-8444-000000000008', 'CNS', '22222222-2222-4222-8222-000000000002'),
  ('44444444-4444-4444-8444-000000000009', 'TL', '22222222-2222-4222-8222-000000000002')
) as v(sid, role, team);
insert into app.stages (tenant_id, code, name_en, name_hi, position, kind) values
  ('11111111-1111-4111-8111-000000000001', 'new', 'New', 'New', 10, 'open'),
  ('11111111-1111-4111-8111-000000000001', 'contacted', 'Contacted', 'Contacted', 20, 'open'),
  ('11111111-1111-4111-8111-000000000001', 'qualified', 'Qualified', 'Qualified', 30, 'qualified'),
  ('11111111-1111-4111-8111-000000000001', 'lost', 'Lost', 'Lost', 40, 'closed');

-- The leads (K01 is the oldest in the range; all are live unless said):
--   K01 counsellor 1, team A, verified, a call 10 minutes in.            K02 counsellor 1, team A, verified, reached qualified, a call.
--   K03 counsellor 2, team A, not verified, a WhatsApp by staff.         K04 nobody's, team A, answered only through a duplicate K08.
--   K05 counsellor B, team B, verified, a call.                          K06 restricted (erasure).   K07 frozen.
--   K08 merged into K04, its call counts for K04.                         K09 counsellor 1, team A, never answered, 3 days old.
--   K10 deleted.   K11 counsellor 1, team A, made 40 days ago (the period before), verified.
insert into app.leads (id, tenant_id, enquiry_ref, first_name, last_name, phone_masked, phone_bidx, owner_id, team_id, stage, dob_declared, created_at, verified_at, duplicate_of, deleted_at, restricted_at, erasure_state, frozen_at) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'NA-27-K00001', 'Asha', 'Rao', '98xxxxxx01', 'ph-1', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '2000-01-01', now() - interval '6 days', now() - interval '6 days', null, null, null, 'none', null),
  ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000001', 'NA-27-K00002', 'Bala', 'Iyer', '98xxxxxx02', 'ph-2', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'qualified', '2000-01-02', now() - interval '5 days', now() - interval '5 days', null, null, null, 'none', null),
  ('77777777-7777-4777-8777-000000000003', '11111111-1111-4111-8111-000000000001', 'NA-27-K00003', 'Chitra', 'Nair', '98xxxxxx03', 'ph-3', '44444444-4444-4444-8444-000000000006', '22222222-2222-4222-8222-000000000001', 'contacted', '2000-01-03', now() - interval '4 days', null, null, null, null, 'none', null),
  ('77777777-7777-4777-8777-000000000004', '11111111-1111-4111-8111-000000000001', 'NA-27-K00004', 'Dev', 'Menon', '98xxxxxx04', 'ph-4', null, '22222222-2222-4222-8222-000000000001', 'new', '2000-01-04', now() - interval '3 days', null, null, null, null, 'none', null),
  ('77777777-7777-4777-8777-000000000005', '11111111-1111-4111-8111-000000000001', 'NA-27-K00005', 'Esha', 'Das', '98xxxxxx05', 'ph-5', '44444444-4444-4444-8444-000000000008', '22222222-2222-4222-8222-000000000002', 'new', '2000-01-05', now() - interval '3 days', now() - interval '3 days', null, null, null, 'none', null),
  ('77777777-7777-4777-8777-000000000006', '11111111-1111-4111-8111-000000000001', 'NA-27-K00006', 'Farah', 'Khan', '98xxxxxx06', 'ph-6', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'qualified', '2000-01-06', now() - interval '4 days', now() - interval '4 days', null, null, now() - interval '1 day', 'restricted', null),
  ('77777777-7777-4777-8777-000000000007', '11111111-1111-4111-8111-000000000001', 'NA-27-K00007', 'Gita', 'Pillai', '98xxxxxx07', 'ph-7', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '2000-01-07', now() - interval '4 days', now() - interval '4 days', null, null, null, 'none', now() - interval '1 day'),
  ('77777777-7777-4777-8777-000000000008', '11111111-1111-4111-8111-000000000001', 'NA-27-K00008', 'Dev', 'Menon', '98xxxxxx04', 'ph-4', null, '22222222-2222-4222-8222-000000000001', 'new', '2000-01-04', now() - interval '3 days', null, '77777777-7777-4777-8777-000000000004', null, null, 'none', null),
  ('77777777-7777-4777-8777-000000000009', '11111111-1111-4111-8111-000000000001', 'NA-27-K00009', 'Hari', 'Sen', '98xxxxxx09', 'ph-9', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '2000-01-09', now() - interval '3 days', null, null, null, null, 'none', null),
  ('77777777-7777-4777-8777-000000000010', '11111111-1111-4111-8111-000000000001', 'NA-27-K00010', 'Indu', 'Roy', '98xxxxxx10', 'ph-10', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '2000-01-10', now() - interval '4 days', now() - interval '4 days', null, now() - interval '1 day', null, 'none', null),
  ('77777777-7777-4777-8777-000000000011', '11111111-1111-4111-8111-000000000001', 'NA-27-K00011', 'Jaya', 'Bose', '98xxxxxx11', 'ph-11', '44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-000000000001', 'new', '2000-01-11', now() - interval '40 days', now() - interval '40 days', null, null, null, 'none', null);
-- A call or message by staff, a stage change.
insert into app.interactions (tenant_id, lead_id, kind, direction, delivery_status, actor_id, actor_kind, detail, occurred_at) values
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'call', 'outbound', null, '44444444-4444-4444-8444-000000000005', 'staff', '{}', now() - interval '6 days' + interval '10 minutes'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000002', 'call', 'outbound', null, '44444444-4444-4444-8444-000000000005', 'staff', '{}', now() - interval '5 days' + interval '20 minutes'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000002', 'stage_change', null, null, '44444444-4444-4444-8444-000000000005', 'staff', '{"from":"new","to":"qualified"}', now() - interval '4 days'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000003', 'whatsapp', 'outbound', 'sent', '44444444-4444-4444-8444-000000000006', 'staff', '{}', now() - interval '4 days' + interval '30 minutes'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000008', 'call', 'outbound', null, '44444444-4444-4444-8444-000000000005', 'staff', '{}', now() - interval '3 days' + interval '5 minutes'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000005', 'call', 'outbound', null, '44444444-4444-4444-8444-000000000008', 'staff', '{}', now() - interval '3 days' + interval '15 minutes'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000006', 'call', 'outbound', null, '44444444-4444-4444-8444-000000000005', 'staff', '{}', now() - interval '4 days' + interval '5 minutes'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000006', 'stage_change', null, null, '44444444-4444-4444-8444-000000000005', 'staff', '{"from":"new","to":"qualified"}', now() - interval '3 days'),
  ('11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000007', 'call', 'outbound', null, '44444444-4444-4444-8444-000000000005', 'staff', '{}', now() - interval '4 days' + interval '5 minutes');

-- ---- A. before the first refresh: who and where are live, the slow facts are not there yet -----------------------------------------------

select is(pg_temp.kpis('44444444-4444-4444-8444-000000000001'), '6/3/0/1', 'before any refresh the director sees the enquiries and the verified, nobody contacted yet (that needs the snapshot), and the one profile already in a qualified stage');
create temp table before_refresh as select pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select api.overview() ->> 'as_of'$$)::timestamptz as at;
select is((select at is not null from before_refresh), true, 'the figures say when the snapshot was last taken');

select is((select count(*) from app.overview_leads), 0::bigint, 'the snapshot starts empty');
select is(pg_temp.val(null, 'aal2', $$select api.svc_refresh_overview()::text$$), 'error:42501', 'an unauthenticated caller cannot refresh it');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select api.svc_refresh_overview()::text$$), 'error:42501', 'nor can the director: only the worker, with the service key, does');
set local role service_role;
select api.svc_refresh_overview();
reset role;
select is((select pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select api.overview() ->> 'as_of'$$)::timestamptz > (select at from before_refresh)), true, 'the worker refreshes it, and the "as of" time moves');
select is((select count(*) from app.overview_leads), 7::bigint, 'seven live profiles are in the snapshot: not the restricted, frozen, deleted or merged ones, and not nothing');
select is((select count(*) from app.overview_leads where lead_id in ('77777777-7777-4777-8777-000000000006', '77777777-7777-4777-8777-000000000007', '77777777-7777-4777-8777-000000000008', '77777777-7777-4777-8777-000000000010')), 0::bigint, 'the restricted, the frozen, the merged and the deleted profile are not in it');

-- ---- A. what each role sees -------------------------------------------------------------------------------------------------------------

select is(pg_temp.kpis('44444444-4444-4444-8444-000000000001'), '6/3/5/1', 'the director sees the college: 6 enquiries, 3 verified, 5 contacted (K04 through its merged duplicate), 1 qualified');
select is(pg_temp.kpis('44444444-4444-4444-8444-000000000002'), '6/3/5/1', 'the leadership viewer sees the same figures');
select is(pg_temp.kpis('44444444-4444-4444-8444-000000000003'), '6/3/5/1', 'the administrator too');
select is(pg_temp.kpis('44444444-4444-4444-8444-000000000010'), '6/3/5/1', 'and the DPO');
select is(pg_temp.kpis('44444444-4444-4444-8444-000000000004'), '5/2/4/1', 'team A''s leader sees team A: K05 of team B is not theirs');
select is(pg_temp.kpis('44444444-4444-4444-8444-000000000009'), '1/1/1/0', 'team B''s leader sees only K05');
select is(pg_temp.kpis('44444444-4444-4444-8444-000000000005'), '3/2/2/1', 'counsellor 1 sees their own three: K01, K02, K09');
select is(pg_temp.kpis('44444444-4444-4444-8444-000000000006'), '1/0/1/0', 'counsellor 2 sees only K03');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select concat_ws('/', o #>> '{previous,leads}', o #>> '{previous,verified}', o #>> '{previous,contacted}') from (select api.overview() as o) x$$), '1/1/0', 'the period before has K11 only: 1 enquiry, 1 verified, none contacted');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select concat_ws('/', o #>> '{alerts,untouched}', o #>> '{alerts,unassigned}') from (select api.overview() as o) x$$), '2/1', 'alerts look at every live profile as it is now: K09 and K11 have waited over a day with no answer, K04 has no owner');

-- ---- B. each figure equals the rows of its list ---------------------------------------------------------------------------------------------

select is(pg_temp.drill('44444444-4444-4444-8444-000000000001', 'leads'), 'NA-27-K00001,NA-27-K00002,NA-27-K00003,NA-27-K00004,NA-27-K00005,NA-27-K00009', 'the director''s enquiry list is the six enquiries');
select is(pg_temp.drill('44444444-4444-4444-8444-000000000001', 'contacted'), 'NA-27-K00001,NA-27-K00002,NA-27-K00003,NA-27-K00004,NA-27-K00005', 'the contacted list: K09 is not in it');
select is(pg_temp.drill('44444444-4444-4444-8444-000000000004', 'verified'), 'NA-27-K00001,NA-27-K00002', 'team A''s leader sees their two verified');
select is(pg_temp.drill('44444444-4444-4444-8444-000000000005', 'qualified'), 'NA-27-K00002', 'counsellor 1''s qualified list is K02');
select is(pg_temp.drill('44444444-4444-4444-8444-000000000003', 'leads'), 'NA-27-K00001,NA-27-K00002,NA-27-K00003,NA-27-K00004,NA-27-K00005,NA-27-K00009', 'the administrator''s list, a limited grant, is the same six');

-- For every role that may open a list and every figure, the figure equals the number of rows in its list.
select is(
  (select count(*) from (values ('44444444-4444-4444-8444-000000000001'), ('44444444-4444-4444-8444-000000000003'), ('44444444-4444-4444-8444-000000000004'),
                               ('44444444-4444-4444-8444-000000000005'), ('44444444-4444-4444-8444-000000000006'), ('44444444-4444-4444-8444-000000000009')) r(sub)
   cross join (values ('leads'), ('verified'), ('contacted'), ('qualified')) k(kind)
   where pg_temp.val(r.sub::uuid, 'aal2', format($$select (api.overview() #>> %L)$$, array['current', k.kind])) is distinct from
         pg_temp.val(r.sub::uuid, 'aal2', format($$select (api.overview_drill(%L) ->> 'total')$$, k.kind))),
  0::bigint, 'every figure equals the row count of its list: 6 roles, 4 figures, none differs');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select jsonb_array_length(api.overview_drill('leads', null, null, null, 2, 0) -> 'rows')::text$$), '2', 'a page holds as many rows as asked');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.overview_drill('leads', null, null, null, 2, 0) ->> 'total')$$), '6', 'and the total is the whole list, not the page');

-- ---- C. figures without rows, refusals ---------------------------------------------------------------------------------------------------------

select is(pg_temp.drill('44444444-4444-4444-8444-000000000002', 'leads'), 'no_drill', 'the leadership viewer is refused a list: figures only');
select is(pg_temp.drill('44444444-4444-4444-8444-000000000010', 'leads'), 'no_drill', 'so is the DPO');
select is((select count(*) from app.audit_log where action = 'access_denied' and detail ->> 'kind' = 'overview_drill'), 2::bigint, 'each refusal is in the audit log');
select is(pg_temp.val('44444444-4444-4444-8444-000000000007', 'aal2', $$select api.overview() ->> 'code'$$), 'not_permitted', 'a tele-caller holds no report right: refused, with a code');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal1', $$select api.overview() ->> 'code'$$), 'mfa_required', 'a second factor is needed for figures');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal1', $$select api.overview_drill('leads') ->> 'code'$$), 'mfa_required', 'and for a list');
select is(pg_temp.val(null, 'aal2', $$select api.overview() ->> 'code'$$), 'error:42501', 'anonymous callers cannot call it at all');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select api.overview_drill('nonsense') ->> 'code'$$), 'bad_kind', 'an unknown figure is refused');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select api.overview('2026-02-01', '2026-01-01') ->> 'code'$$), 'bad_range', 'a range that ends before it starts is refused');

-- ---- D. a profile that became restricted, frozen, deleted or merged after the last refresh -------------------------------------------------

update app.leads set restricted_at = now(), erasure_state = 'restricted' where id = '77777777-7777-4777-8777-000000000002';
update app.leads set frozen_at = now() where id = '77777777-7777-4777-8777-000000000003';
update app.leads set deleted_at = now() where id = '77777777-7777-4777-8777-000000000009';
select is(pg_temp.kpis('44444444-4444-4444-8444-000000000001'), '3/2/3/0', 'before the next refresh the director''s figures already drop the restricted, the frozen and the deleted profile');
select is(pg_temp.drill('44444444-4444-4444-8444-000000000001', 'leads'), 'NA-27-K00001,NA-27-K00004,NA-27-K00005', 'and so does the list: K02, K03 and K09 are gone from it');
select is(pg_temp.kpis('44444444-4444-4444-8444-000000000005'), '1/1/1/0', 'counsellor 1''s figures drop theirs too');
select is(pg_temp.drill('44444444-4444-4444-8444-000000000005', 'qualified'), 'none', 'their qualified list is empty now');
update app.leads set restricted_at = null, erasure_state = 'none', frozen_at = null, deleted_at = null where id in ('77777777-7777-4777-8777-000000000002', '77777777-7777-4777-8777-000000000003', '77777777-7777-4777-8777-000000000009');

-- A profile moved to another team stops being the old team's at once.
update app.leads set team_id = '22222222-2222-4222-8222-000000000002', owner_id = '44444444-4444-4444-8444-000000000008' where id = '77777777-7777-4777-8777-000000000003';
select is(pg_temp.kpis('44444444-4444-4444-8444-000000000004'), '4/2/3/1', 'a lead moved to team B leaves team A''s figures at once');
select is(pg_temp.kpis('44444444-4444-4444-8444-000000000009'), '2/1/2/0', 'and joins team B''s');
update app.leads set team_id = '22222222-2222-4222-8222-000000000001', owner_id = '44444444-4444-4444-8444-000000000006' where id = '77777777-7777-4777-8777-000000000003';

-- ---- E. a list shows no contact --------------------------------------------------------------------------------------------------------------

select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (select string_agg(k, ',' order by k) from (select distinct jsonb_object_keys(r) k from jsonb_array_elements(api.overview_drill('leads') -> 'rows') r) x)$$),
  'created_at,days_in_stage,enquiry_ref,first_name,last_name,lead_id,owner_name,stage,stage_name_en,stage_name_hi', 'a row holds a name, a reference, the stage, the owner and the dates: no phone, email or address key');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.overview_drill('leads')::text ~ '98xxxxxx')::text$$), 'false', 'and no masked number slipped in as a value');

-- ---- F. "qualified" is the college's own stage ---------------------------------------------------------------------------------------------------

update app.stages set active = false where kind = 'qualified';
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select (api.overview() #>> '{current,qualified}') is null and (api.overview() ->> 'qualified_defined')::boolean = false$$), 'true', 'with no qualified stage defined the figure is null and the page is told why, never zero');
update app.stages set active = true where kind = 'qualified';
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select api.overview() #>> '{current,qualified}'$$), '1', 'and with it defined again the figure is back');

select * from finish();
rollback;
