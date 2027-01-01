-- R2-M6 T2: the fee schedule of an intake. setup.manage with the second factor; a schedule shared by two intakes is copied first; a zero
-- application fee moves the applications that were waiting for it on to scrutiny.
begin;
select plan(35);

create function pg_temp.val(p_sub uuid, p_stmt text, p_aal text default 'aal2') returns text language plpgsql as $fn$
declare v text; v_state text; v_role text := case when p_sub is null then 'anon' else 'authenticated' end;
begin
  perform set_config('request.jwt.claims', jsonb_strip_nulls(jsonb_build_object('role', v_role, 'sub', p_sub, 'aal', p_aal))::text, true);
  begin
    execute format('set local role %I', v_role);
    execute p_stmt into v;
    reset role;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate;
    reset role;
    v := 'error:' || v_state;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v;
end $fn$;
create function pg_temp.svc(p_stmt text) returns text language plpgsql as $fn$
declare v text; v_state text;
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  begin
    set local role service_role;
    execute p_stmt into v;
    reset role;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate;
    reset role;
    v := 'error:' || v_state;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v;
end $fn$;

-- Staff s(n): 1 director, 2 accounts officer, 3 another, 4 team A leader, 5 counsellor (team A, owns leads 1, 2, 4), 6 merit officer of programme 1,
-- 7 leadership, 8 scrutiny, 9 administrator, 10 data protection, 11 tele-caller. Holders h(1) the student of profile 1, h(2) the parent of 2, h(6) a stranger.
create function pg_temp.s(n int) returns uuid language sql immutable as $$ select ('44444444-4444-4444-8444-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.h(n int) returns uuid language sql immutable as $$ select ('55555555-5555-4555-8555-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.l(n int) returns uuid language sql immutable as $$ select ('77777777-7777-4777-8777-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.a(n int) returns uuid language sql immutable as $$ select ('abababab-abab-4bab-8bab-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.i(n int) returns uuid language sql immutable as $$ select ('eeeeeeee-eeee-4eee-8eee-' || lpad(n::text, 12, '0'))::uuid $$;

insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id, parent_path_signoff_ref) values (true, '11111111-1111-4111-8111-000000000001', 'LAW-1');
insert into app.programmes (id, tenant_id, name, level) values
  ('33333333-3333-4333-8333-000000000001', '11111111-1111-4111-8111-000000000001', 'BSc', 'UG'),
  ('33333333-3333-4333-8333-000000000002', '11111111-1111-4111-8111-000000000001', 'BCom', 'UG');
insert into app.teams (id, tenant_id, name) values ('22222222-2222-4222-8222-000000000001', '11111111-1111-4111-8111-000000000001', 'Team A');
insert into auth.users (id, email) select pg_temp.s(n), 's' || n || '@po.invalid' from generate_series(1, 11) n;
insert into auth.users (id, email) select pg_temp.h(n), 'h' || n || '@po.invalid' from unnest(array[1, 2, 6]) n;
insert into app.staff_users (id, tenant_id, name) select pg_temp.s(n), '11111111-1111-4111-8111-000000000001', 'Staff ' || n from generate_series(1, 11) n;
insert into app.memberships (tenant_id, staff_user_id, role_id, team_id, programme_ids, queue_stages)
select '11111111-1111-4111-8111-000000000001', pg_temp.s(v.n), (select id from app.roles where code = v.role), v.team::uuid, v.progs::uuid[], v.stages::text[]
from (values (1, 'DIR', null, '{}', '{}'), (2, 'ACC', null, '{}', '{}'), (3, 'ACC', null, '{}', '{}'),
  (4, 'TL', '22222222-2222-4222-8222-000000000001', '{}', '{}'), (5, 'CNS', '22222222-2222-4222-8222-000000000001', '{}', '{}'),
  (6, 'MOF', null, '{33333333-3333-4333-8333-000000000001}', '{}'), (7, 'LDR', null, '{}', '{}'), (8, 'SCR', null, '{33333333-3333-4333-8333-000000000001}', '{submitted}'),
  (9, 'ADM', null, '{}', '{}'), (10, 'DPO', null, '{}', '{}'), (11, 'TC', '22222222-2222-4222-8222-000000000001', '{33333333-3333-4333-8333-000000000001}', '{new}')
) v(n, role, team, progs, stages);
insert into app.account_holders (id, tenant_id, kind) values (pg_temp.h(1), '11111111-1111-4111-8111-000000000001', 'self'),
  (pg_temp.h(2), '11111111-1111-4111-8111-000000000001', 'parent'), (pg_temp.h(6), '11111111-1111-4111-8111-000000000001', 'self');
update app.account_holders set interim_ref = 'INT-1', interim_verified_at = now() where kind = 'parent';
insert into app.fee_schedules (id, tenant_id, name) values ('f5f5f5f5-0000-4000-8000-000000000001', '11111111-1111-4111-8111-000000000001', 'Fees');
insert into app.fee_items (tenant_id, fee_schedule_id, kind, amount_paise) values
  ('11111111-1111-4111-8111-000000000001', 'f5f5f5f5-0000-4000-8000-000000000001', 'application_fee', 50000);
insert into app.intakes (id, tenant_id, academic_year, opens_on, fee_schedule_id) values (pg_temp.i(1), '11111111-1111-4111-8111-000000000001', '2027-28', current_date - 1, 'f5f5f5f5-0000-4000-8000-000000000001');
insert into app.leads (id, tenant_id, enquiry_ref, first_name, last_name, owner_id, team_id, dob_declared)
select pg_temp.l(n), '11111111-1111-4111-8111-000000000001', 'NA-27-PO' || lpad(n::text, 4, '0'), 'Pay' || n, 'Er' || n,
  case when n in (1, 2, 4) then pg_temp.s(5) end, case when n in (1, 2, 4) then '22222222-2222-4222-8222-000000000001'::uuid end,
  case when n = 2 then (current_date - interval '12 years')::date else date '2000-01-01' end
from generate_series(1, 6) n;
insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view, can_pay, consent_giver) values
  ('11111111-1111-4111-8111-000000000001', pg_temp.h(1), pg_temp.l(1), 'self', true, true, true, true),
  ('11111111-1111-4111-8111-000000000001', pg_temp.h(2), pg_temp.l(2), 'parent', true, true, true, true);
insert into app.applications (id, tenant_id, lead_id, intake_id, programme_ids, status, application_number, submitted_at)
select pg_temp.a(n), '11111111-1111-4111-8111-000000000001', pg_temp.l(n), pg_temp.i(1),
  array[case when n in (3, 5) then '33333333-3333-4333-8333-000000000002' else '33333333-3333-4333-8333-000000000001' end]::uuid[],
  'submitted', 'NA-A27-' || lpad(n::text, 6, '0'), now()
from generate_series(1, 6) n;
-- Offers for the admission fee: 1 accepted, 3 issued, 5 past its date.
insert into app.offers (tenant_id, application_id, programme_id, status, fee_due_paise, expires_at)
values ('11111111-1111-4111-8111-000000000001', pg_temp.a(1), '33333333-3333-4333-8333-000000000001', 'accepted', 2000000, now() + interval '10 days'),
  ('11111111-1111-4111-8111-000000000001', pg_temp.a(3), '33333333-3333-4333-8333-000000000002', 'issued', 2000000, now() + interval '10 days'),
  ('11111111-1111-4111-8111-000000000001', pg_temp.a(5), '33333333-3333-4333-8333-000000000002', 'issued', 2000000, now() - interval '1 day');

create function pg_temp.save(p_staff int, p_intake int, p_app bigint, p_adm bigint, p_aal text default 'aal2') returns text
language sql as $fn$ select pg_temp.val(pg_temp.s(p_staff), format($$select api.save_intake_fees(pg_temp.i(%s), %L, %L) ->> 'status'$$, p_intake, p_app, p_adm), p_aal) $fn$;
create function pg_temp.fees(p_intake int) returns text language sql stable as $$
  select coalesce(sum(f.amount_paise) filter (where f.kind = 'application_fee'), 0) || '/' || coalesce(sum(f.amount_paise) filter (where f.kind = 'admission_fee'), 0)
  from app.intakes i left join app.fee_items f on f.fee_schedule_id = i.fee_schedule_id and f.deleted_at is null where i.id = pg_temp.i(p_intake) $$;

select is(pg_temp.save(s.n, 1, 100, 100), 'no_access', 'staff ' || s.n || ' may not set fees') from unnest(array[1, 2, 4, 5, 6, 7, 8, 10, 11]) s(n);
select is(pg_temp.val(pg_temp.h(1), $$select api.save_intake_fees(pg_temp.i(1), 1, 1) ->> 'status'$$), 'no_access', 'nor the applicant');
select is(pg_temp.val(pg_temp.s(1), $$select api.fee_settings() ->> 'code'$$), 'no_access', 'nor read them');
select is(pg_temp.save(9, 1, 100, 100, 'aal1'), 'mfa_required', 'with the second factor');
select is(pg_temp.val(pg_temp.s(9), $$select api.fee_settings() ->> 'code'$$, 'aal1'), 'mfa_required', 'to read them too');
select is(pg_temp.fees(1), '50000/0', 'nothing changed');
select is(pg_temp.save(9, 1, -1, 0), 'bad_input', 'not below zero');
select is(pg_temp.save(9, 1, 100000001, 0), 'bad_input', 'nor above ten lakh rupees');
select is(pg_temp.save(9, 1, 0, 100000001), 'bad_input', 'the admission fee too');
select is(pg_temp.save(9, 9, 1, 1), 'not_found', 'no such intake');

-- A second intake shares the schedule.
insert into app.intakes (id, tenant_id, academic_year, opens_on, fee_schedule_id) values (pg_temp.i(2), '11111111-1111-4111-8111-000000000001', '2028-29', current_date + 300, 'f5f5f5f5-0000-4000-8000-000000000001');
insert into app.payments (tenant_id, application_id, payer, purpose, amount_paise, razorpay_order_id) values ('11111111-1111-4111-8111-000000000001', pg_temp.a(1), 'applicant', 'application_fee', 50000, 'order_1');
select is(pg_temp.save(9, 1, 60000, 2500000), 'saved', 'saved');
select is(pg_temp.fees(1) || ' ' || pg_temp.fees(2), '60000/2500000 50000/0', 'this intake has its own copy, the other keeps its fees');
select is((select amount_paise from app.payments where razorpay_order_id = 'order_1'), 50000::bigint, 'a payment already made keeps its amount');
select is(pg_temp.val(pg_temp.s(9), $$select string_agg(x ->> 'academic_year' || ':' || coalesce(x ->> 'application_fee_paise', '0') || ':' || coalesce(x ->> 'admission_fee_paise', '0') || ':' || (x ->> 'waiting'), ',' order by x ->> 'academic_year')
  from jsonb_array_elements(api.fee_settings() -> 'intakes') x$$), '2027-28:60000:2500000:' || (select count(*) from app.applications where intake_id = pg_temp.i(1) and status = 'submitted') || ',2028-29:50000:0:0',
  'and reads them, with how many applications wait for the fee');
select is(pg_temp.val(pg_temp.s(9), $$select (r ->> 'online') || ':' || coalesce(r ->> 'gst_percent', 'off') from (select api.fee_settings() r) x$$), 'false:off', 'online payment and tax are off');
select is(pg_temp.save(9, 1, 60000, 2500000), 'saved', 'saving the same again');
select is((select count(*) from app.fee_schedules), 2::bigint, 'makes no further copy');

-- An intake with no schedule gets one.
insert into app.intakes (id, tenant_id, academic_year, opens_on) values (pg_temp.i(3), '11111111-1111-4111-8111-000000000001', '2029-30', current_date + 600);
select is(pg_temp.save(9, 3, 70000, null), 'saved', 'made when missing');
select is(pg_temp.fees(3), '70000/0', 'with the fee');

-- No application fee: waiting applications move on.
select is(pg_temp.save(9, 1, null, 2500000), 'saved', 'no application fee');
select is(pg_temp.fees(1), '0/2500000', 'none');
select is((select count(*) from app.applications where status = 'under_scrutiny'), 6::bigint, 'every submitted application of the intake moved on');
select is((select count(*) from app.application_status_history where reason = 'no_application_fee' and from_status = 'submitted' and to_status = 'under_scrutiny' and actor_id = pg_temp.s(9)), 6::bigint, 'each with its history row');
select is(pg_temp.save(9, 1, 0, 0), 'saved', 'no fees at all');
select is(pg_temp.fees(1), '0/0', 'none');
select is((select count(*) from app.application_status_history where reason = 'no_application_fee'), 6::bigint, 'nothing moves twice');
select is((select count(*) from app.audit_log where action = 'access_denied' and detail ->> 'kind' = 'fee_setup') > 0, true, 'refusals are written');

select * from finish();
rollback;
