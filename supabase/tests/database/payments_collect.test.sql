-- R2-M6 T1: collecting. Who may start a payment, what is due, and what the gateway's news does to it whatever order it comes in.
--   A. the switch and the settings
--   B. who may pay, each proved
--   C. orders and the checkout page
--   D. the three replays of the roadmap: failed then captured, duplicate, out of order
--   E. what is refused: a wrong amount or currency, an unknown order, a key that is not on the list
--   F. the admission fee, waiting, consent, the payer's own list
--   G. the events from the webhook, GST
begin;
select plan(155);

create function pg_temp.val(p_sub uuid, p_stmt text) returns text language plpgsql as $fn$
declare v text; v_state text; v_role text := case when p_sub is null then 'anon' else 'authenticated' end;
begin
  perform set_config('request.jwt.claims', jsonb_strip_nulls(jsonb_build_object('role', v_role, 'sub', p_sub, 'aal', 'aal1'))::text, true);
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

create function pg_temp.lead(n integer) returns uuid language sql immutable as $$ select ('77777777-7777-4777-8777-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.app(n integer) returns uuid language sql immutable as $$ select ('abababab-abab-4bab-8bab-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.holder(n integer) returns uuid language sql immutable as $$ select ('55555555-5555-4555-8555-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.fee(n integer) returns text language sql stable as $$ select string_agg(amount_paise || ':' || code, ',') from app.fee_due(pg_temp.app(n), 'application_fee') $$;
create function pg_temp.adm(n integer) returns text language sql stable as $$ select string_agg(amount_paise || ':' || code, ',') from app.fee_due(pg_temp.app(n), 'admission_fee') $$;

insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id, parent_path_signoff_ref) values (true, '11111111-1111-4111-8111-000000000001', 'LAW-1');
insert into auth.users (id, email) select pg_temp.holder(n), 'h' || n || '@pc.invalid' from generate_series(1, 6) n;
insert into auth.users (id, email) values ('44444444-4444-4444-8444-000000000001', 'cns@pc.invalid');
insert into app.programmes (id, tenant_id, name, level) values ('33333333-3333-4333-8333-000000000001', '11111111-1111-4111-8111-000000000001', 'BSc', 'UG');
insert into app.staff_users (id, tenant_id, name) values ('44444444-4444-4444-8444-000000000001', '11111111-1111-4111-8111-000000000001', 'Cns');
insert into app.account_holders (id, tenant_id, kind)
select pg_temp.holder(n), '11111111-1111-4111-8111-000000000001', case when n in (2, 4, 5) then 'parent' else 'self' end from generate_series(1, 6) n;
update app.account_holders set interim_ref = 'INT-1', interim_verified_at = now() where kind = 'parent';
insert into app.fee_schedules (id, tenant_id, name) values ('f5f5f5f5-0000-4000-8000-000000000001', '11111111-1111-4111-8111-000000000001', 'Fees');
insert into app.fee_items (tenant_id, fee_schedule_id, kind, amount_paise) values ('11111111-1111-4111-8111-000000000001', 'f5f5f5f5-0000-4000-8000-000000000001', 'application_fee', 50000);
insert into app.intakes (id, tenant_id, academic_year, opens_on, fee_schedule_id) values ('eeeeeeee-eeee-4eee-8eee-000000000001', '11111111-1111-4111-8111-000000000001', '2027-28', current_date - 1, 'f5f5f5f5-0000-4000-8000-000000000001');
insert into app.consent_notices (id, tenant_id, version, language, body) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000001', '11111111-1111-4111-8111-000000000001', 1, 'en',
   '{"title":"t","intro":"i","withdrawal":"w","fields":[{"key":"name","label":"Name"}],"purposes":[{"purpose":"counselling_contact","label":"l","detail":"d","required":true},{"purpose":"application_processing","label":"a","detail":"d","required":false}]}');

-- The account of holder 1 is the student of profile 1; holder 2 is a parent who owns the rest. Profiles 1 adult, 2 a child, 3 adult with parents, 4 restricted, 5 frozen, 7 merged into 1, 8 deleted, 9 no application consent,
-- 10 adult with an offer, 11 adult for the second replay, 12 adult for the third, 13 adult for the fourth, 14 for the fifth.
insert into app.leads (id, tenant_id, enquiry_ref, first_name, dob_declared)
select pg_temp.lead(n), '11111111-1111-4111-8111-000000000001', 'NA-27-PC' || lpad(n::text, 4, '0'), 'P' || n,
  case when n in (1, 3) then date '2000-01-01' else (current_date - interval '12 years')::date end
from unnest(array[1, 2, 3, 4, 5, 7, 8, 9, 10, 11, 12, 13, 14]) n;
insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view, can_pay, consent_giver)
select '11111111-1111-4111-8111-000000000001', pg_temp.holder(case when n = 1 then 1 else 2 end), pg_temp.lead(n), case when n = 1 then 'self' else 'parent' end, true, true, true, true
from unnest(array[1, 4, 5, 7, 8, 9, 10, 11, 12, 13, 14]) n;
insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view, can_pay, consent_giver) values
  ('11111111-1111-4111-8111-000000000001', pg_temp.holder(2), pg_temp.lead(2), 'parent', true, true, true, true),
  ('11111111-1111-4111-8111-000000000001', pg_temp.holder(3), pg_temp.lead(3), 'self', true, true, true, true),
  ('11111111-1111-4111-8111-000000000001', pg_temp.holder(4), pg_temp.lead(3), 'parent', false, false, true, false),
  ('11111111-1111-4111-8111-000000000001', pg_temp.holder(5), pg_temp.lead(3), 'legal_guardian', false, false, false, false);
insert into app.consents (tenant_id, lead_id, purpose, given_at, notice_id, channel)
select '11111111-1111-4111-8111-000000000001', pg_temp.lead(n), p, now(), 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'portal'
from unnest(array[1, 2, 3, 4, 5, 7, 8, 10, 11, 12, 13, 14]) n cross join unnest(array['counselling_contact', 'application_processing']) p;
insert into app.applications (id, tenant_id, lead_id, intake_id, programme_ids, status, application_number, submitted_at)
select pg_temp.app(n), '11111111-1111-4111-8111-000000000001', pg_temp.lead(n), 'eeeeeeee-eeee-4eee-8eee-000000000001',
  array['33333333-3333-4333-8333-000000000001']::uuid[], 'submitted', 'NA-A27-' || lpad(n::text, 6, '0'), now()
from unnest(array[1, 2, 3, 4, 5, 7, 8, 9, 10, 11, 12, 13, 14]) n;
update app.leads set erasure_state = 'restricted', restricted_at = now() where id = pg_temp.lead(4);
update app.leads set erasure_state = 'restricted', frozen_at = now() where id = pg_temp.lead(5);
update app.leads set duplicate_of = pg_temp.lead(1) where id = pg_temp.lead(7);
update app.leads set deleted_at = now() where id = pg_temp.lead(8);

-- ---- A. the switch -------------------------------------------------------------------------------------------------------------
select is(app.payments_on(), false, 'online payment is off until the reference is set');
select is(pg_temp.val(pg_temp.holder(1), $$select api.start_payment(pg_temp.app(1), 'application_fee') ->> 'status'$$), 'off', 'nothing can be started while it is off');
select is((select count(*) from app.payments), 0::bigint, 'and no row is written');
select throws_ok($$update app.settings set payments_ready_ref = '  '$$, '23514', null, 'a blank reference is refused');
select throws_ok($$update app.settings set fee_gst_percent = 18$$, '23514', null, 'GST needs the college''s number');
select throws_ok($$update app.settings set fee_gstin = '36ABCDE1234F1Z'$$, '23514', null, 'a number of the wrong shape is refused');
select throws_ok($$update app.settings set fee_gstin = '36ABCDE1234F1Z5', fee_gst_percent = 29$$, '23514', null, 'and a percentage above 28');
select throws_ok($$update app.settings set fee_gstin = '36ABCDE1234F1Z5', fee_gst_percent = 0$$, '23514', null, 'and of nothing');
update app.settings set payments_ready_ref = 'OWNER-1';
select is(app.payments_on(), true, 'and on once it is set');

-- ---- B. who may pay ------------------------------------------------------------------------------------------------------------
create temp table s1 as select pg_temp.val(pg_temp.holder(1), $$select api.start_payment(pg_temp.app(1), 'application_fee')::text$$)::jsonb j;
select is((select j ->> 'status' || ':' || (j ->> 'amount_paise') || ':' || coalesce(j ->> 'order_id', 'none') from s1), 'ready:50000:none', 'the applicant starts: the amount is the database''s, no order yet');
select is((select payer || ':' || channel || ':' || status || ':' || purpose from app.payments where id = ((select j ->> 'payment_id' from s1))::uuid), 'applicant:online:created:application_fee', 'the row names the payer');
select is(pg_temp.val(pg_temp.holder(2), $$select api.start_payment(pg_temp.app(2), 'application_fee') ->> 'status'$$), 'ready', 'the owning parent of a child');
select is((select payer from app.payments where application_id = pg_temp.app(2)), 'guardian', 'pays as the guardian');
select is(pg_temp.val(pg_temp.holder(4), $$select api.start_payment(pg_temp.app(3), 'application_fee') ->> 'status'$$), 'ready', 'a linked parent who can pay, on an adult''s profile');
select is((select payer from app.payments where application_id = pg_temp.app(3)), 'guardian', 'as the guardian');
select is(pg_temp.val(pg_temp.holder(3), $$select api.start_payment(pg_temp.app(3), 'application_fee') ->> 'payment_id'$$), (select id::text from app.payments where application_id = pg_temp.app(3)),
  'the student and the parent share one order');
select is((select payer || ':' || count(*) over () from app.payments where application_id = pg_temp.app(3)), 'applicant:1', 'the last to start is the payer on the row');
create temp table refused (who text, j jsonb);
insert into refused select w.who, pg_temp.val(w.sub, format($$select api.start_payment(%L, 'application_fee')::text$$, w.app))::jsonb
from (values
  ('no can_pay', pg_temp.holder(5), pg_temp.app(3)), ('stranger', pg_temp.holder(6), pg_temp.app(1)),
  ('staff', '44444444-4444-4444-8444-000000000001'::uuid, pg_temp.app(1)), ('restricted', pg_temp.holder(2), pg_temp.app(4)),
  ('frozen', pg_temp.holder(2), pg_temp.app(5)), ('merged', pg_temp.holder(2), pg_temp.app(7)), ('deleted', pg_temp.holder(2), pg_temp.app(8)),
  ('no such', pg_temp.holder(1), pg_temp.app(999))
) w(who, sub, app);
select is((select string_agg(distinct j::text, ';') from refused), '{"status": "no_access", "order_id": null, "payment_id": null, "amount_paise": null}',
  'no can_pay, a stranger, staff, a restricted, frozen, merged or deleted profile and an application that is not there all answer the same');
select is((select count(*) from app.audit_log where action = 'access_denied' and detail ->> 'kind' = 'payment' and detail ->> 'code' = 'no_access'), 8::bigint, 'each refusal leaves one denied row');
select is(pg_temp.val(null, $$select api.start_payment(pg_temp.app(1), 'application_fee')::text$$), 'error:42501', 'a signed-out caller may not call at all');
select is(pg_temp.val(pg_temp.holder(1), $$select api.start_payment(pg_temp.app(1), 'nonsense') ->> 'status'$$), 'not_due', 'a purpose that is not a fee is not due');
select is(pg_temp.val(pg_temp.holder(2), $$select api.start_payment(pg_temp.app(9), 'application_fee') ->> 'status'$$), 'consent_needed', 'no consent for the application, no new payment');
select is((select count(*) from app.payments where application_id in (pg_temp.app(4), pg_temp.app(5), pg_temp.app(7), pg_temp.app(8), pg_temp.app(9))), 0::bigint, 'none of them got a row');

-- ---- C. the order and the checkout page -------------------------------------------------------------------------------------
select is(pg_temp.svc(format($$select api.svc_attach_order(%L, 'order_1') ->> 'order_id'$$, (select j ->> 'payment_id' from s1))), 'order_1', 'the server records the order');
select is(pg_temp.svc(format($$select api.svc_attach_order(%L, 'order_other') ->> 'order_id'$$, (select j ->> 'payment_id' from s1))), 'order_1', 'a second caller gets the first one''s');
select is(pg_temp.val(pg_temp.holder(1), format($$select api.start_payment(pg_temp.app(1), 'application_fee') ->> 'order_id'$$)), 'order_1', 'starting again reuses the row and its order');
select is(pg_temp.val(pg_temp.holder(1), format($$select api.svc_attach_order(%L, 'x')::text$$, (select j ->> 'payment_id' from s1))), 'error:42501', 'only the server attaches an order');
select is((select (r ->> 'granted') || ':' || (r ->> 'code') || ':' || (r ->> 'state') || ':' || (r ->> 'order_id') || ':' || (r ->> 'amount_paise') || ':' || (r ->> 'purpose') || ':' || (r ->> 'application_number')
  from (select pg_temp.val(pg_temp.holder(1), format($$select api.my_checkout(%L)::text$$, (select j ->> 'payment_id' from s1)))::jsonb r) x), 'true:ok:open:order_1:50000:application_fee:NA-A27-000001', 'the checkout page reads what it needs');
select is(pg_temp.val(pg_temp.holder(1), format($$select api.my_checkout(%L) ->> 'failed'$$, (select j ->> 'payment_id' from s1))), 'false', 'nothing has failed yet');
select is(pg_temp.val(pg_temp.holder(6), format($$select api.my_checkout(%L) ->> 'code'$$, (select j ->> 'payment_id' from s1))), 'no_access', 'and nobody else');
update app.settings set payments_ready_ref = null;
select is(pg_temp.val(pg_temp.holder(1), format($$select api.my_checkout(%L) ->> 'state'$$, (select j ->> 'payment_id' from s1))), 'closed', 'switched off, the page is closed');
update app.settings set payments_ready_ref = 'OWNER-1';
update app.fee_items set amount_paise = 60000;
select is(pg_temp.val(pg_temp.holder(1), format($$select api.my_checkout(%L) ->> 'state'$$, (select j ->> 'payment_id' from s1))), 'closed', 'a changed fee closes the old order');
select is(pg_temp.val(pg_temp.holder(1), $$select api.start_payment(pg_temp.app(1), 'application_fee') ->> 'amount_paise'$$), '60000', 'and a new start uses the new amount');
select is((select count(*) from app.payments where application_id = pg_temp.app(1)), 2::bigint, 'on a new row');
update app.fee_items set amount_paise = 50000;
delete from app.payments where application_id = pg_temp.app(1) and amount_paise = 60000;

-- ---- D. the three replays -------------------------------------------------------------------------------------------------
create function pg_temp.pay(p_id text, p_order text, p_status text, p_event text default null, p_amount bigint default 50000, p_currency text default 'INR', p_method text default 'upi', p_extra jsonb default '{}') returns text
language sql as $fn$
  select pg_temp.svc(format($$select api.svc_apply_payment(%L::jsonb, %L) ->> 'status'$$,
    jsonb_build_object('id', p_id, 'order_id', p_order, 'amount', p_amount, 'currency', p_currency, 'status', p_status, 'method', p_method,
      'captured', p_status = 'captured', 'amount_refunded', 0, 'created_at', floor(extract(epoch from now() - interval '1 minute'))::bigint) || p_extra, p_event))
$fn$;
create function pg_temp.row_of(p_id text) returns text language sql stable as $$
  select status || ':' || coalesce(method, '-') || ':' || (receipt_number is not null)::text || ':' || coalesce(array_length(gateway_event_ids, 1), 0)::text from app.payments where razorpay_payment_id = p_id
$$;

-- Failed, then captured, on the same payment id.
select is(pg_temp.pay('pay_1', 'order_1', 'failed', 'evt_1'), 'failed', 'the failure is taken');
select is(pg_temp.row_of('pay_1'), 'failed:upi:false:1', 'by the row of the order, which takes the payment id');
select is(pg_temp.fee(1), '50000:due', 'and the fee is still due');
select is(pg_temp.val(pg_temp.holder(1), format($$select (r ->> 'state') || ':' || (r ->> 'failed') from (select api.my_checkout(%L) r) x$$, (select j ->> 'payment_id' from s1))), 'open:true',
  'the payer is told the try failed, and may try again');
select is(pg_temp.pay('pay_1', 'order_1', 'captured', 'evt_2'), 'captured', 'a later capture beats it');
select is(pg_temp.row_of('pay_1'), 'captured:upi:true:2', 'with a receipt');
select is((select receipt_number ~ '^NA-R[0-9]{2}-[0-9]{6}$' and substr(receipt_number, 5, 2) = to_char(captured_at at time zone 'Asia/Kolkata', 'YY') from app.payments where razorpay_payment_id = 'pay_1'), true,
  'the receipt number names the India year of the payment');
select is((select status from app.applications where id = pg_temp.app(1)), 'fee_paid', 'the application moves to fee_paid');
select is((select string_agg(from_status || '>' || to_status || ':' || reason || ':' || coalesce(actor_id::text, 'none'), ',') from app.application_status_history where application_id = pg_temp.app(1)),
  'submitted>fee_paid:application_fee_paid:none', 'with one history row');
select is(pg_temp.fee(1), '50000:not_due', 'and the fee is not due');
create temp table before_again as select receipt_number, captured_at, updated_at, (select count(*) from app.audit_log) logs from app.payments where razorpay_payment_id = 'pay_1';
select is(pg_temp.pay('pay_1', 'order_1', 'captured', 'evt_2'), 'unchanged', 'the same news twice changes nothing');
select is((select count(*) from app.application_status_history where application_id = pg_temp.app(1)), 1::bigint, 'no second history row');
select is((select receipt_number || array_to_string(gateway_event_ids, ',') from app.payments where razorpay_payment_id = 'pay_1'), (select receipt_number || 'evt_1,evt_2' from before_again), 'the same number, the events once each');
select is((select count(*) from app.audit_log), (select logs from before_again), 'and no audit row');

-- Out of order: captured, then the older news arrives late.
select is(pg_temp.pay('pay_1', 'order_1', 'authorized', 'evt_3'), 'unchanged', 'authorized after captured moves nothing');
select is(pg_temp.pay('pay_1', 'order_1', 'failed', 'evt_4'), 'unchanged', 'nor does failed');
select is(pg_temp.row_of('pay_1'), 'captured:upi:true:4', 'captured still, the events kept');

-- Failed, then captured as a new payment id on the same order.
select is(pg_temp.val(pg_temp.holder(2), $$select api.start_payment(pg_temp.app(11), 'application_fee') ->> 'status'$$), 'ready', 'another student starts');
select is(pg_temp.svc(format($$select api.svc_attach_order(%L, 'order_11') ->> 'order_id'$$, (select id from app.payments where application_id = pg_temp.app(11)))), 'order_11', 'with an order');
select is(pg_temp.pay('pay_11a', 'order_11', 'failed', 'evt_11a'), 'failed', 'one attempt fails');
select is(pg_temp.pay('pay_11b', 'order_11', 'captured', 'evt_11b'), 'captured', 'the next one on the same order is taken');
select is((select string_agg(razorpay_payment_id || ':' || status || ':' || payer || ':' || amount_paise, ',' order by razorpay_payment_id) from app.payments where application_id = pg_temp.app(11)),
  'pay_11a:failed:guardian:50000,pay_11b:captured:guardian:50000', 'two rows, one of them captured');
select is((select status from app.applications where id = pg_temp.app(11)), 'fee_paid', 'and the application moved once');

-- Duplicate: two orders for one fee, both captured.
insert into app.payments (tenant_id, application_id, payer, purpose, amount_paise, razorpay_order_id) values
  ('11111111-1111-4111-8111-000000000001', pg_temp.app(12), 'applicant', 'application_fee', 50000, 'order_12a'),
  ('11111111-1111-4111-8111-000000000001', pg_temp.app(12), 'guardian', 'application_fee', 50000, 'order_12b');
select is(pg_temp.pay('pay_12a', 'order_12a', 'captured', 'evt_12a'), 'captured', 'the first is the fee');
select is(pg_temp.pay('pay_12b', 'order_12b', 'captured', 'evt_12b'), 'duplicate', 'the second is a duplicate');
select is(pg_temp.row_of('pay_12b'), 'duplicate:upi:false:1', 'with no receipt number');
select is((select string_agg(r.reason || ':' || r.status || ':' || r.amount_paise, ',') from app.refunds r where r.application_id = pg_temp.app(12)), 'duplicate_capture:queued:50000', 'and one refund of the whole amount queued');
select is(pg_temp.pay('pay_12b', 'order_12b', 'captured', 'evt_12b'), 'unchanged', 'the same news again');
select is((select count(*) from app.refunds where application_id = pg_temp.app(12)), 1::bigint, 'makes no second refund');
select is((select count(*) from app.payments where application_id = pg_temp.app(12) and status = 'captured'), 1::bigint, 'one captured row for the fee');
select throws_ok(format($$update app.payments set status = 'captured' where razorpay_payment_id = 'pay_12b'$$), '23505', null, 'and the database refuses a second one');
select is((select count(*) from app.application_status_history where application_id = pg_temp.app(12)), 1::bigint, 'one history row');

-- An office payment captured first, then the gateway's news: the online one is the duplicate. T2's check goes through app.capture_payment.
insert into app.payments (id, tenant_id, application_id, payer, purpose, channel, method, amount_paise, reference, bank, received_on, recorded_by, recorded_at, checked_by, checked_at)
values ('dddddddd-0000-4000-8000-000000000013', '11111111-1111-4111-8111-000000000001', pg_temp.app(13), 'applicant', 'application_fee', 'office', 'dd', 50000, 'DD 001234', 'SBI', current_date,
  '44444444-4444-4444-8444-000000000001', now(), '44444444-4444-4444-8444-000000000002', now());
select is(app.capture_payment('dddddddd-0000-4000-8000-000000000013', 'dd', now(), now()), 'captured', 'the office payment is taken');
insert into app.payments (tenant_id, application_id, payer, purpose, amount_paise, razorpay_order_id) values
  ('11111111-1111-4111-8111-000000000001', pg_temp.app(13), 'applicant', 'application_fee', 50000, 'order_13');
select is(pg_temp.pay('pay_13', 'order_13', 'captured', 'evt_13'), 'duplicate', 'the online capture after it is the duplicate');
select is((select count(*) from app.refunds where application_id = pg_temp.app(13) and reason = 'duplicate_capture' and status = 'queued'), 1::bigint, 'returned');
select throws_ok($$update app.payments set checked_by = recorded_by where id = 'dddddddd-0000-4000-8000-000000000013'$$, '23514', null, 'an office payment is never checked by who recorded it');
select throws_ok($$update app.payments set reference = null where id = 'dddddddd-0000-4000-8000-000000000013'$$, '23514', null, 'and names its reference');
select throws_ok($$update app.payments set amount_paise = 0 where id = 'dddddddd-0000-4000-8000-000000000013'$$, '23514', null, 'and an amount');
select throws_ok(format($$update app.payments set note = 'x' where razorpay_payment_id = 'pay_13'$$), '23514', null, 'an online row has no office facts');
select throws_ok(format($$insert into app.payments (tenant_id, application_id, payer, purpose, channel, method, amount_paise, note, recorded_by)
  values ('11111111-1111-4111-8111-000000000001', %L, 'applicant', 'admission_fee', 'office', 'waiver', 100, 'why', '44444444-4444-4444-8444-000000000001')$$, pg_temp.app(13)), '23514', null, 'a waiver is nothing paid');
select throws_ok(format($$insert into app.payments (tenant_id, application_id, payer, purpose, channel, method, amount_paise, reference, bank, recorded_by)
  values ('11111111-1111-4111-8111-000000000001', %L, 'applicant', 'admission_fee', 'office', 'dd', 100, 'dd001234', 's b i', '44444444-4444-4444-8444-000000000001')$$, pg_temp.app(13)), '23505', null, 'one DD number of one bank pays once');
select throws_ok(format($$insert into app.payments (tenant_id, application_id, payer, purpose, method, amount_paise) values ('11111111-1111-4111-8111-000000000001', %L, 'applicant', 'admission_fee', 'offline', 1)$$, pg_temp.app(13)), '23514', null, 'offline is not a method any more');

-- ---- E. what is refused ---------------------------------------------------------------------------------------------------
insert into app.payments (tenant_id, application_id, payer, purpose, amount_paise, razorpay_order_id) values
  ('11111111-1111-4111-8111-000000000001', pg_temp.app(14), 'applicant', 'application_fee', 50000, 'order_14');
select is(pg_temp.pay('pay_14', 'order_14', 'captured', 'evt_14', 40000), 'wrong_amount', 'a wrong amount');
select is(pg_temp.pay('pay_14', 'order_14', 'captured', 'evt_14b', 50000, 'USD'), 'wrong_amount', 'or a wrong currency');
select is((select status || ':' || coalesce(razorpay_payment_id, 'none') || ':' || cardinality(gateway_event_ids) from app.payments where razorpay_order_id = 'order_14'), 'created:none:0', 'moves nothing');
select is((select string_agg(kind || ':' || gateway_payment_id || ':' || gateway_paise || ':' || our_paise, ',') from app.payment_gaps), 'wrong_amount:pay_14:40000:50000', 'and opens one gap');
select is((select count(*) from app.audit_log where action = 'alert' and detail ->> 'kind' = 'payment_gap'), 1::bigint, 'with one alert row');
create temp table counts as select (select count(*) from app.payments) p, (select count(*) from app.audit_log) l, (select count(*) from app.payment_gaps) g;
select is(pg_temp.pay('pay_x', 'order_nobody', 'captured', 'evt_x'), 'unknown_order', 'an order that is not ours');
select is((select (select count(*) from app.payments) = p and (select count(*) from app.audit_log) = l and (select count(*) from app.payment_gaps) = g from counts), true, 'writes nothing');
select is(pg_temp.pay('pay_14', 'order_14', 'captured', 'evt_k', 50000, 'INR', 'upi', jsonb_build_object(k, 'x')), 'error:22023', 'a key named ' || k || ' is refused')
from unnest(array['card', 'vpa', 'email', 'contact', 'notes']) k;
select is(pg_temp.pay('pay_14', 'order_14', 'wrong'), 'error:22023', 'a status the gateway does not have is refused');
select is((select status from app.payments where razorpay_order_id = 'order_14'), 'created', 'and nothing moved');
select is(pg_temp.val(pg_temp.holder(1), $$select api.svc_apply_payment('{}'::jsonb, 'e')::text$$), 'error:42501', 'only the server applies news');
-- An authorisation the gateway never captured goes back by itself: no money was taken, so it is a failed try and the fee is still due.
select is(pg_temp.pay('pay_14', 'order_14', 'authorized', 'evt_14a'), 'authorized', 'an authorisation waits');
select is(pg_temp.pay('pay_14', 'order_14', 'refunded', 'evt_14x', 50000, 'INR', 'upi', '{"captured": false, "amount_refunded": 50000}'), 'failed', 'given back uncaptured, it is a failed try');
select is((select status || ':' || coalesce(receipt_number, 'none') from app.payments where razorpay_payment_id = 'pay_14'), 'failed:none', 'with no receipt number');
select is((select status from app.applications where id = pg_temp.app(14)), 'submitted', 'the application stays where it was');
select is((select count(*) from app.application_status_history where application_id = pg_temp.app(14)), 0::bigint, 'with no history row');
select is(pg_temp.fee(14), '50000:due', 'the fee is still due');
select is(pg_temp.val(pg_temp.holder(2), $$select api.start_payment(pg_temp.app(14), 'application_fee') ->> 'status'$$), 'ready', 'and the payer may start again');
select is(pg_temp.pay('pay_14', 'order_14', 'refunded', 'evt_14r', 50000, 'INR', 'upi', '{"captured": true, "amount_refunded": 50000}'), 'captured', 'money the gateway gave back was taken first');

-- ---- F. the admission fee ----------------------------------------------------------------------------------------------------
select is(pg_temp.adm(10), '0:not_due', 'no offer, no admission fee');
insert into app.offers (id, tenant_id, application_id, programme_id, fee_due_paise, expires_at, status, category_seat) values
  ('0ffe0000-0000-4000-8000-000000000010', '11111111-1111-4111-8111-000000000001', pg_temp.app(10), '33333333-3333-4333-8333-000000000001', 4200000, now() + interval '5 days', 'issued', 'obc_ncl');
-- R2-M9: every open offer holds a seat, as app.offer_seat writes it (an offer with none cannot be paid); the hold ends with the offer.
create function pg_temp.hold_offers() returns void language sql as $fn$
  insert into app.seat_matrix (tenant_id, programme_id, intake_id, category, horizontal, quota, sanctioned)
  select distinct o.tenant_id, o.programme_id, a.intake_id, 'gen', 'none', 'general', 100 from app.offers o join app.applications a on a.id = o.application_id
  on conflict do nothing;
  with h as (
    insert into app.seat_allocations (tenant_id, seat_matrix_id, application_id, lead_id, intake_id, status, held_at, expires_at)
    select o.tenant_id, s.id, a.id, a.lead_id, a.intake_id, 'held', least(now(), o.expires_at) - interval '1 day', o.expires_at
    from app.offers o join app.applications a on a.id = o.application_id
    join app.seat_matrix s on s.programme_id = o.programme_id and s.intake_id = a.intake_id and s.category = 'gen' and s.horizontal = 'none' and s.quota = 'general'
    where o.seat_allocation_id is null and o.status in ('issued', 'accepted')
    returning id, application_id)
  update app.offers o set seat_allocation_id = h.id from h where o.application_id = h.application_id and o.seat_allocation_id is null;
  update app.seat_allocations r set expires_at = o.expires_at from app.offers o where o.seat_allocation_id = r.id and r.status = 'held';
$fn$;
select pg_temp.hold_offers();
update app.applications set status = 'offer_issued' where id = pg_temp.app(10);
select is(pg_temp.adm(10), '4200000:answer_first', 'an offer not yet answered');
select is(pg_temp.val(pg_temp.holder(2), $$select api.start_payment(pg_temp.app(10), 'admission_fee') ->> 'status'$$), 'answer_first', 'cannot be paid online');
select is(pg_temp.fee(10), '50000:not_due', 'and no application fee once it moved on');
update app.offers set status = 'accepted' where id = '0ffe0000-0000-4000-8000-000000000010';
select pg_temp.hold_offers();
select is(pg_temp.adm(10), '4200000:due', 'accepted, it is due');
update app.offers set expires_at = now() - interval '1 minute' where id = '0ffe0000-0000-4000-8000-000000000010';
select pg_temp.hold_offers();
select is(pg_temp.adm(10), '4200000:expired', 'past its end, it is not taken');
update app.offers set expires_at = now() + interval '5 days' where id = '0ffe0000-0000-4000-8000-000000000010';
select pg_temp.hold_offers();
update app.applications set status = 'withdrawn' where id = pg_temp.app(10);
select is(pg_temp.adm(10), '0:not_due', 'nor after a withdrawal');
update app.applications set status = 'accepted' where id = pg_temp.app(10);

-- Waiting: an office payment, or an online one the gateway has authorised.
insert into app.payments (tenant_id, application_id, payer, purpose, channel, method, amount_paise, reference, recorded_by, recorded_at)
values ('11111111-1111-4111-8111-000000000001', pg_temp.app(10), 'applicant', 'admission_fee', 'office', 'bank_transfer', 4200000, 'UTR1234567', '44444444-4444-4444-8444-000000000001', now());
select is(pg_temp.val(pg_temp.holder(2), $$select api.start_payment(pg_temp.app(10), 'admission_fee') ->> 'status'$$), 'waiting', 'an office payment waits for its check');
select is((select string_agg((d ->> 'purpose') || ':' || (d ->> 'code') || ':' || (d ->> 'waiting'), ',') from jsonb_array_elements(pg_temp.val(pg_temp.holder(2), $$select api.my_payments(pg_temp.lead(10)) -> 'due'$$)::jsonb) d),
  'admission_fee:due:office', 'and the list says so');
select is((select string_agg((p ->> 'state') || ':' || (p ->> 'method'), ',') from jsonb_array_elements(pg_temp.val(pg_temp.holder(2), $$select api.my_payments(pg_temp.lead(10)) -> 'payments'$$)::jsonb) p),
  'checking:bank_transfer', 'as a payment being checked');
select throws_ok(format($$insert into app.payments (tenant_id, application_id, payer, purpose, channel, method, amount_paise, reference, recorded_by)
  values ('11111111-1111-4111-8111-000000000001', %L, 'applicant', 'admission_fee', 'office', 'dd', 4200000, 'ZZ9999', '44444444-4444-4444-8444-000000000001')$$, pg_temp.app(10)), '23505', null, 'one office payment waits for a fee');
update app.payments set status = 'failed' where application_id = pg_temp.app(10) and channel = 'office';
select is(pg_temp.val(pg_temp.holder(2), $$select api.start_payment(pg_temp.app(10), 'admission_fee') ->> 'status'$$), 'ready', 'a refused one is out of the way');
select is(pg_temp.svc(format($$select api.svc_attach_order(%L, 'order_10') ->> 'order_id'$$, (select id from app.payments where application_id = pg_temp.app(10) and channel = 'online'))), 'order_10', 'an order for the admission fee');
select is(pg_temp.pay('pay_10', 'order_10', 'authorized', 'evt_10a', 4200000, 'INR', 'card'), 'authorized', 'authorised');
select is(pg_temp.val(pg_temp.holder(2), $$select api.start_payment(pg_temp.app(10), 'admission_fee') ->> 'status'$$), 'waiting', 'nobody pays again while it is on its way');
select is((select d ->> 'waiting' from jsonb_array_elements(pg_temp.val(pg_temp.holder(2), $$select api.my_payments(pg_temp.lead(10)) -> 'due'$$)::jsonb) d), 'gateway', 'and the list says so');
update app.payments set updated_at = now() - interval '4 days' where razorpay_payment_id = 'pay_10';
select is(pg_temp.val(pg_temp.holder(2), $$select api.start_payment(pg_temp.app(10), 'admission_fee') ->> 'status'$$), 'ready', 'after three days it may be tried again');
select is(pg_temp.val(pg_temp.holder(2), $$select api.start_payment(pg_temp.app(10), 'admission_fee') ->> 'status'$$), 'ready', 'and starting does not make it wait again');
select is(pg_temp.pay('pay_10', 'order_10', 'captured', 'evt_10b', 4200000, 'INR', 'card'), 'captured', 'captured at last');
select is((select status from app.applications where id = pg_temp.app(10)), 'accepted', 'an admission fee moves no application status');
select is(pg_temp.adm(10), '0:not_due', 'and is not due any more');
select is(pg_temp.val(pg_temp.holder(2), $$select api.my_payments(pg_temp.lead(10)) ->> 'due'$$), '[]', 'nothing due');

-- Consent withdrawn after a payment started: the news is still applied.
select is(pg_temp.val(pg_temp.holder(2), $$select api.start_payment(pg_temp.app(2), 'application_fee') ->> 'status'$$), 'ready', 'a child''s fee is started');
select is(pg_temp.svc(format($$select api.svc_attach_order(%L, 'order_2') ->> 'order_id'$$, (select id from app.payments where application_id = pg_temp.app(2)))), 'order_2', 'with an order');
insert into app.consents (tenant_id, lead_id, purpose, withdrawn_at, notice_id, channel) values ('11111111-1111-4111-8111-000000000001', pg_temp.lead(2), 'application_processing', now(), 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'portal');
update app.leads set erasure_state = 'restricted', restricted_at = now() where id = pg_temp.lead(2);
select is(pg_temp.pay('pay_2', 'order_2', 'captured', 'evt_2a'), 'captured', 'the gateway''s news is applied to a withdrawn, restricted profile: the money is real');
select is(pg_temp.val(pg_temp.holder(2), format($$select api.my_checkout(%L) ->> 'code'$$, (select id from app.payments where razorpay_payment_id = 'pay_2'))), 'no_access', 'which reads nothing');
update app.leads set erasure_state = 'none', restricted_at = null where id = pg_temp.lead(2);
select is(pg_temp.val(pg_temp.holder(2), $$select api.start_payment(pg_temp.app(2), 'application_fee') ->> 'status'$$), 'not_due', 'a paid fee is not started again');
select is(pg_temp.val(pg_temp.holder(2), format($$select api.my_checkout(%L) ->> 'state'$$, (select id from app.payments where razorpay_payment_id = 'pay_2'))), 'paid', 'and the page says paid');

-- The payer's own list.
create temp table mine as select pg_temp.val(pg_temp.holder(1), $$select api.my_payments(pg_temp.lead(1))::text$$)::jsonb j;
select is((select (j ->> 'granted') || ':' || (j ->> 'code') || ':' || (j ->> 'online') || ':' || (j ->> 'due') from mine), 'true:ok:true:[]', 'the fee is paid');
select is((select string_agg(distinct (select string_agg(k, ',' order by k) from jsonb_object_keys(p) k), ';') from mine, jsonb_array_elements(j -> 'payments') p),
  'amount_paise,application_number,id,method,paid_at,purpose,receipt,state', 'and no other fact');
select is((select string_agg((p ->> 'state') || ':' || (p ->> 'amount_paise') || ':' || (p ->> 'method'), ',') from mine, jsonb_array_elements(j -> 'payments') p), 'paid:50000:upi', 'one line, no failed or started attempt');
select is((select string_agg(p ->> 'state', ',' order by p ->> 'state') from jsonb_array_elements(pg_temp.val(pg_temp.holder(2), $$select api.my_payments(pg_temp.lead(12)) -> 'payments'$$)::jsonb) p), 'paid,refunding', 'a duplicate is being returned');
select is(pg_temp.val(pg_temp.holder(2), $$select api.my_payments(pg_temp.lead(10))::text ~* 'obc|category|quota|programme|status'$$), 'false', 'no category, quota, programme or status in it');
select is(pg_temp.val(pg_temp.holder(5), $$select api.my_payments(pg_temp.lead(3))::text$$), '{"code": "no_access", "granted": false}', 'a parent who cannot pay reads nothing');
select is(pg_temp.val(pg_temp.holder(2), $$select api.my_payments(pg_temp.lead(4)) ->> 'code'$$), 'no_access', 'nor a restricted profile');
select is(pg_temp.val(pg_temp.holder(4), $$select api.my_payments(pg_temp.lead(3)) ->> 'online'$$), 'true', 'a linked parent who can pay reads');
select is(pg_temp.val(null, $$select api.my_payments(pg_temp.lead(3))::text$$), 'error:42501', 'a signed-out caller may not call');

-- ---- G. events from the webhook ------------------------------------------------------------------------------------------
select is(pg_temp.svc($$select api.svc_store_payment_event('wh_1', 'pay_77', '2027-03-01 10:00+05:30') ->> 'stored'$$), 'true', 'stored');
select is(pg_temp.svc($$select api.svc_store_payment_event('wh_1', 'pay_77', '2027-03-01 10:00+05:30') ->> 'stored'$$), 'false', 'once');
select is((select provider || ':' || kind || ':' || subject_ref || ':' || octet_length(payload_enc) from app.inbound_events where event_id = 'wh_1'), 'razorpay:payment:pay_77:0', 'ids only, no body');
select throws_ok($$update app.inbound_events set payload_enc = '\x01' where event_id = 'wh_1'$$, '23514', null, 'and none can be added');
select is(pg_temp.svc($$select api.svc_claim_inbound(50, '2027-03-02') ::text$$), '[]', 'the messaging worker does not take it');
select is(pg_temp.svc($$select (api.svc_claim_payment_events(10, '2027-03-01 10:00+05:30') -> 0 ->> 'payment_ref')$$), 'pay_77', 'the payment worker does');
select is(pg_temp.svc($$select api.svc_claim_payment_events(10, '2027-03-01 10:00+05:30')::text$$), '[]', 'and nobody else takes it meanwhile');
select pg_temp.svc(format($$select api.svc_retry_payment_event(%L, 'gateway_down', '2027-03-01 10:00+05:30')::text$$, (select id from app.inbound_events where event_id = 'wh_1')));
select is((select last_error || ':' || (next_attempt_at - timestamptz '2027-03-01 10:00+05:30') from app.inbound_events where event_id = 'wh_1'), 'gateway_down:00:01:00', 'a minute after the first try');
select is(pg_temp.svc($$select (api.svc_claim_payment_events(10, '2027-03-01 10:00:59+05:30'))::text$$), '[]', 'not before it');
select is(pg_temp.svc($$select (api.svc_claim_payment_events(10, '2027-03-01 10:01+05:30') -> 0 ->> 'attempts')$$), '2', 'then again');
select pg_temp.svc(format($$select api.svc_retry_payment_event(%L, 'gateway_down', '2027-03-01 10:01+05:30')::text$$, (select id from app.inbound_events where event_id = 'wh_1')));
select is((select next_attempt_at - timestamptz '2027-03-01 10:01+05:30' from app.inbound_events where event_id = 'wh_1'), interval '2 minutes', 'the wait doubles');
update app.inbound_events set attempts = 19, next_attempt_at = '2027-03-02 10:00+05:30' where event_id = 'wh_1';
select is(pg_temp.svc($$select (api.svc_claim_payment_events(10, '2027-03-02 10:00+05:30') -> 0 ->> 'attempts')$$), '20', 'the twentieth try');
select pg_temp.svc(format($$select api.svc_retry_payment_event(%L, 'gateway_down', '2027-03-02 10:00+05:30')::text$$, (select id from app.inbound_events where event_id = 'wh_1')));
select is((select next_attempt_at - timestamptz '2027-03-02 10:00+05:30' from app.inbound_events where event_id = 'wh_1'), interval '6 hours', 'six hours at most');
select is(pg_temp.svc($$select api.svc_claim_payment_events(10, '2027-04-01')::text$$), '[]', 'and no twenty first: the nightly run catches it');
select is(pg_temp.svc(format($$select api.svc_finish_payment_event(%L, null, '2027-03-02 10:00+05:30') ->> 'finished'$$, (select id from app.inbound_events where event_id = 'wh_1'))), 'true', 'finished');
select is((select coalesce(subject_ref, 'cleared') || ':' || (processed_at is not null)::text from app.inbound_events where event_id = 'wh_1'), 'cleared:true', 'and the payment''s id is gone');

-- GST: copied when the payment is captured, and never later.
select is((select count(*) from app.payments where gst_percent is not null or gstin is not null), 0::bigint, 'off, no receipt has a tax line');
update app.settings set fee_gstin = '36ABCDE1234F1Z5', fee_gst_percent = 18;
insert into app.payments (tenant_id, application_id, payer, purpose, amount_paise, razorpay_order_id) values
  ('11111111-1111-4111-8111-000000000001', pg_temp.app(3), 'applicant', 'application_fee', 50000, 'order_gst');
select is(pg_temp.pay('pay_gst', 'order_gst', 'captured', 'evt_gst'), 'captured', 'captured while GST is on');
update app.settings set fee_gstin = null, fee_gst_percent = null;
select is((select gst_percent::text || ':' || gstin from app.payments where razorpay_payment_id = 'pay_gst'), '18.00:36ABCDE1234F1Z5', 'the receipt keeps what it was');

select * from finish();
rollback;
