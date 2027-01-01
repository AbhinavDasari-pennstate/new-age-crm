-- R2-M9: admission money and seats together. An admission fee, by the gateway or through the office, ends in one state: a seat, or the
-- whole amount on its way back. Every offer here is made by app.offer_seat and every payment goes through the real payment functions.
--   A. paying for a held seat: the offer on the row, the one grace
--   B. duplicate and failed then captured
--   C. a late capture, with a seat free and with none; the message; a second offer after a lost seat
--   D. upgrades, dearer and cheaper
--   E. money after a decline
--   F. the office: approved after the hold ran out
begin;
select plan(82);

create function pg_temp.val(p_sub uuid, p_stmt text) returns text language plpgsql as $fn$
declare v text; v_state text;
begin
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', p_sub, 'aal', 'aal2')::text, true);
  begin
    set local role authenticated;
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

create function pg_temp.uid(p integer) returns uuid language sql immutable as $$ select ('00000000-0000-4000-8000-' || lpad(p::text, 12, '0'))::uuid $$;
create function pg_temp.lead(n integer) returns uuid language sql immutable as $$ select pg_temp.uid(1000 + n) $$;
create function pg_temp.app(n integer) returns uuid language sql immutable as $$ select pg_temp.uid(2000 + n) $$;
create function pg_temp.prog(n integer) returns uuid language sql immutable as $$ select pg_temp.uid(3000 + n) $$;
create function pg_temp.cell(n integer) returns uuid language sql immutable as $$ select pg_temp.uid(4000 + n) $$;
create function pg_temp.holder(n integer) returns uuid language sql immutable as $$ select pg_temp.uid(5000 + n) $$;
create function pg_temp.acc(n integer) returns uuid language sql immutable as $$ select pg_temp.uid(6000 + n) $$;

insert into app.tenants (id, name) values (pg_temp.uid(900), 'College One');
insert into app.settings (singleton, tenant_id, parent_path_signoff_ref, payments_ready_ref) values (true, pg_temp.uid(900), 'LAW-1', 'OWNER-1');
insert into app.fee_schedules (id, tenant_id, name) values (pg_temp.uid(800), pg_temp.uid(900), 'Fees');
insert into app.fee_items (id, tenant_id, fee_schedule_id, kind, amount_paise) values (pg_temp.uid(801), pg_temp.uid(900), pg_temp.uid(800), 'admission_fee', 100000);
insert into app.intakes (id, tenant_id, academic_year, opens_on, fee_schedule_id)
values (pg_temp.uid(41), pg_temp.uid(900), '2027-28', (now() at time zone 'Asia/Kolkata')::date - 5, pg_temp.uid(800));
insert into app.consent_notices (id, tenant_id, version, language, body) values
  (pg_temp.uid(700), pg_temp.uid(900), 1, 'en',
   '{"title":"t","intro":"i","withdrawal":"w","fields":[{"key":"name","label":"Name"}],"purposes":[{"purpose":"counselling_contact","label":"l","detail":"d","required":true},{"purpose":"application_processing","label":"a","detail":"d","required":false}]}');
insert into auth.users (id, email) select pg_temp.acc(n), 'acc' || n || '@sp.invalid' from generate_series(1, 2) n;
insert into app.staff_users (id, tenant_id, name) select pg_temp.acc(n), pg_temp.uid(900), 'Accounts ' || n from generate_series(1, 2) n;
insert into app.memberships (tenant_id, staff_user_id, role_id, programme_ids, queue_stages)
select pg_temp.uid(900), pg_temp.acc(n), (select id from app.roles where code = 'ACC'), '{}', '{}' from generate_series(1, 2) n;

create function pg_temp.programme(n integer, seats integer) returns void language sql as $$
  insert into app.programmes (id, tenant_id, name, level) values (pg_temp.prog(n), pg_temp.uid(900), 'P' || n, 'UG');
  insert into app.seat_matrix (id, tenant_id, programme_id, intake_id, category, horizontal, quota, sanctioned)
  values (pg_temp.cell(n), pg_temp.uid(900), pg_temp.prog(n), pg_temp.uid(41), 'gen', 'none', 'general', seats) $$;
create function pg_temp.person(n integer, progs integer[]) returns void language plpgsql as $$
begin
  insert into auth.users (id, email) values (pg_temp.holder(n), 'h' || n || '@sp.invalid');
  insert into app.account_holders (id, tenant_id, kind) values (pg_temp.holder(n), pg_temp.uid(900), 'self');
  insert into app.leads (id, tenant_id, enquiry_ref, first_name, dob_declared, phone_bidx)
  values (pg_temp.lead(n), pg_temp.uid(900), 'NA-27-SP' || lpad(n::text, 4, '0'), 'P' || n, date '2000-01-01', 'p' || n);
  insert into app.account_profile_links (tenant_id, account_holder_id, lead_id, relation, owner, can_view, can_pay, consent_giver)
  values (pg_temp.uid(900), pg_temp.holder(n), pg_temp.lead(n), 'self', true, true, true, true);
  insert into app.consents (tenant_id, lead_id, purpose, given_at, notice_id, channel)
  select pg_temp.uid(900), pg_temp.lead(n), p, now(), pg_temp.uid(700), 'portal' from unnest(array['counselling_contact', 'application_processing']) p;
  insert into app.applications (id, tenant_id, lead_id, intake_id, programme_ids, status, application_number, submitted_at)
  values (pg_temp.app(n), pg_temp.uid(900), pg_temp.lead(n), pg_temp.uid(41), array(select pg_temp.prog(x) from unnest(progs) x), 'shortlisted',
    'NA-A27-' || lpad(n::text, 6, '0'), now());
end $$;
-- The seat_lost message, approved on WhatsApp.
insert into app.templates (tenant_id, code, name, channel, language, category, body, variable_count, consent_purpose, system_use, wa_template_name, wa_approval_status)
values (pg_temp.uid(900), 'seat_lost', 'Seat lost', 'whatsapp', 'en', 'utility', 'Your seat could not be given. The money is coming back.', 0, 'application_processing', 'seat_lost', 'seat_lost', 'approved');

create temp table last_offer (who integer primary key, id uuid);
create function pg_temp.offer(n integer, c integer) returns text language plpgsql as $f$
declare v jsonb;
begin
  -- Offers of one test transaction share a time: the older ones are moved back so "latest" is what it is in production.
  update app.offers set created_at = created_at - interval '1 hour' where application_id = pg_temp.app(n);
  v := app.offer_seat(pg_temp.app(n), pg_temp.cell(c), now() + interval '7 days');
  if v ->> 'offer_id' is not null then
    insert into last_offer values (n, (v ->> 'offer_id')::uuid) on conflict (who) do update set id = excluded.id;
  end if;
  return v ->> 'status';
end $f$;
create function pg_temp.offer_id(n integer) returns uuid language sql as $$ select l.id from last_offer l where l.who = $1 $$;
create function pg_temp.accept(n integer) returns text language sql as $$ select app.accept_offer(pg_temp.offer_id(n)) $$;
create function pg_temp.adm(n integer) returns text language sql stable as $$ select string_agg(amount_paise || ':' || code, ',') from app.fee_due(pg_temp.app(n), 'admission_fee') $$;
create function pg_temp.lapse(n integer) returns void language sql as $$
  update app.seat_allocations set expires_at = now() - interval '1 second' where application_id = pg_temp.app(n) and status = 'held' $$;
create function pg_temp.expire() returns text language sql as $$ select pg_temp.svc('select api.svc_expire_holds()::text') $$;
create function pg_temp.rows(n integer) returns text language sql stable as $$
  select string_agg(s.status || coalesce(':' || s.released_reason, ''), ',' order by s.status, s.released_reason) from app.seat_allocations s where s.application_id = pg_temp.app(n) $$;
create function pg_temp.start(n integer) returns jsonb language sql as $$
  select pg_temp.val(pg_temp.holder(n), format($q$select api.start_payment(%L, 'admission_fee')::text$q$, pg_temp.app(n)))::jsonb $$;
-- An order for the open online payment of person n, as the server makes it.
create function pg_temp.order_for(n integer, p_order text) returns text language sql as $$
  select pg_temp.svc(format($q$select api.svc_attach_order(%L, %L) ->> 'order_id'$q$,
    (select id from app.payments where application_id = pg_temp.app(n) and channel = 'online' and status = 'created' and razorpay_order_id is null), p_order)) $$;
create function pg_temp.news(p_id text, p_order text, p_amount bigint, p_status text default 'captured') returns text language sql as $$
  select pg_temp.svc(format($q$select api.svc_apply_payment(%L::jsonb) ->> 'status'$q$,
    jsonb_build_object('id', p_id, 'order_id', p_order, 'amount', p_amount, 'currency', 'INR', 'status', p_status, 'method', 'upi',
      'captured', p_status = 'captured', 'amount_refunded', 0, 'created_at', floor(extract(epoch from now() - interval '1 minute'))::bigint))) $$;
create function pg_temp.pay_status(p_id text) returns text language sql stable as $$ select status from app.payments where razorpay_payment_id = p_id $$;
create function pg_temp.refunds_of(p_id text) returns text language sql stable as $$
  select string_agg(r.reason || ':' || r.amount_paise || ':' || r.status, ',' order by r.reason) from app.refunds r join app.payments m on m.id = r.payment_id where m.razorpay_payment_id = p_id $$;
create function pg_temp.mine(n integer) returns jsonb language sql as $$
  select pg_temp.val(pg_temp.holder(n), format('select api.my_payments(%L)::text', pg_temp.lead(n)))::jsonb $$;
create function pg_temp.messages(n integer) returns bigint language sql stable as $$
  select count(*) from app.message_sends s join app.templates t on t.id = s.template_id where s.lead_id = pg_temp.lead(n) and t.system_use = 'seat_lost' $$;
create function pg_temp.rec(n integer, p_ref text, p_method text default 'dd') returns text language sql as $$
  select pg_temp.val(pg_temp.acc(1), format($q$select api.record_office_payment(%L, 'admission_fee', %L, %L, %L, %L::date, %L) ->> 'status'$q$,
    pg_temp.app(n), p_method, case when p_method <> 'waiver' then p_ref end, case when p_method = 'dd' then 'SBI' end,
    (now() at time zone 'Asia/Kolkata')::date, case when p_method = 'waiver' then 'Scholarship' end)) $$;
create function pg_temp.chk(n integer) returns text language sql as $$
  select pg_temp.val(pg_temp.acc(2), format($q$select api.check_office_payment(%L, true) ->> 'status'$q$,
    (select id from app.payments where application_id = pg_temp.app(n) and channel = 'office' and status = 'created'))) $$;

-- ---- A. paying for a held seat ------------------------------------------------------------------------------------------------
select pg_temp.programme(1, 5);
select pg_temp.person(1, '{1}');
select pg_temp.offer(1, 1);
select is(pg_temp.adm(1), '100000:answer_first', 'an offer not answered yet');
select pg_temp.accept(1);
select is(pg_temp.adm(1), '100000:due', 'accepted, the whole fee is due');
create temp table hold1 as select expires_at from app.seat_allocations where application_id = pg_temp.app(1);
create temp table s1 as select pg_temp.start(1) j;
select is((select j ->> 'status' from s1), 'ready', 'the payment starts');
select is((select offer_id from app.payments where id = ((select j ->> 'payment_id' from s1))::uuid), pg_temp.offer_id(1), 'and the row names the offer');
select is((select expires_at - (select expires_at from hold1) from app.seat_allocations where application_id = pg_temp.app(1)), interval '15 minutes', 'the hold gets its one grace');
select pg_temp.start(1);
select is((select (expires_at - (select expires_at from hold1))::text || ':' || (grace_at is not null)::text from app.seat_allocations where application_id = pg_temp.app(1)), '00:15:00:true', 'and no second one');
select pg_temp.order_for(1, 'order_1');
select is(pg_temp.news('pay_1', 'order_1', 100000), 'captured', 'the capture is taken');
select is(pg_temp.rows(1), 'allocated', 'and the seat is given');
select is(pg_temp.adm(1), '0:not_due', 'nothing more is due');

-- ---- B. a second capture, and failed then captured ------------------------------------------------------------------------------
insert into app.payments (tenant_id, application_id, payer, purpose, amount_paise, razorpay_order_id, offer_id)
values (pg_temp.uid(900), pg_temp.app(1), 'applicant', 'admission_fee', 100000, 'order_1b', pg_temp.offer_id(1));
select is(pg_temp.news('pay_1b', 'order_1b', 100000), 'duplicate', 'a second capture of the same offer is a duplicate');
select is(pg_temp.refunds_of('pay_1b'), 'duplicate_capture:100000:queued', 'and goes back whole');
select pg_temp.person(2, '{1}');
select pg_temp.offer(2, 1);
select pg_temp.accept(2);
select pg_temp.start(2);
select pg_temp.order_for(2, 'order_2');
select is(pg_temp.news('pay_2a', 'order_2', 100000, 'failed'), 'failed', 'a try fails');
select is(pg_temp.news('pay_2b', 'order_2', 100000), 'captured', 'the next try on the order is taken');
select is((select offer_id from app.payments where razorpay_payment_id = 'pay_2b'), pg_temp.offer_id(2), 'for the same offer');
select is(pg_temp.rows(2), 'allocated', 'one seat');

-- ---- C. a late capture ------------------------------------------------------------------------------------------------------------
select pg_temp.programme(2, 2);
select pg_temp.person(3, '{2}');
select pg_temp.offer(3, 2);
select pg_temp.accept(3);
select pg_temp.start(3);
select pg_temp.order_for(3, 'order_3');
select pg_temp.lapse(3);
select pg_temp.expire();
select is(pg_temp.news('pay_3', 'order_3', 100000), 'captured', 'late, with a seat free: taken');
select is(pg_temp.rows(3), 'allocated,released:expired', 'and the seat given');

select pg_temp.programme(3, 1);
select pg_temp.person(4, '{3}');
select pg_temp.person(5, '{3}');
select pg_temp.offer(4, 3);
select pg_temp.accept(4);
select pg_temp.start(4);
select pg_temp.order_for(4, 'order_4');
select pg_temp.lapse(4);
select pg_temp.expire();
select pg_temp.offer(5, 3);
select is(pg_temp.news('pay_4', 'order_4', 100000), 'no_seat', 'late, with none: the answer says so');
select is(pg_temp.pay_status('pay_4'), 'captured_no_seat', 'the payment says so too');
select is(pg_temp.refunds_of('pay_4'), 'captured_no_seat:100000:queued', 'the whole amount goes back');
select is((select reason from app.waitlist_entries where application_id = pg_temp.app(4) and promoted_at is null), 'lost_last_seat', 'first on the waitlist');
select is(pg_temp.messages(4), 1::bigint, 'and told once');
select is(pg_temp.news('pay_4', 'order_4', 100000), 'unchanged', 'the same news again');
select is(pg_temp.messages(4), 1::bigint, 'tells nobody twice');
select is((select app.queued_send_block_reason(s, now()) from app.message_sends s join app.templates t on t.id = s.template_id where t.system_use = 'seat_lost'), null::text, 'the queued message may leave');
-- app.queued_send_block_reason holds both milestones' rules. The campaign's own checks of it are in campaign_audience and campaign_send.
select is((select app.queued_send_block_reason(jsonb_populate_record(s, jsonb_build_object('campaign_id', gen_random_uuid())), now()) from app.message_sends s join app.templates t on t.id = s.template_id
    where t.system_use = 'seat_lost'), 'campaign_stopped', 'and a campaign''s message is still judged by its campaign first');
select is((select (p ->> 'state') || ':' || (p ->> 'on_waitlist') from jsonb_array_elements(pg_temp.mine(4) -> 'payments') p), 'no_seat:true', 'the payer reads no seat, and that they are waiting');
select is(pg_temp.val(pg_temp.holder(4), format($$select api.my_checkout(%L) ->> 'state'$$, (select id from app.payments where razorpay_payment_id = 'pay_4'))), 'no_seat', 'the checkout page too');

create temp table was as select status from app.applications where id = pg_temp.app(4);
update app.applications set status = 'withdrawn' where id = pg_temp.app(4);
select is((select p ->> 'on_waitlist' from jsonb_array_elements(pg_temp.mine(4) -> 'payments') p), 'false', 'somebody who withdrew is not told they are waiting');
update app.applications set status = (select status from was) where id = pg_temp.app(4);

-- The money is back: why, and the waitlist, are still said, the fee is not asked for again, and a message that waited for the morning may leave.
select pg_temp.svc(format($$select api.svc_refund_result(%L, 'processed', 'rfnd_4')::text$$, (select r.id from app.refunds r join app.payments m on m.id = r.payment_id where m.razorpay_payment_id = 'pay_4')));
select is(pg_temp.pay_status('pay_4'), 'refunded', 'the whole amount is back');
select is((select (p ->> 'state') || ':' || (p ->> 'on_waitlist') from jsonb_array_elements(pg_temp.mine(4) -> 'payments') p), 'no_seat_returned:true', 'the payer still reads that there was no seat, and that they are waiting');
select is((select count(*) from jsonb_array_elements(pg_temp.mine(4) -> 'due') d where d ->> 'purpose' = 'admission_fee'), 0::bigint, 'and is asked for nothing');
select is((select app.queued_send_block_reason(s, now()) from app.message_sends s join app.templates t on t.id = s.template_id where t.system_use = 'seat_lost'), null::text, 'the message still leaves');

-- A second offer after a lost seat: the old money is gone, the new offer is payable.
select is(app.decline_offer(pg_temp.offer_id(5)), 'declined', 'the holder gives the seat up');
insert into last_offer select 4, o.id from app.offers o where o.application_id = pg_temp.app(4) and o.status = 'issued' on conflict (who) do update set id = excluded.id;
update app.offers set created_at = created_at - interval '1 hour' where application_id = pg_temp.app(4) and status <> 'issued';
select pg_temp.accept(4);
select is(pg_temp.adm(4), '100000:due', 'somebody refunded for a lost seat can pay for the next one');
select pg_temp.start(4);
select pg_temp.order_for(4, 'order_4c');
select is(pg_temp.news('pay_4c', 'order_4c', 100000), 'captured', 'and does');
select is(pg_temp.rows(4), 'allocated,released:expired', 'and holds it');

-- ---- D. upgrades --------------------------------------------------------------------------------------------------------------------
select pg_temp.programme(4, 3);
select pg_temp.programme(5, 3);
select pg_temp.person(6, '{5,4}');
select pg_temp.offer(6, 4);
select pg_temp.accept(6);
select pg_temp.start(6);
select pg_temp.order_for(6, 'order_6');
select pg_temp.news('pay_6', 'order_6', 100000);
update app.fee_items set amount_paise = 150000 where id = pg_temp.uid(801);
select pg_temp.offer(6, 5);
select is(pg_temp.accept(6), 'accepted', 'a dearer seat waits for the balance');
select is(pg_temp.adm(6), '50000:due', 'only the difference is due');
create temp table s6 as select pg_temp.start(6) j;
select is((select j ->> 'amount_paise' from s6), '50000', 'and that is what starts');
select pg_temp.order_for(6, 'order_6b');
select is(pg_temp.news('pay_6b', 'order_6b', 50000), 'captured', 'paid');
select is(pg_temp.rows(6), 'allocated,released:upgraded', 'the new seat, and the old one given back');

update app.fee_items set amount_paise = 100000 where id = pg_temp.uid(801);
select pg_temp.person(7, '{5,4}');
select pg_temp.offer(7, 4);
select pg_temp.accept(7);
select pg_temp.start(7);
select pg_temp.order_for(7, 'order_7');
select pg_temp.news('pay_7', 'order_7', 100000);
update app.fee_items set amount_paise = 60000 where id = pg_temp.uid(801);
select pg_temp.offer(7, 5);
select is(pg_temp.accept(7), 'allocated', 'a cheaper seat is confirmed on the money already paid');
select is(pg_temp.refunds_of('pay_7'), 'upgrade_difference:40000:queued', 'the difference goes back');
select is((select (p ->> 'part_paise') || ':' || (p ->> 'part_returned') from jsonb_array_elements(pg_temp.mine(7) -> 'payments') p), '40000:false', 'and is said to be coming');
select is(pg_temp.svc(format($$select api.svc_refund_result(%L, 'processed', 'rfnd_7') ->> 'status'$$, (select r.id from app.refunds r join app.payments m on m.id = r.payment_id where m.razorpay_payment_id = 'pay_7'))),
  'processed', 'the difference is returned');
select is(pg_temp.pay_status('pay_7'), 'captured', 'the payment stays captured');
select is((select concat_ws(':', p ->> 'status', p ->> 'amount_paise', p ->> 'returned_paise', (p ->> 'returned_at') is not null)
    from jsonb_array_elements(pg_temp.val(pg_temp.holder(7), format('select api.privacy_export(%L)::text', pg_temp.lead(7)))::jsonb -> 'data' -> 'payments') p),
  'captured:100000:40000:t', 'and their copy of their data says how much came back, not only when');
select is((select (p ->> 'state') || ':' || (p ->> 'part_returned') from jsonb_array_elements(pg_temp.mine(7) -> 'payments') p), 'paid:true', 'the payer reads paid, with a part returned');
select is((select (r ->> 'returned_on' is null)::text || ':' || (r ->> 'part_returned_paise')
  from (select pg_temp.val(pg_temp.holder(7), format('select api.payment_receipt(%L)::text', (select id from app.payments where razorpay_payment_id = 'pay_7')))::jsonb r) x), 'true:40000', 'the receipt says a part, not the whole');
update app.fee_items set amount_paise = 100000 where id = pg_temp.uid(801);

-- ---- E. money after a decline -----------------------------------------------------------------------------------------------------
select pg_temp.person(8, '{1}');
select pg_temp.offer(8, 1);
select pg_temp.accept(8);
select pg_temp.start(8);
select pg_temp.order_for(8, 'order_8');
select app.decline_offer(pg_temp.offer_id(8));
select is(pg_temp.news('pay_8', 'order_8', 100000), 'no_seat', 'money after a decline gets no seat');
select is((select count(*) from app.waitlist_entries where application_id = pg_temp.app(8) and promoted_at is null) || ':' || pg_temp.messages(8), '0:0', 'no place on the waitlist and no message');

-- ---- F. the office ----------------------------------------------------------------------------------------------------------------
select pg_temp.person(9, '{1}');
select pg_temp.offer(9, 1);
select is(pg_temp.rec(9, 'DD 900001'), 'recorded', 'the office records a draft while the hold runs');
select pg_temp.lapse(9);
select pg_temp.expire();
select is(pg_temp.chk(9), 'approved', 'approved after the hold ran out, with a seat free');
select is(pg_temp.rows(9), 'allocated,released:expired', 'given a seat');

select pg_temp.programme(6, 1);
select pg_temp.person(10, '{6}');
select pg_temp.person(11, '{6}');
select pg_temp.offer(10, 6);
select pg_temp.rec(10, 'DD 900002');
select pg_temp.lapse(10);
select pg_temp.expire();
select pg_temp.offer(11, 6);
select is(pg_temp.chk(10), 'no_seat', 'approved with none left: the answer says which');
select is((select m.status || ':' || r.reason from app.payments m join app.refunds r on r.payment_id = m.id where m.application_id = pg_temp.app(10)), 'captured_no_seat:captured_no_seat', 'and the money is to be returned');

select pg_temp.person(12, '{1}');
select pg_temp.offer(12, 1);
select pg_temp.rec(12, 'x', 'waiver');
select pg_temp.lapse(12);
select pg_temp.expire();
select is(pg_temp.chk(12), 'changed', 'a waiver of an offer that ran out is not approved');

-- ---- G. what people read, and what is late or no longer to be said ----------------------------------------------------------------
create temp table figures as select pg_temp.val(pg_temp.acc(1), format('select api.payment_summary(%L::date, %L::date)::text',
  (now() at time zone 'Asia/Kolkata')::date - 1, (now() at time zone 'Asia/Kolkata')::date))::jsonb j;
select is((select (j ->> 'collected_paise') || ':' || (j -> 'by_purpose' -> 'admission_fee' ->> 'paise') from figures), '710000:710000',
  'money going back is not collected, and the difference is off its payment, in the splits too');
select is((select (j ->> 'returning_paise') || ':' || (j ->> 'returned_paise') from figures), '300000:140000', 'what is going back and what went back');
select is((select (x -> 'refund' ->> 'reason') || ':' || (x -> 'refund' ->> 'by_hand')
    from (select pg_temp.val(pg_temp.acc(1), format('select api.get_payment(%L)::text',
      (select id from app.payments where application_id = pg_temp.app(10))))::jsonb x) y), 'captured_no_seat:true', 'staff read why, and that the office returns it by hand');
update app.refunds set created_at = now() - interval '2 days' where application_id = pg_temp.app(10);
select pg_temp.svc('select api.svc_claim_refunds(10)::text');
select is((select count(*) || ':' || count(g.gateway_payment_id) from app.payment_gaps g join app.payments m on m.id = g.payment_id where g.kind = 'refund_late' and m.application_id = pg_temp.app(10)),
  '1:0', 'an office refund nobody sends is late after a day, named by its payment');
create temp view lost as select s from app.message_sends s join app.templates t on t.id = s.template_id where t.system_use = 'seat_lost' and s.lead_id = pg_temp.lead(4);
update app.leads set restricted_at = now(), erasure_state = 'restricted' where id = pg_temp.lead(4);
select is((select app.queued_send_block_reason(l.s, now()) from lost l), 'lead_unavailable', 'a restricted profile is not written to');
update app.leads set restricted_at = null, erasure_state = 'none' where id = pg_temp.lead(4);
select is((select app.queued_send_block_reason(l.s, now()) from lost l), 'seat_lost_over', 'nor is somebody told who has been given another seat since');

-- ---- H. late money for an older offer -------------------------------------------------------------------------------------------
-- A first offer that ran out, a better one accepted and its order open: the late money for the first pays the better seat, and the money
-- for the better seat is then a second payment and goes back whole.
select pg_temp.person(13, '{5,4}');
select pg_temp.offer(13, 4);
select pg_temp.accept(13);
select pg_temp.start(13);
select pg_temp.order_for(13, 'order_13');
select pg_temp.lapse(13);
select pg_temp.expire();
select pg_temp.offer(13, 5);
select pg_temp.accept(13);
select pg_temp.start(13);
select pg_temp.order_for(13, 'order_13b');
select is(pg_temp.news('pay_13', 'order_13', 100000), 'captured', 'the late money for the first offer is taken');
select is((select string_agg(s.seat_matrix_id::text, ',') from app.seat_allocations s where s.application_id = pg_temp.app(13) and s.status in ('held', 'allocated')), pg_temp.cell(5)::text, 'and the better seat is the one that is paid');
select is(pg_temp.news('pay_13b', 'order_13b', 100000), 'duplicate', 'the money for the better seat is a second payment');
select is(concat_ws(' ', pg_temp.refunds_of('pay_13'), pg_temp.refunds_of('pay_13b')), 'duplicate_capture:100000:queued', 'and goes back whole, as that');

-- The same, with the older seat gone: the money goes back, and somebody who holds or has paid for a seat they put higher is not told that
-- they wait for it. They are, once they have that other seat no more: the place on the waitlist is kept for them.
create function pg_temp.waits(n integer) returns text language sql as $$ select string_agg(p ->> 'on_waitlist', ',') from jsonb_array_elements(pg_temp.mine(n) -> 'payments') p where p ? 'on_waitlist' $$;
select pg_temp.person(14, '{5,4}');
update app.seat_matrix set sanctioned = sanctioned + 1 where id = pg_temp.cell(5);
select pg_temp.offer(14, 4);
select pg_temp.accept(14);
select pg_temp.start(14);
select pg_temp.order_for(14, 'order_14');
select pg_temp.lapse(14);
select pg_temp.expire();
select pg_temp.offer(14, 5);
select pg_temp.accept(14);
update app.seat_matrix set sanctioned = app.seats_taken(id) where id = pg_temp.cell(4);
select is(pg_temp.news('pay_14', 'order_14', 100000), 'no_seat', 'late money for a seat that is gone, while a better one is held');
select is(pg_temp.refunds_of('pay_14'), 'captured_no_seat:100000:queued', 'goes back whole');
select is(concat_ws(' ', pg_temp.messages(14), pg_temp.waits(14)), '0 false', 'nobody tells them they lost a seat and wait');
select pg_temp.start(14);
select pg_temp.order_for(14, 'order_14b');
select is(pg_temp.news('pay_14b', 'order_14b', 100000), 'captured', 'the better seat is paid');
select is(pg_temp.waits(14), 'false', 'and they still wait for nothing');
update app.seat_allocations set status = 'released', released_at = now(), released_reason = 'lapsed' where application_id = pg_temp.app(14) and status in ('held', 'allocated');
select is(pg_temp.waits(14), 'true', 'with that seat gone too, they do wait');

-- ---- I. money the gateway gave back before we heard of it ---------------------------------------------------------------------------
-- The office returned the whole amount on the gateway's own page, and only then does the news of the payment reach us.
create function pg_temp.returned(p_id text, p_order text) returns jsonb language sql immutable as $$
  select jsonb_build_object('id', p_id, 'order_id', p_order, 'amount', 100000, 'currency', 'INR', 'status', 'refunded', 'method', 'upi',
    'captured', true, 'amount_refunded', 100000, 'created_at', floor(extract(epoch from now() - interval '1 minute'))::bigint) $$;
select pg_temp.programme(7, 1);
select pg_temp.person(15, '{7}');
select pg_temp.offer(15, 7);
select pg_temp.accept(15);
select pg_temp.start(15);
select pg_temp.order_for(15, 'order_15');
select is(pg_temp.svc(format('select api.svc_apply_payment(%L::jsonb) ->> ''status''', pg_temp.returned('pay_15', 'order_15'))), 'refunded', 'an admission fee already returned in full is taken as returned');
select is(concat_ws(' ', pg_temp.rows(15), pg_temp.pay_status('pay_15'), pg_temp.refunds_of('pay_15')), 'held refunded', 'it gives no seat and queues nothing: the hold stays as it was');
select is((select concat_ws(':', p ->> 'state', p ->> 'receipt', (p ->> 'paid_at') is not null) from jsonb_array_elements(pg_temp.mine(15) -> 'payments') p), 'refunded:t', 'the payer reads that it was returned');
select is(pg_temp.svc(format('select api.svc_reconcile_missing(%L::jsonb)::text', jsonb_build_array(pg_temp.returned('pay_15', 'order_15')))), '[]', 'the nightly run does not look for it again');
select pg_temp.svc(format('select api.svc_reconcile(%L::date, %L::jsonb, ''[]'', 0)::text', (now() at time zone 'Asia/Kolkata')::date, jsonb_build_array(pg_temp.returned('pay_15', 'order_15'))));
select is((select string_agg(g.kind, ',') from app.payment_gaps g where g.gateway_payment_id = 'pay_15'), 'refund_unknown', 'and asks the office why it went back');
select is(pg_temp.adm(15), '100000:due', 'the fee is still to pay');
select pg_temp.start(15);
select pg_temp.order_for(15, 'order_15b');
select is(pg_temp.news('pay_15b', 'order_15b', 100000), 'captured', 'it can be paid again');
select is(pg_temp.rows(15), 'allocated', 'and that gives the seat');

select * from finish();
rollback;
