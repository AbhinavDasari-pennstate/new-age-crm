-- R2-M6 T2: the nightly check. What the gateway has and we do not, or the other way round, is found the next morning, once.
--   A. which days are due
--   B. a clean day, and a missed capture the recovery took in
--   C. one gap of each kind, the same day twice, closing
--   D. a failed run, who reads it, closing by hand
begin;
select plan(96);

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

create function pg_temp.due(p_at text) returns text language sql as $$ select pg_temp.svc(format($q$select api.svc_reconcile_due(%L::timestamptz)::text$q$, p_at)) $$;
create function pg_temp.days(p_at text) returns text language sql as $$
  select (pg_temp.due(p_at)::jsonb ->> 'on') || ' ' || coalesce((select string_agg(d, ',' order by d) from jsonb_array_elements_text(pg_temp.due(p_at)::jsonb -> 'days') d), '-') $$;
create function pg_temp.pay(n int, p_id text, p_order text, p_status text default 'captured', p_at timestamptz default null, p_amount bigint default 50000, p_app int default null) returns void
language sql as $$
  insert into app.payments (tenant_id, application_id, payer, purpose, amount_paise, status, method, razorpay_payment_id, razorpay_order_id, captured_at, created_at, receipt_number)
  values ('11111111-1111-4111-8111-000000000001', pg_temp.a(coalesce(p_app, n)), 'applicant', 'application_fee', p_amount, p_status, 'upi', p_id, p_order,
    case when p_status in ('captured', 'duplicate', 'refunded') then p_at end, coalesce(p_at, now()), case when p_status in ('captured', 'refunded') then 'NA-R27-1' || lpad(n::text, 5, '0') end) $$;
-- More applications, one for each case.
insert into app.leads (id, tenant_id, enquiry_ref, first_name, last_name, dob_declared)
select pg_temp.l(n), '11111111-1111-4111-8111-000000000001', 'NA-27-RC' || lpad(n::text, 4, '0'), 'Rec' || n, 'On' || n, date '2000-01-01' from generate_series(11, 30) n;
insert into app.applications (id, tenant_id, lead_id, intake_id, programme_ids, status, application_number, submitted_at)
select pg_temp.a(n), '11111111-1111-4111-8111-000000000001', pg_temp.l(n), pg_temp.i(1), array['33333333-3333-4333-8333-000000000001']::uuid[], 'submitted', 'NA-A27-' || lpad(n::text, 6, '0'), now()
from generate_series(11, 30) n;

-- ---- A. what is due ---------------------------------------------------------------------------------------------------------
select is(pg_temp.days('2027-03-20 03:00+05:30'), 'false -', 'nothing while payments are off and nothing was ordered');
select pg_temp.pay(11, null, 'order_due', 'created', '2027-03-05 12:00+05:30');
select is(pg_temp.days('2027-03-05 23:00+05:30'), 'true -', 'the day of the first order is not finished');
select is(pg_temp.days('2027-03-06 01:59+05:30'), 'true -', 'and it is due only from two o''clock in India');
select is(pg_temp.days('2027-03-06 02:00+05:30'), 'true 2027-03-05', 'then it is');
select is(pg_temp.days('2027-03-20 03:00+05:30'), 'true 2027-03-19', 'yesterday when nothing was ever done');
select is(pg_temp.svc($$select api.svc_reconcile_failed('2027-03-10', 'timeout', '2027-03-11 02:00+05:30') ->> 'status'$$), 'noted', 'a failed run is noted');
select is(pg_temp.days('2027-03-20 03:00+05:30'), 'true 2027-03-10,2027-03-11,2027-03-12,2027-03-13,2027-03-14,2027-03-15,2027-03-16', 'a failed day is not lost, and at most seven a time');
update app.payment_checks set status = 'done' where day = '2027-03-10';
select is(pg_temp.days('2027-03-14 03:00+05:30'), 'true 2027-03-11,2027-03-12,2027-03-13', 'each finished day with no check done, oldest first');
select is(pg_temp.days('2027-03-11 03:00+05:30'), 'true -', 'and none twice');
select is(pg_temp.days('2027-05-01 03:00+05:30'), 'false -', 'off again after thirty days with no order');
update app.settings set payments_ready_ref = 'OWNER-1';
select is(pg_temp.days('2027-05-01 03:00+05:30'), 'true 2027-03-11,2027-03-12,2027-03-13,2027-03-14,2027-03-15,2027-03-16,2027-03-17', 'on while payments are on');

-- A night that failed stays due until it is checked, however many later ones passed.
delete from app.payment_checks;
create function pg_temp.night(p_day date, p_ok boolean) returns text language sql as $$
  select pg_temp.svc(case when p_ok then format($q$select api.svc_reconcile(%L, '[]', '[]', 0, '2027-03-20 03:00+05:30') ->> 'status'$q$, p_day)
    else format($q$select api.svc_reconcile_failed(%L, 'timeout', '2027-03-20 03:00+05:30') ->> 'status'$q$, p_day) end) $$;
create function pg_temp.failed_gap() returns text language sql as $$
  select coalesce(string_agg(gateway_payment_id || ':' || coalesce(closed_how, 'open'), ','), '-') from app.payment_gaps where kind = 'check_failed' $$;
select is(pg_temp.night('2027-03-13', false) || pg_temp.night('2027-03-14', true), 'noteddone', 'the 13th fails, the 14th passes');
select is(pg_temp.days('2027-03-16 03:00+05:30'), 'true 2027-03-13,2027-03-15', 'the 13th is due again, the 14th is not');
select is(pg_temp.night('2027-03-13', false) || pg_temp.night('2027-03-13', false), 'notednoted', 'the 13th fails twice more');
select is(pg_temp.failed_gap(), '2027-03-13:open', 'the third failure says so, though a later night passed');
select is(pg_temp.night('2027-03-15', true) || ' ' || pg_temp.failed_gap(), 'done 2027-03-13:open', 'another night passing does not close it');
select is(pg_temp.night('2027-03-13', true) || ' ' || pg_temp.failed_gap(), 'done 2027-03-13:matched', 'its own night does');
delete from app.payment_gaps;
delete from app.payment_checks;
delete from app.payments;

-- ---- B. a clean day and a recovery ------------------------------------------------------------------------------------------
create temp table k as select (now() at time zone 'Asia/Kolkata')::date - 1 as day, ((now() at time zone 'Asia/Kolkata')::date::timestamp + interval '3 hours') at time zone 'Asia/Kolkata' as now,
  ((now() at time zone 'Asia/Kolkata')::date - 1)::timestamp at time zone 'Asia/Kolkata' + interval '10 hours' as at;
grant select on k to service_role;
create function pg_temp.day() returns date language sql stable as $$ select day from k $$;
create function pg_temp.now() returns timestamptz language sql stable as $$ select now from k $$;
create function pg_temp.at(p_back int default 0) returns timestamptz language sql stable as $$ select at - make_interval(days => p_back) from k $$;
create function pg_temp.g(p_id text, p_order text, p_status text default 'captured', p_amount bigint default 50000, p_refunded bigint default 0, p_at timestamptz default null) returns jsonb
language sql stable as $$
  select jsonb_build_object('id', p_id, 'order_id', p_order, 'amount', p_amount, 'currency', 'INR', 'status', p_status, 'method', 'upi', 'captured', p_status in ('captured', 'refunded'),
    'amount_refunded', p_refunded, 'created_at', floor(extract(epoch from coalesce(p_at, pg_temp.at())))::bigint) $$;
create function pg_temp.st(p_ref text, p_amount bigint default 50000, p_type text default 'payment', p_id text default 'setl_1') returns jsonb
language sql stable as $$ select jsonb_build_object('type', p_type, 'payment_ref', p_ref, 'amount_paise', p_amount, 'settled_at', floor(extract(epoch from pg_temp.at()))::bigint, 'settlement_id', p_id) $$;
create function pg_temp.run(p_rows jsonb, p_settled jsonb default '[]', p_recovered int default 0, p_day date default null) returns jsonb
language sql as $$
  select pg_temp.svc(format($q$select api.svc_reconcile(%L, %L::jsonb, %L::jsonb, %s, %L)::text$q$, coalesce(p_day, pg_temp.day()), p_rows, p_settled, p_recovered, pg_temp.now()))::jsonb $$;
create function pg_temp.open() returns text language sql stable as $$
  select coalesce(string_agg(kind || ':' || coalesce(gateway_payment_id, ''), ',' order by kind, gateway_payment_id), '-') from app.payment_gaps where closed_at is null $$;

select pg_temp.pay(1, 'pay_1', 'order_1', 'captured', pg_temp.at());
select is((pg_temp.run(jsonb_build_array(pg_temp.g('pay_1', 'order_1')), jsonb_build_array(pg_temp.st('pay_1'))) - 'day')::text,
  '{"open": 0, "opened": 0, "status": "done", "our_count": 1, "gateway_count": 1}', 'a clean day');
select is(pg_temp.open(), '-', 'no gap');
select is((select settlement_id || ':' || (settled_at = to_timestamp(floor(extract(epoch from pg_temp.at()))))::text from app.payments where razorpay_payment_id = 'pay_1'), 'setl_1:true', 'the settlement is written on our payment');
select is((select status || ':' || gateway_count || ':' || gateway_paise || ':' || our_count || ':' || our_paise || ':' || recovered || ':' || gaps from app.payment_checks where day = pg_temp.day()), 'done:1:50000:1:50000:0:0', 'the figures of the night');
select is((select count(*) from app.audit_log where action = 'privileged_read' and detail ->> 'kind' = 'reconcile' and detail ->> 'day' = pg_temp.day()::text), 1::bigint, 'with one audit row');

-- The webhook missed a capture: the worker asks what is missing, applies it, and no gap is left.
select pg_temp.pay(12, null, 'order_12', 'created', pg_temp.at());
select is(pg_temp.svc(format($$select api.svc_reconcile_missing(%L::jsonb)::text$$, jsonb_build_array(pg_temp.g('pay_1', 'order_1'), pg_temp.g('pay_12', 'order_12'), pg_temp.g('pay_u', 'order_nobody'), pg_temp.g('pay_f', 'order_12', 'failed')))),
  '["pay_12"]', 'only ours that we have not taken in');
select is(pg_temp.svc(format($$select api.svc_apply_payment(%L::jsonb, null, %L) ->> 'status'$$, pg_temp.g('pay_12', 'order_12'), pg_temp.now())), 'captured', 'applied through the same door');
select is((pg_temp.run(jsonb_build_array(pg_temp.g('pay_1', 'order_1'), pg_temp.g('pay_12', 'order_12')), '[]', 1) ->> 'opened'), '0', 'a recovered capture is no gap');
select is((select recovered || ':' || our_count from app.payment_checks where day = pg_temp.day()), '1:2', 'counted as recovered');
select is((pg_temp.run(jsonb_build_array(pg_temp.g('pay_1', 'order_1'), pg_temp.g('pay_12', 'order_12'))) ->> 'opened'), '0', 'the same day again');
select is((select recovered || ':' || gaps from app.payment_checks where day = pg_temp.day()), '1:0', 'changes nothing');
select is((pg_temp.run(jsonb_build_array(pg_temp.g('pay_1', 'order_1'), pg_temp.g('pay_1', 'order_1'), pg_temp.g('pay_12', 'order_12'))) ->> 'gateway_count'), '2', 'a payment listed twice by the gateway''s pages counts once');
select is(pg_temp.svc($$select api.svc_reconcile_missing('[{"id":"x","email":"a"}]')::text$$), 'error:22023', 'a key not on the list is refused');
select is(pg_temp.svc(format($$select api.svc_reconcile(%L, %L::jsonb, '[]', 0, now())::text$$, pg_temp.day(), jsonb_build_array(pg_temp.g('p', 'o') || '{"vpa":"x"}'))), 'error:22023', 'in the comparing call too');
select is(pg_temp.svc(format($$select api.svc_reconcile(%L, '[]', %L::jsonb, 0, now())::text$$, pg_temp.day(), jsonb_build_array(pg_temp.st('p') || '{"card_network":"x"}'))), 'error:22023', 'and of a settlement');
select is(pg_temp.val(pg_temp.s(1), $$select api.svc_reconcile_due(now())::text$$), 'error:42501', 'only the server');

-- An authorisation the gateway gave back without ever capturing it took no money: not missing, not counted, no gap.
select pg_temp.pay(21, null, 'order_21', 'authorized', pg_temp.at());
create temp table uncaptured as select pg_temp.g('pay_x', 'order_21', 'refunded', 50000, 50000) || '{"captured": false}' as r;
grant select on uncaptured to service_role;
select is(pg_temp.svc(format($$select api.svc_reconcile_missing(%L::jsonb)::text$$, jsonb_build_array((select r from uncaptured)))), '[]', 'an uncaptured one given back is not missing');
select is((pg_temp.run(jsonb_build_array(pg_temp.g('pay_1', 'order_1'), pg_temp.g('pay_12', 'order_12'), (select r from uncaptured))) - 'day')::text,
  '{"open": 0, "opened": 0, "status": "done", "our_count": 2, "gateway_count": 2}', 'nor counted, and it opens no gap');
select is(pg_temp.svc(format($$select api.svc_reconcile_missing(%L::jsonb)::text$$, jsonb_build_array((select r from uncaptured) || '{"captured": true}'))), '["pay_x"]', 'one that was captured is still missing');
select is((pg_temp.run(jsonb_build_array(pg_temp.g('pay_1', 'order_1'), pg_temp.g('pay_12', 'order_12'), (select r from uncaptured) || '{"captured": true}')) ->> 'opened'), '1', 'and is still a gap');
select is(pg_temp.open(), 'not_recorded:pay_x', 'not recorded here');
-- Nothing else tells us that an authorisation went back, and its page would say "being confirmed" for good.
create function pg_temp.held(p_for interval) returns text language sql as $$
  update app.payments set updated_at = pg_temp.now() - p_for where razorpay_order_id = 'order_21';
  select pg_temp.run('[]');
  select status from app.payments where razorpay_order_id = 'order_21' $$;
select is(pg_temp.held('2 days 23 hours'), 'authorized', 'an authorisation can be captured for three days');
select is(pg_temp.held('3 days'), 'failed', 'after them it went back, so the night makes it a failed try');
delete from app.payment_gaps;

-- ---- C. one of each -----------------------------------------------------------------------------------------------------------
delete from app.payments;
delete from app.payment_checks;
select pg_temp.pay(1, 'pay_1', 'order_1', 'captured', pg_temp.at());
select pg_temp.pay(13, null, 'order_2', 'failed', pg_temp.at());                  -- not_recorded
select pg_temp.pay(14, 'pay_3', 'order_3', 'captured', pg_temp.at());             -- not_at_gateway
select pg_temp.pay(15, 'pay_4', 'order_4', 'captured', pg_temp.at());             -- wrong_amount
select pg_temp.pay(16, 'pay_5', 'order_5', 'captured', pg_temp.at());             -- refund_unknown
select pg_temp.pay(17, 'pay_6', 'order_6', 'duplicate', pg_temp.at(12));          -- refund_late
insert into app.refunds (tenant_id, application_id, payment_id, reason, amount_paise, status, created_at)
select '11111111-1111-4111-8111-000000000001', pg_temp.a(17), id, 'duplicate_capture', 50000, 'queued', pg_temp.at(12) from app.payments where razorpay_payment_id = 'pay_6';
update app.payments set settled_at = now() where razorpay_payment_id = 'pay_6';
select pg_temp.pay(18, null, 'order_7', 'created', pg_temp.at(1));                -- not_marked_paid (settled, never captured here)
select pg_temp.pay(19, 'pay_8', 'order_8', 'captured', pg_temp.at());             -- wrong_settlement
select pg_temp.pay(20, 'pay_9', 'order_9', 'captured', pg_temp.at(11));           -- settlement_late
create temp table day_rows as select jsonb_build_array(pg_temp.g('pay_1', 'order_1'), pg_temp.g('pay_u', 'order_nobody'), pg_temp.g('pay_2', 'order_2'), pg_temp.g('pay_4', 'order_4', 'captured', 40000),
  pg_temp.g('pay_5', 'order_5', 'refunded', 50000, 50000), pg_temp.g('pay_8', 'order_8'), pg_temp.g('pay_6', 'order_6', 'captured', 50000, 0, pg_temp.at(12))) as rows,
  jsonb_build_array(pg_temp.st('pay_1'), pg_temp.st('pay_7'), pg_temp.st('pay_8', 49000)) as settled;
grant select on day_rows to service_role;
create temp table alerts_before as select count(*) n from app.audit_log where action = 'alert';
create temp table first_run as select pg_temp.run((select rows from day_rows), (select settled from day_rows)) j;
select is((select j ->> 'opened' || ':' || (j ->> 'open') from first_run), '9:9', 'nine gaps, one of each');
select is(pg_temp.open(), 'not_at_gateway:pay_3,not_marked_paid:pay_7,not_recorded:pay_2,refund_late:pay_6,refund_unknown:pay_5,settlement_late:pay_9,unknown_payment:pay_u,wrong_amount:pay_4,wrong_settlement:pay_8', 'each kind once, each named');
select is((select count(*) - (select n from alerts_before) from app.audit_log where action = 'alert'), 9::bigint, 'one alert row for each');
select is((select gateway_count || ':' || gateway_paise || ':' || our_count || ':' || our_paise || ':' || gaps from app.payment_checks where day = pg_temp.day()),
  '6:290000:5:250000:9', 'the counts and sums of that day alone');
select is((select updated_at = now() from app.payments where razorpay_payment_id = 'pay_9'), true, 'writing a settlement does not move updated_at');
create temp table snap as select (select count(*) from app.payment_gaps) g, (select count(*) from app.audit_log where action = 'alert') a, (select row(gateway_count, our_count, recovered, gaps, finished_at)::text from app.payment_checks) c;
select is(pg_temp.run((select rows from day_rows), (select settled from day_rows)) ->> 'opened', '0', 'the same day twice opens nothing');
select is((select (select count(*) from app.payment_gaps) = g and (select count(*) from app.audit_log where action = 'alert') = a and (select row(gateway_count, our_count, recovered, gaps, finished_at)::text from app.payment_checks) = c from snap), true, 'and changes nothing');

-- What agrees now is closed as matched; a gap a person closed is not opened again.
select is(pg_temp.val(pg_temp.s(2), format($$select api.close_payment_gap(%L, 'Payment link used') ->> 'status'$$, (select id from app.payment_gaps where kind = 'unknown_payment'))), 'closed', 'the accounts officer closes the unknown one');
update app.payments set status = 'captured', captured_at = pg_temp.at(), razorpay_payment_id = 'pay_2', receipt_number = 'NA-R27-900002' where razorpay_order_id = 'order_2';
insert into app.refunds (tenant_id, application_id, payment_id, reason, amount_paise, status) select '11111111-1111-4111-8111-000000000001', pg_temp.a(16), id, 'by_policy', 50000, 'processed' from app.payments where razorpay_payment_id = 'pay_5';
update app.refunds set status = 'processed' where reason = 'duplicate_capture';
update app.payments set status = 'captured', captured_at = pg_temp.at(1), razorpay_payment_id = 'pay_7', receipt_number = 'NA-R27-900007' where razorpay_order_id = 'order_7';
select is((pg_temp.run(
  (select rows from day_rows) - 3 || jsonb_build_array(pg_temp.g('pay_4', 'order_4'), pg_temp.g('pay_3', 'order_3'), pg_temp.g('pay_7', 'order_7', 'captured', 50000, 0, pg_temp.at(1))),
  jsonb_build_array(pg_temp.st('pay_1'), pg_temp.st('pay_8'), pg_temp.st('pay_9'))) ->> 'opened'), '0', 'the facts agree now');
select is(pg_temp.open(), '-', 'every gap is closed');
select is((select string_agg(distinct closed_how, ',' order by closed_how) || ':' || count(*) filter (where closed_how = 'matched') from app.payment_gaps), 'matched,note:8', 'eight matched, one by a person');
select is(pg_temp.run((select rows from day_rows), (select settled from day_rows)) ->> 'opened', '4', 'a new disagreement opens again');
select is(pg_temp.open() like '%unknown_payment%', false, 'but not the one a person closed');

-- ---- D. a failed run, who reads, closing by hand ------------------------------------------------------------------------------
delete from app.payment_gaps;
create function pg_temp.fail(p_day date) returns text language sql as $$ select pg_temp.svc(format($q$select api.svc_reconcile_failed(%L, 'gateway 503!', now()) ->> 'status'$q$, p_day)) $$;
select is(pg_temp.fail(pg_temp.day() + 100) || pg_temp.fail(pg_temp.day() + 100), 'notednoted', 'two failures say nothing');
select is(pg_temp.open(), '-', 'no gap yet');
select is(pg_temp.fail(pg_temp.day() + 100), 'noted', 'the third');
select is(pg_temp.open(), 'check_failed:' || (pg_temp.day() + 100)::text, 'opens check_failed for the day');
select is((select status || ':' || last_error from app.payment_checks where day = pg_temp.day() + 100), 'failed:gateway_503_', 'with a code, not the words');
select is(pg_temp.fail(pg_temp.day() + 100), 'noted', 'a fourth');
select is((select count(*) from app.payment_gaps), 1::bigint, 'opens no second one');
select is(pg_temp.run('[]', '[]', 0, pg_temp.day() + 101) ->> 'status', 'done', 'a later good run');
select is((select closed_how from app.payment_gaps where kind = 'check_failed'), null, 'leaves it open');
select is(pg_temp.run('[]', '[]', 0, pg_temp.day() + 100) ->> 'status', 'done', 'the day itself, checked');
select is((select closed_how from app.payment_gaps where kind = 'check_failed'), 'matched', 'closes it');
select is(pg_temp.fail(pg_temp.day()), 'done', 'a day already done is not marked failed');

create function pg_temp.checks(p_staff int, p_aal text default 'aal2') returns jsonb language sql as $fn$
  select case when v like 'error:%' then jsonb_build_object('code', v) else v::jsonb end from pg_temp.val(pg_temp.s(p_staff), 'select api.payment_checks()::text', p_aal) v $fn$;
delete from app.payment_gaps;
select pg_temp.run((select rows from day_rows), (select settled from day_rows));
select is(jsonb_array_length(pg_temp.checks(1) -> 'open'), (select count(*)::int from app.payment_gaps where closed_at is null), 'the director sees the open gaps');
select is(jsonb_array_length(pg_temp.checks(2) -> 'checks') > 0, true, 'the accounts officer the nights');
select is((select x ->> 'application_number' from jsonb_array_elements(pg_temp.checks(1) -> 'open') x where x ->> 'kind' = 'wrong_settlement'), 'NA-A27-000019', 'with our application number');
select is(pg_temp.val(pg_temp.s(1), 'select api.payment_attention()::text') || ':' || pg_temp.val(pg_temp.s(4), 'select api.payment_attention()::text'),
  (select count(*)::text from app.payment_gaps where closed_at is null) || ':0', 'the menu number: the director, not the team leader');
select is(pg_temp.val(pg_temp.s(2), 'select api.payment_attention()::text'), (select count(*)::text from app.payment_gaps where closed_at is null), 'and the accounts officer');
select is(pg_temp.checks(s.n) ->> 'code', 'no_access', 'staff ' || s.n || ' reads no checks') from unnest(array[4, 5, 6, 7, 8, 9, 10, 11]) s(n);
select is(pg_temp.checks(1, 'aal1') ->> 'code', 'mfa_required', 'with the second factor');
update app.leads set erasure_state = 'restricted', restricted_at = now() where id = pg_temp.l(19);
select is((select (x ->> 'application_number') is null and (x ->> 'payment_id') is null from jsonb_array_elements(pg_temp.checks(1) -> 'open') x where x ->> 'kind' = 'wrong_settlement'), true, 'a restricted profile has no number here');

create function pg_temp.close(p_staff int, p_id uuid, p_note text default 'Checked with the bank', p_aal text default 'aal2') returns text
language sql as $fn$ select pg_temp.val(pg_temp.s(p_staff), format($$select api.close_payment_gap(%L, %L) ->> 'status'$$, p_id, p_note), p_aal) $fn$;
create temp table one_gap as select id from app.payment_gaps where closed_at is null and kind = 'wrong_amount';
select is(pg_temp.close(s.n, (select id from one_gap)), 'no_access', 'staff ' || s.n || ' may not close') from unnest(array[4, 5, 6, 7, 8, 9, 10, 11]) s(n);
select is(pg_temp.close(1, (select id from one_gap), 'ok', 'aal1'), 'mfa_required', 'with the second factor');
select is(pg_temp.close(1, (select id from one_gap), 'ok'), 'bad_input', 'a note of at least three');
select is(pg_temp.close(1, (select id from one_gap), repeat('x', 201)), 'bad_input', 'at most two hundred');
select is(pg_temp.close(1, (select id from one_gap), 'Aadhaar 2000 0000 0003'), 'bad_input', 'no Aadhaar number');
select is(pg_temp.close(1, gen_random_uuid()), 'not_found', 'no such gap');
select is(pg_temp.close(1, (select id from one_gap)), 'closed', 'the director closes one');
select is(pg_temp.close(2, (select id from one_gap)), 'already_closed', 'once');
select is((select x ->> 'closed_how' || '|' || (x ->> 'closed_by') || '|' || (x ->> 'close_note') from jsonb_array_elements(pg_temp.checks(1) -> 'closed') x where x ->> 'id' = (select id::text from one_gap)), 'note|Staff 1|Checked with the bank', 'who closed it and how');

select * from finish();
rollback;
