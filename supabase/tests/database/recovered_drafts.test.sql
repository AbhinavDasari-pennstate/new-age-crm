-- R2-M3 T4: the Overview's recovered drafts, worked out by hand. An application left unfinished in the period and sent later counts as
-- recovered; a restricted, frozen, deleted or merged profile is in neither number; each role sees its own scope.
begin;
select plan(7);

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

-- One caller's figure as 'recovered/abandoned'.
create function pg_temp.drafts(p_sub uuid, p_from date default null) returns text
language sql as $fn$
  select pg_temp.val(p_sub, 'aal2', format($$select coalesce(nullif(concat_ws('/', o #>> '{drafts,recovered}', o #>> '{drafts,abandoned}'), ''), o ->> 'code') from (select api.overview(%L) as o) x$$, p_from))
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
insert into app.programmes (id, tenant_id, name, level) values ('33333333-3333-4333-8333-000000000001', '11111111-1111-4111-8111-000000000001', 'BSc', 'UG');
insert into app.intakes (id, tenant_id, academic_year, opens_on, closes_on) values
  ('eeeeeeee-eeee-4eee-8eee-000000000001', '11111111-1111-4111-8111-000000000001', '2027-28', (now() - interval '60 days')::date, (now() + interval '60 days')::date);

-- K01 counsellor 1 sent after leaving it: recovered.   K02 counsellor 1 still a draft.   K03 counsellor 2 recovered.   K04 nobody's, team A, a draft.
-- K05 team B, a draft.   K06 restricted, K07 frozen, K08 merged, K10 deleted: all sent later, all out.   K09 sent before it could be left: no row.
-- K11 counsellor 1, left 40 days ago and sent since: in a longer period only.
create function pg_temp.draft(n integer, p_left integer, p_sent boolean) returns void language plpgsql as $fn$
declare
  v_lead uuid := ('77777777-7777-4777-8777-' || lpad(n::text, 12, '0'))::uuid;
  v_app uuid := ('abababab-abab-4bab-8bab-' || lpad(n::text, 12, '0'))::uuid;
begin
  insert into app.applications (id, tenant_id, lead_id, intake_id, programme_ids, status, submitted_at)
  values (v_app, '11111111-1111-4111-8111-000000000001', v_lead, 'eeeeeeee-eeee-4eee-8eee-000000000001', array['33333333-3333-4333-8333-000000000001']::uuid[],
    case when p_sent then 'submitted' else 'draft' end, case when p_sent then now() - interval '1 hour' end);
  if p_left is not null then
    insert into app.abandoned_drafts (application_id, tenant_id, lead_id, abandoned_at)
    values (v_app, '11111111-1111-4111-8111-000000000001', v_lead, now() - make_interval(days => p_left));
  end if;
end
$fn$;
select pg_temp.draft(v.n, v.d, v.s) from (values (1, 5, true), (2, 5, false), (3, 4, true), (4, 3, false), (5, 3, false),
  (6, 4, true), (7, 4, true), (8, 3, true), (9, null::integer, true), (10, 4, true), (11, 40, true)) v(n, d, s);

select is(pg_temp.drafts('44444444-4444-4444-8444-000000000001'), '2/5', 'the director: K01 and K03 of K01 to K05');
select is(pg_temp.drafts('44444444-4444-4444-8444-000000000004'), '2/4', 'the team A leader sees team A only');
select is(pg_temp.drafts('44444444-4444-4444-8444-000000000009'), '0/1', 'the team B leader sees team B only');
select is(pg_temp.drafts('44444444-4444-4444-8444-000000000005'), '1/2', 'a counsellor sees their own');
select is(pg_temp.drafts('44444444-4444-4444-8444-000000000001', (now() - interval '60 days')::date), '3/6', 'a longer period takes in the one left 40 days ago');
select is(pg_temp.drafts('44444444-4444-4444-8444-000000000001', (now() at time zone 'Asia/Kolkata')::date + 1), 'bad_range', 'a bad period is refused, with no figure');
select is(pg_temp.drafts('44444444-4444-4444-8444-000000000010'), '2/5', 'the DPO sees the two counts for the college, as the funnel');

select * from finish();
rollback;
