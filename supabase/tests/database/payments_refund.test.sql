-- R2-M6 T1: the refund pass. A queued refund goes to the gateway, is sent, then processed (the payment reads refunded) or failed. A refund nobody
-- could send for a day, and one the gateway refused, are gaps. Policy refunds (requested, R2-M7) are never touched here.
begin;
select plan(30);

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
create function pg_temp.app(n integer) returns uuid language sql immutable as $$ select ('abababab-abab-4bab-8bab-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.pid(n integer) returns uuid language sql immutable as $$ select ('dddddddd-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.rid(n integer) returns uuid language sql immutable as $$ select ('eeee0000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;

insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
insert into app.programmes (id, tenant_id, name, level) values ('33333333-3333-4333-8333-000000000001', '11111111-1111-4111-8111-000000000001', 'BSc', 'UG');
insert into app.intakes (id, tenant_id, academic_year, opens_on) values ('eeeeeeee-eeee-4eee-8eee-000000000001', '11111111-1111-4111-8111-000000000001', '2027-28', current_date - 1);
insert into app.leads (id, tenant_id, enquiry_ref, first_name, dob_declared) values ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'NA-27-PR0001', 'A', '2000-01-01');
insert into app.applications (id, tenant_id, lead_id, intake_id, programme_ids, status)
select pg_temp.app(n), '11111111-1111-4111-8111-000000000001', '77777777-7777-4777-8777-000000000001', 'eeeeeeee-eeee-4eee-8eee-000000000001', array['33333333-3333-4333-8333-000000000001']::uuid[], 'draft'
from generate_series(1, 1) n;
-- Four payments returned as duplicates, one whose refund is a policy one, one without a gateway id (an office payment).
insert into app.payments (id, tenant_id, application_id, payer, purpose, amount_paise, status, razorpay_payment_id)
select pg_temp.pid(n), '11111111-1111-4111-8111-000000000001', pg_temp.app(1), 'applicant', 'application_fee', 1000 * n, 'duplicate', case when n < 6 then 'pay_r' || n end from generate_series(1, 6) n;
insert into app.refunds (id, tenant_id, application_id, payment_id, reason, amount_paise, status, created_at)
select pg_temp.rid(n), '11111111-1111-4111-8111-000000000001', pg_temp.app(1), pg_temp.pid(n), case when n = 5 then 'policy' else 'duplicate_capture' end, 1000 * n,
  case when n = 5 then 'requested' else 'queued' end, '2027-03-01 10:00+05:30' from generate_series(1, 6) n;
select throws_ok(format($$insert into app.refunds (tenant_id, application_id, payment_id, reason, amount_paise) values ('11111111-1111-4111-8111-000000000001', %L, %L, 'duplicate_capture', 1)$$, pg_temp.app(1), pg_temp.pid(1)),
  '23505', null, 'one duplicate refund for a payment');

create temp table c1 as select pg_temp.svc($$select api.svc_claim_refunds(10, '2027-03-01 11:00+05:30')::text$$)::jsonb j;
select is((select string_agg(e ->> 'payment_ref', ',' order by e ->> 'payment_ref') from c1, jsonb_array_elements(j) e), 'pay_r1,pay_r2,pay_r3,pay_r4', 'queued ones with a gateway payment, and no policy one');
select is((select string_agg(distinct (select string_agg(k, ',' order by k) from jsonb_object_keys(e) k), ';') from c1, jsonb_array_elements(j) e), 'amount_paise,attempts,gateway_refund_id,id,payment_ref', 'what the worker needs');
select is((select (e ->> 'amount_paise') || ':' || (e ->> 'attempts') from c1, jsonb_array_elements(j) e where e ->> 'payment_ref' = 'pay_r2'), '2000:1', 'the amount and the try');
select is(pg_temp.svc($$select api.svc_claim_refunds(10, '2027-03-01 11:00+05:30')::text$$), '[]', 'not claimed twice at once');
select is((select count(*) from app.payment_gaps), 0::bigint, 'no gap within a day');

select is(pg_temp.svc(format($$select api.svc_refund_result(%L, 'sent', 'rfnd_1', null, '2027-03-01 11:00+05:30') ->> 'status'$$, pg_temp.rid(1))), 'sent', 'sent');
select is(pg_temp.svc(format($$select api.svc_refund_result(%L, 'processed', 'rfnd_1', null, '2027-03-01 12:00+05:30') ->> 'status'$$, pg_temp.rid(1))), 'processed', 'processed');
select is((select r.status || ':' || r.gateway_refund_id || ':' || (r.processed_at is not null)::text || ':' || p.status from app.refunds r join app.payments p on p.id = r.payment_id where r.id = pg_temp.rid(1)),
  'processed:rfnd_1:true:refunded', 'the payment reads refunded');
select is(pg_temp.svc(format($$select api.svc_refund_result(%L, 'failed', null, 'late', '2027-03-01 13:00+05:30') ->> 'status'$$, pg_temp.rid(1))), 'processed', 'a finished refund does not move');
select is(pg_temp.svc(format($$select api.svc_refund_result(%L, 'processed', 'rfnd_2', null, '2027-03-01 12:00+05:30') ->> 'status'$$, pg_temp.rid(2))), 'processed', 'processed straight from queued');
select is(pg_temp.svc(format($$select api.svc_refund_result(%L, 'failed', null, 'Not Enough Balance!', '2027-03-01 12:00+05:30') ->> 'status'$$, pg_temp.rid(3))), 'failed', 'refused by the gateway');
select is((select last_error from app.refunds where id = pg_temp.rid(3)), 'not_enough_balance_', 'kept as a code, never the words');
select is((select string_agg(kind || ':' || refund_id || ':' || payment_id, ',') from app.payment_gaps), 'refund_failed:' || pg_temp.rid(3) || ':' || pg_temp.pid(3), 'a gap');
select is((select count(*) from app.audit_log where action = 'alert' and detail ->> 'kind' = 'payment_gap'), 1::bigint, 'and an alert');
select is(pg_temp.svc(format($$select api.svc_refund_result(%L, null, null, 'timeout', '2027-03-01 12:00+05:30') ->> 'status'$$, pg_temp.rid(4))), 'queued', 'a passing failure leaves it queued');
select is((select last_error || ':' || (next_attempt_at - timestamptz '2027-03-01 12:00+05:30') from app.refunds where id = pg_temp.rid(4)), 'timeout:00:01:00', 'tried later');
select is(pg_temp.svc(format($$select api.svc_refund_result(%L, 'sent', 'rfnd_5', null, '2027-03-01 12:00+05:30') ->> 'status'$$, pg_temp.rid(5))), 'requested', 'a policy refund is never touched');
select is(pg_temp.svc(format($$select api.svc_refund_result(%L, 'later', null, null, '2027-03-01 12:00+05:30') ->> 'status'$$, pg_temp.rid(4))), 'error:22023', 'only sent, processed, failed or nothing');
select is(pg_temp.svc(format($$select api.svc_refund_result(%L, 'sent', 'rfnd_x', null, '2027-03-01 12:00+05:30') ->> 'status'$$, pg_temp.rid(99))), 'not_found', 'an unknown refund');

-- A day on, the one still not accepted is late, once, and it stays closed once a person closed it with a note.
select is(pg_temp.svc($$select jsonb_array_length(api.svc_claim_refunds(10, '2027-03-02 10:00:01+05:30'))::text$$), '1', 'the queued one is claimed again, the failed and processed ones not');
select is((select string_agg(refund_id::text, ',' order by refund_id) from app.payment_gaps where kind = 'refund_late'), pg_temp.rid(4) || ',' || pg_temp.rid(6), 'late after a day, the office''s refund too');
select is(pg_temp.svc($$select jsonb_array_length(api.svc_claim_refunds(10, '2027-03-02 12:00+05:30'))::text$$), '1', 'and again');
select is((select count(*) from app.payment_gaps where kind = 'refund_late'), 2::bigint, 'one gap each');
update app.payment_gaps set closed_at = now(), closed_how = 'note', close_note = 'returned by cheque' where kind = 'refund_late';
select is(pg_temp.svc($$select jsonb_array_length(api.svc_claim_refunds(10, '2027-03-03 12:00+05:30'))::text$$), '1', 'still claimed');
select is((select count(*) from app.payment_gaps where kind = 'refund_late'), 2::bigint, 'a gap closed with a note is not opened again');
select is((select count(*) from app.audit_log where action = 'alert' and detail ->> 'kind' = 'payment_gap'), 3::bigint, 'one alert for each gap');
select is(pg_temp.svc($$select api.svc_claim_refunds(10, '2027-03-03 12:00+05:30')::text$$) ~ 'rfnd_2', false, 'a processed refund is not asked about again');

-- Given back whole by hand in the gateway's dashboard, in parts: done, with no refund id to hold.
select is(pg_temp.svc(format($$select api.svc_refund_result(%L, 'processed', null, null, '2027-03-03 13:00+05:30') ->> 'status'$$, pg_temp.rid(4))), 'processed', 'processed with no id');
select is((select p.status || ':' || coalesce(r.gateway_refund_id, 'none') from app.refunds r join app.payments p on p.id = r.payment_id where r.id = pg_temp.rid(4)), 'refunded:none', 'and the payment reads refunded');

select * from finish();
rollback;
