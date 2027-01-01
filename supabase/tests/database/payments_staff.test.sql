-- R2-M6 T2: what staff read of payments. Rows follow payment.view: the director and the accounts officer all, the merit officer their
-- programmes, the team leader their team and the counsellor their own. A team leader and a counsellor never read an amount, a method, a
-- channel, a receipt or a settlement, and a waiver reads as paid, because a fee not charged can give away a category; leadership reads
-- the figures only. No answer holds a category or a quota.
--   A. the list: who, what, filters
--   B. one payment, the receipt
--   C. the summary, the export and the menu number
begin;
select plan(133);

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

-- A payment in each state. 01 paid online (app 1, Rs 500), 02 an office payment to check (app 2), 03 a waiver taken (app 3), 04 authorised (app 4, not in
-- the team of TL... it is lead 4: team A), 05 a duplicate (app 1), 06 returned (app 5), 07 failed (app 6), 08 refused (app 6), 09 only started (app 6),
-- 10 admission fee of app 1, paid online.
update app.settings set payments_ready_ref = 'OWNER-1';
create function pg_temp.p(n int) returns uuid language sql immutable as $$ select ('d1d1d1d1-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;
insert into app.payments (id, tenant_id, application_id, payer, purpose, channel, method, amount_paise, status, razorpay_order_id, razorpay_payment_id,
  reference, bank, received_on, note, recorded_by, recorded_at, checked_by, checked_at, check_note, receipt_number, captured_at, settled_at, settlement_id, created_at)
values
  (pg_temp.p(1), '11111111-1111-4111-8111-000000000001', pg_temp.a(1), 'applicant', 'application_fee', 'online', 'upi', 50000, 'captured', 'order_1', 'pay_1',
    null, null, null, null, null, null, null, null, null, 'NA-R27-000001', now() - interval '3 days', now() - interval '1 day', 'setl_1', now() - interval '3 days'),
  (pg_temp.p(2), '11111111-1111-4111-8111-000000000001', pg_temp.a(2), 'guardian', 'application_fee', 'office', 'dd', 50000, 'created', null, null,
    upper('dd' || '777'), 'SBI', current_date, 'at the counter', pg_temp.s(2), now(), null, null, null, null, null, null, null, now() - interval '2 days'),
  (pg_temp.p(3), '11111111-1111-4111-8111-000000000001', pg_temp.a(3), 'applicant', 'application_fee', 'office', 'waiver', 0, 'captured', null, null,
    null, null, current_date, 'why', pg_temp.s(2), now(), pg_temp.s(1), now(), null, null, now() - interval '2 days', null, null, now() - interval '4 days'),
  (pg_temp.p(4), '11111111-1111-4111-8111-000000000001', pg_temp.a(4), 'applicant', 'application_fee', 'online', 'card', 50000, 'authorized', 'order_4', 'pay_4',
    null, null, null, null, null, null, null, null, null, null, null, null, null, now() - interval '1 day'),
  (pg_temp.p(5), '11111111-1111-4111-8111-000000000001', pg_temp.a(1), 'guardian', 'application_fee', 'online', 'upi', 50000, 'duplicate', 'order_5', 'pay_5',
    null, null, null, null, null, null, null, null, null, null, now() - interval '3 days', null, null, now() - interval '3 days'),
  (pg_temp.p(6), '11111111-1111-4111-8111-000000000001', pg_temp.a(5), 'applicant', 'application_fee', 'online', 'netbanking', 50000, 'refunded', 'order_6', 'pay_6',
    null, null, null, null, null, null, null, null, null, 'NA-R27-000006', now() - interval '5 days', null, null, now() - interval '5 days'),
  (pg_temp.p(7), '11111111-1111-4111-8111-000000000001', pg_temp.a(6), 'applicant', 'application_fee', 'online', 'upi', 50000, 'failed', 'order_7', 'pay_7',
    null, null, null, null, null, null, null, null, null, null, null, null, null, now() - interval '1 day'),
  (pg_temp.p(8), '11111111-1111-4111-8111-000000000001', pg_temp.a(6), 'applicant', 'application_fee', 'office', 'dd', 50000, 'failed', null, null,
    upper('dd ' || '888888'), 'SBI', current_date, null, pg_temp.s(2), now(), pg_temp.s(1), now(), 'no', null, null, null, null, now() - interval '1 day'),
  (pg_temp.p(9), '11111111-1111-4111-8111-000000000001', pg_temp.a(6), 'applicant', 'application_fee', 'online', null, 50000, 'created', 'order_9', null,
    null, null, null, null, null, null, null, null, null, null, null, null, null, now()),
  (pg_temp.p(10), '11111111-1111-4111-8111-000000000001', pg_temp.a(1), 'applicant', 'admission_fee', 'online', 'upi', 2000000, 'captured', 'order_10', 'pay_10',
    null, null, null, null, null, null, null, null, null, 'NA-R27-000010', now(), null, null, now());
insert into app.refunds (tenant_id, application_id, payment_id, reason, amount_paise, status, processed_at) values
  ('11111111-1111-4111-8111-000000000001', pg_temp.a(1), pg_temp.p(5), 'duplicate_capture', 50000, 'queued', null),
  ('11111111-1111-4111-8111-000000000001', pg_temp.a(5), pg_temp.p(6), 'duplicate_capture', 50000, 'processed', now() - interval '4 days');

create function pg_temp.list(p_staff int, p_filters jsonb default '{}', p_aal text default 'aal2') returns jsonb
language sql as $fn$ select case when v like 'error:%' then jsonb_build_object('code', v) else v::jsonb end
  from pg_temp.val(pg_temp.s(p_staff), format($$select api.list_payments(%L::jsonb, 100, 0)::text$$, p_filters), p_aal) v $fn$;
create function pg_temp.ids(j jsonb) returns text language sql immutable as $$
  select coalesce(string_agg(ltrim(right(r ->> 'id', 2), '0'), ',' order by (ltrim(right(r ->> 'id', 2), '0'))::int), '') from jsonb_array_elements(j -> 'rows') r $$;
create function pg_temp.states(j jsonb) returns text language sql immutable as $$
  select string_agg(ltrim(right(r ->> 'id', 2), '0') || '=' || (r ->> 'state'), ' ' order by (ltrim(right(r ->> 'id', 2), '0'))::int) from jsonb_array_elements(j -> 'rows') r $$;

-- ---- A. the list ---------------------------------------------------------------------------------------------------------------
select is(pg_temp.ids(pg_temp.list(1)), '1,2,3,4,5,6,7,8,10', 'the director: every payment but the one only started');
select is(pg_temp.list(1) ->> 'total', '9', 'and the total');
select is(pg_temp.ids(pg_temp.list(2)), '1,2,3,4,5,6,7,8,10', 'the accounts officer the same');
select is(pg_temp.ids(pg_temp.list(6)), '1,2,4,5,7,8,10', 'the merit officer: the programmes they hold');
select is(pg_temp.ids(pg_temp.list(4)), '1,2,4,5,10', 'the team leader: the team''s');
select is(pg_temp.ids(pg_temp.list(5)), '1,2,4,5,10', 'the counsellor: their own');
select is(pg_temp.list(s.n) ->> 'code', 'no_access', 'staff ' || s.n || ' has no list') from unnest(array[7, 8, 9, 10, 11]) s(n);
select is(pg_temp.val(pg_temp.h(1), $$select api.list_payments('{}'::jsonb, 10, 0) ->> 'code'$$), 'no_access', 'nor the applicant');
select is(pg_temp.val(null, $$select api.list_payments('{}'::jsonb, 10, 0)::text$$), 'error:42501', 'nor anybody signed out');
select is(pg_temp.list(s.n, '{}', 'aal1') ->> 'code', 'mfa_required', 'staff ' || s.n || ' needs the second factor') from unnest(array[1, 5, 6]) s(n);
select is((select count(*) from app.audit_log where action = 'access_denied' and detail ->> 'kind' = 'payment_list'), 9::bigint, 'each refusal is written');
select is(pg_temp.states(pg_temp.list(1)), '1=paid 2=to_check 3=waived 4=confirming 5=returning 6=returned 7=failed 8=refused 10=paid', 'the states staff read');
select is(pg_temp.states(pg_temp.list(5)), '1=paid 2=to_check 4=confirming 5=returning 10=paid', 'the same words for a counsellor');
update app.applications set programme_ids = array['33333333-3333-4333-8333-000000000001']::uuid[] where id = pg_temp.a(3);
update app.leads set owner_id = pg_temp.s(5) where id = pg_temp.l(3);
select is(pg_temp.states(pg_temp.list(5)), '1=paid 2=to_check 3=paid 4=confirming 5=returning 10=paid', 'a waiver reads as paid to a counsellor');
select is(pg_temp.states(pg_temp.list(6)), '1=paid 2=to_check 3=waived 4=confirming 5=returning 7=failed 8=refused 10=paid', 'and as waived to the merit officer');
update app.leads set owner_id = null where id = pg_temp.l(3);
update app.applications set programme_ids = array['33333333-3333-4333-8333-000000000002']::uuid[] where id = pg_temp.a(3);
select is((select string_agg(k, ',' order by k) from jsonb_object_keys(pg_temp.list(1) -> 'rows' -> 0) k),
  'amount_paise,application_id,application_number,channel,id,made_at,method,name,paid_at,purpose,receipt_number,settled_at,state', 'a full row');
select is((select string_agg(k, ',' order by k) from jsonb_object_keys(pg_temp.list(s.n) -> 'rows' -> 0) k),
  'application_id,application_number,id,made_at,name,paid_at,purpose,state', 'a cut row for staff ' || s.n) from unnest(array[4, 5]) s(n);
select is((select r ->> 'name' from jsonb_array_elements(pg_temp.list(5) -> 'rows') r where r ->> 'id' = pg_temp.p(1)::text), 'Pay1 Er1', 'with the name');
select is(pg_temp.list(1) -> 'rows' -> 0 ->> 'id', pg_temp.p(10)::text, 'newest first');
select is(pg_temp.ids(pg_temp.list(1, '{"state":"paid"}')), '1,10', 'by state');
select is(pg_temp.ids(pg_temp.list(5, '{"state":"paid"}')), '1,10', 'a counsellor by state');
select is(pg_temp.ids(pg_temp.list(1, '{"state":"started"}')), '9', 'the started ones when asked');
select is(pg_temp.ids(pg_temp.list(1, '{"purpose":"admission_fee"}')), '10', 'by fee');
select is(pg_temp.ids(pg_temp.list(5, '{"purpose":"admission_fee"}')), '10', 'by fee for a counsellor');
select is(pg_temp.ids(pg_temp.list(1, '{"channel":"office"}')), '2,3,8', 'by channel');
select is(pg_temp.ids(pg_temp.list(1, jsonb_build_object('from', ((now() - interval '2 days') at time zone 'Asia/Kolkata')::date, 'to', ((now() - interval '2 days') at time zone 'Asia/Kolkata')::date))), '2,3', 'by the day paid, or made when not paid (India)');
select is(pg_temp.ids(pg_temp.list(1, '{"q":"na-a27-000001"}')), '1,5,10', 'by application number');
select is(pg_temp.ids(pg_temp.list(1, '{"q":"na-r27-000006"}')), '6', 'by receipt number');
select is(pg_temp.ids(pg_temp.list(5, '{"q":"NA-A27-000002"}')), '2', 'a counsellor by application number');
select is(pg_temp.list(5, f) ->> 'code', 'bad_filter', 'a counsellor may not filter on what they do not read: ' || f::text)
from unnest(array['{"channel":"office"}', '{"q":"NA-R27-000001"}', '{"state":"waived"}']::jsonb[]) f;
select is(pg_temp.list(1, f) ->> 'code', 'bad_filter', 'a bad filter is refused: ' || f::text)
from unnest(array['{"state":"x"}', '{"purpose":"x"}', '{"channel":"x"}', '{"from":"yesterday"}']::jsonb[]) f;
select is(pg_temp.list(1, '{}') ->> 'granted', 'true', 'granted');

-- ---- B. one payment and the receipt ------------------------------------------------------------------------------------------
create function pg_temp.one(p_staff int, p_id uuid, p_aal text default 'aal2') returns jsonb
language sql as $fn$ select case when v like 'error:%' then jsonb_build_object('code', v) else v::jsonb end
  from pg_temp.val(pg_temp.s(p_staff), format($$select api.get_payment(%L)::text$$, p_id), p_aal) v $fn$;
create function pg_temp.receipt(p_who uuid, p_id uuid, p_aal text default 'aal2') returns jsonb
language sql as $fn$ select case when v like 'error:%' then jsonb_build_object('code', v) else v::jsonb end
  from pg_temp.val(p_who, format($$select api.payment_receipt(%L)::text$$, p_id), p_aal) v $fn$;

select is(pg_temp.one(1, pg_temp.p(1)) -> 'payment' ->> 'amount_paise', '50000', 'the director reads it');
select is(pg_temp.one(5, pg_temp.p(1)) -> 'payment' ->> 'state', 'paid', 'a counsellor reads it');
select is((select string_agg(k, ',' order by k) from jsonb_object_keys(pg_temp.one(5, pg_temp.p(1)) -> 'payment') k),
  'application_id,application_number,id,made_at,name,paid_at,purpose,state', 'the cut of the list');
select is((select string_agg(k, ',' order by k) from jsonb_object_keys(pg_temp.one(5, pg_temp.p(1))) k), 'can_check,can_record,code,granted,others,payment', 'and nothing else');
select is((select string_agg(distinct k, ',' order by k) from jsonb_array_elements(pg_temp.one(5, pg_temp.p(1)) -> 'others') o, jsonb_object_keys(o) k),
  'application_id,application_number,id,made_at,name,paid_at,purpose,state', 'the others are cut too');
select is(pg_temp.one(s.n, pg_temp.p(1)) ->> 'code', 'no_access', 'staff ' || s.n || ' does not') from unnest(array[7, 8, 9, 10, 11]) s(n);
select is(pg_temp.one(5, pg_temp.p(3)) ->> 'code', 'no_access', 'nor a counsellor somebody else''s');
select is(pg_temp.one(1, pg_temp.p(1), 'aal1') ->> 'code', 'mfa_required', 'with the second factor');
select is(pg_temp.val(pg_temp.h(1), format($$select api.get_payment(%L) ->> 'code'$$, pg_temp.p(1))), 'no_access', 'the payer has my_payments, not this');
select is(pg_temp.one(2, pg_temp.p(5)) -> 'refund' ->> 'status', 'queued', 'its refund');
select is(pg_temp.one(2, pg_temp.p(1)) -> 'others' @> jsonb_build_array(jsonb_build_object('id', pg_temp.p(5))), true, 'and the other payments of the same fee');
select is(jsonb_array_length(pg_temp.one(2, pg_temp.p(1)) -> 'others'), 1, 'only the same fee');
select is((pg_temp.one(3, pg_temp.p(2)) ->> 'can_check') || ':' || (pg_temp.one(2, pg_temp.p(2)) ->> 'can_check') || ':' || (pg_temp.one(1, pg_temp.p(2)) ->> 'can_check'), 'true:false:true', 'who may check it: not the recorder');
select is((pg_temp.one(2, pg_temp.p(2)) ->> 'can_record') || ':' || (pg_temp.one(2, pg_temp.p(7)) ->> 'can_record') || ':' || (pg_temp.one(1, pg_temp.p(7)) ->> 'can_record'), 'false:true:false', 'who may record: not while one waits');
select is(pg_temp.one(2, pg_temp.p(2)) -> 'office' ->> 'reference' || '|' || (pg_temp.one(2, pg_temp.p(2)) -> 'office' ->> 'recorded_by') || '|' || (pg_temp.one(2, pg_temp.p(2)) -> 'office' ->> 'note'), 'DD777|Staff 2|at the counter', 'the office facts, names not ids');
select is(pg_temp.one(1, pg_temp.p(1)) -> 'gateway' ->> 'payment_id', 'pay_1', 'the gateway''s ids');
select is((pg_temp.one(6, pg_temp.p(2)) ? 'office') || ':' || (pg_temp.one(6, pg_temp.p(2)) ? 'gateway'), 'false:false', 'the merit officer holds neither');

select is(pg_temp.receipt(pg_temp.h(1), pg_temp.p(1)) ->> 'granted', 'true', 'the payer reads the receipt');
select is((select r ->> 'receipt_number' || '|' || (r ->> 'name') || '|' || (r ->> 'application_number') || '|' || (r ->> 'purpose') || '|' || (r ->> 'method') || '|' || (r ->> 'amount_paise') || '|' || (r ->> 'payer') || '|' || coalesce(r ->> 'returned_on', '-') || '|' || coalesce(r ->> 'tax', '-')
  from (select pg_temp.receipt(pg_temp.h(1), pg_temp.p(1)) r) x), 'NA-R27-000001|Pay1 Er1|NA-A27-000001|application_fee|upi|50000|applicant|-|-', 'what it says, and no tax while GST was off');
select is(pg_temp.receipt(pg_temp.h(1), pg_temp.p(1)) ->> 'paid_on', (((now() - interval '3 days') at time zone 'Asia/Kolkata')::date)::text, 'on the India day');
select is(pg_temp.receipt(pg_temp.s(6), pg_temp.p(1)) ->> 'granted', 'true', 'the merit officer reads it too');
select is(pg_temp.receipt(pg_temp.s(5), pg_temp.p(1)) ->> 'code', 'no_access', 'a counsellor has no receipt');
select is(pg_temp.receipt(pg_temp.s(4), pg_temp.p(1)) ->> 'code', 'no_access', 'nor a team leader');
select is(pg_temp.receipt(pg_temp.s(8), pg_temp.p(1)) ->> 'code', 'no_access', 'nor scrutiny');
select is(pg_temp.receipt(pg_temp.h(6), pg_temp.p(1)) ->> 'code', 'no_access', 'nor a stranger');
select is(pg_temp.receipt(pg_temp.s(1), pg_temp.p(1), 'aal1') ->> 'code', 'mfa_required', 'staff with the second factor');
select is(pg_temp.receipt(pg_temp.s(1), pg_temp.p(s.n)) ->> 'code', 'no_receipt', 'payment ' || s.n || ' has no receipt') from unnest(array[2, 3, 4, 5, 7, 9]) s(n);
select is(pg_temp.receipt(pg_temp.s(1), pg_temp.p(6)) ->> 'returned_on', (((now() - interval '4 days') at time zone 'Asia/Kolkata')::date)::text, 'a returned one says when');
update app.payments set gst_percent = 18, gstin = '36ABCDE1234F1Z5' where id = pg_temp.p(10);
select is(pg_temp.receipt(pg_temp.s(1), pg_temp.p(10)) -> 'tax', jsonb_build_object('percent', 18, 'gstin', '36ABCDE1234F1Z5', 'tax_paise', 305085, 'rest_paise', 1694915), 'GST included in the fee, rounded half up');

-- ---- C. the summary, the export, the menu number ------------------------------------------------------------------------------
create function pg_temp.today() returns date language sql stable as $$ select (now() at time zone 'Asia/Kolkata')::date $$;
create function pg_temp.sum(p_staff int, p_from date default pg_temp.today() - 30, p_to date default pg_temp.today(), p_aal text default 'aal2') returns jsonb
language sql as $fn$ select v::jsonb from pg_temp.val(pg_temp.s(p_staff), format($$select coalesce(api.payment_summary(%L, %L), 'null'::jsonb)::text$$, p_from, p_to), p_aal) v $fn$;
select is(pg_temp.sum(s.n) ->> 'collected_paise' || ':' || (pg_temp.sum(s.n) ->> 'count'), '2050000:2', 'staff ' || s.n || ': what was collected; a waiver, a duplicate and a returned one are not') from unnest(array[1, 2, 7]) s(n);
select is(pg_temp.sum(1) -> 'by_purpose', '{"application_fee": {"count": 1, "paise": 50000}, "admission_fee": {"count": 1, "paise": 2000000}}'::jsonb, 'by fee');
select is(pg_temp.sum(1) -> 'by_channel', '{"online": {"count": 2, "paise": 2050000}, "office": {"count": 0, "paise": 0}}'::jsonb, 'by channel');
select is(pg_temp.sum(1) ->> 'returning_paise' || ':' || (pg_temp.sum(1) ->> 'returned_paise') || ':' || (pg_temp.sum(1) ->> 'to_check'), '50000:50000:1', 'being returned, returned, waiting');
select is((pg_temp.sum(1) ->> 'open_gaps') || ':' || coalesce(pg_temp.sum(7) ->> 'open_gaps', 'none'), '0:none', 'gaps only for who reads them');
select is(pg_temp.sum(s.n)::text, 'null', 'staff ' || s.n || ' has no figures') from unnest(array[4, 5, 6, 8, 9, 10, 11]) s(n);
select is(pg_temp.sum(1, p_aal => 'aal1')::text, 'null', 'nor without the second factor');
select is(pg_temp.sum(1, current_date - 400, current_date) ->> 'code', 'bad_input', 'at most 366 days');
select is(pg_temp.sum(1, current_date, current_date - 1) ->> 'code', 'bad_input', 'and in order');

create function pg_temp.export(p_staff int, p_from date default pg_temp.today() - 30, p_to date default pg_temp.today(), p_aal text default 'aal2') returns jsonb
language sql as $fn$ select case when v like 'error:%' then jsonb_build_object('code', v) else v::jsonb end
  from pg_temp.val(pg_temp.s(p_staff), format($$select api.export_payments(%L, %L)::text$$, p_from, p_to), p_aal) v $fn$;
select is(jsonb_array_length(pg_temp.export(2) -> 'rows'), 9, 'the accounts officer exports');
select is((select string_agg(k, ',' order by k) from jsonb_object_keys(pg_temp.export(1) -> 'rows' -> 0) k),
  'amount_paise,application_number,channel,gateway_payment_id,method,paid_at,purpose,receipt_number,returned_at,returned_paise,settled_at,settlement_id,state', 'with no name, phone or email');
select is((select r ->> 'returned_paise' from jsonb_array_elements(pg_temp.export(1) -> 'rows') r where r ->> 'receipt_number' = 'NA-R27-000006'), '50000', 'and what was returned');
select is(pg_temp.export(2) ->> 'cut', 'false', 'not cut');
select is(pg_temp.export(s.n) ->> 'code', 'no_access', 'staff ' || s.n || ' may not export') from unnest(array[4, 5, 6, 7, 8, 9]) s(n);
select is(pg_temp.export(2, p_aal => 'aal1') ->> 'code', 'mfa_required', 'with the second factor');
select is(pg_temp.export(2, current_date - 400) ->> 'code', 'bad_input', 'at most 366 days');
select is((select detail ->> 'kind' || ':' || (detail ->> 'rows') from app.audit_log where action = 'privileged_read' and table_name = 'payments' order by id limit 1), 'export:9', 'one privileged read with the number of rows');

create function pg_temp.bell(p_staff int, p_aal text default 'aal2') returns text
language sql as $fn$ select pg_temp.val(pg_temp.s(p_staff), 'select api.payment_attention()::text', p_aal) $fn$;
select is(pg_temp.bell(s.n), s.v, 'staff ' || s.n || ' menu number') from (values (1, '1'), (2, '0'), (3, '1'), (4, '0'), (5, '0'), (6, '0'), (7, '0'), (9, '0')) s(n, v);
select is(pg_temp.val(pg_temp.h(1), 'select api.payment_attention()::text'), '0', 'nothing for the applicant');
select is(pg_temp.bell(1, 'aal1'), '0', 'nor without the second factor');
insert into app.payment_gaps (tenant_id, kind, gateway_payment_id) values ('11111111-1111-4111-8111-000000000001', 'unknown_payment', 'pay_zz');
select is(pg_temp.bell(s.n), s.v, 'staff ' || s.n || ' with an open gap') from (values (1, '2'), (2, '1'), (7, '0'), (5, '0')) s(n, v);

select is((select count(*) from (
    select pg_temp.list(1)::text v union all select pg_temp.list(5)::text union all select pg_temp.one(1, pg_temp.p(1))::text union all select pg_temp.receipt(pg_temp.s(1), pg_temp.p(1))::text
    union all select pg_temp.sum(1)::text union all select pg_temp.export(1)::text) x where v ~* '(category|quota|category_seat|"gen"|obc|"sc"|"st"|ews)'), 0::bigint, 'no answer holds a category or a quota');
update app.leads set erasure_state = 'restricted', restricted_at = now() where id = pg_temp.l(1);
select is(pg_temp.ids(pg_temp.list(1)), '2,3,4,6,7,8', 'a restricted profile is in no list');
select is(pg_temp.one(1, pg_temp.p(1)) ->> 'code', 'no_access', 'nor opened');
select is(pg_temp.receipt(pg_temp.h(1), pg_temp.p(1)) ->> 'code', 'no_access', 'nor its receipt for the payer');
select is(pg_temp.receipt(pg_temp.s(1), pg_temp.p(1)) ->> 'code', 'no_access', 'nor for staff');
select is(pg_temp.sum(1) ->> 'collected_paise', '2050000', 'the money stays in the figures, which name nobody');
select is((select count(*) || ' rows, ' || count(r ->> 'application_number') || ' named' from jsonb_array_elements(pg_temp.export(1) -> 'rows') r), '9 rows, 6 named', 'the file adds up, without the numbers that lead to them');

select * from finish();
rollback;
