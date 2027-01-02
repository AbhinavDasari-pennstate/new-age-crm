-- R2-M9 acceptance (blueprint 7.17a): one Allocated seat and at most one Held upgrade for a person in an intake while the college
-- says so, and what a covered fee does. confirm_seat is called here as the payment functions will call it.
begin;
select plan(68);
-- People and places are made up. Functions are called as the migration role; every person holds one application.
create function pg_temp.uid(p integer) returns uuid language sql immutable as $$ select ('00000000-0000-4000-8000-' || lpad(p::text, 12, '0'))::uuid $$;
create function pg_temp.lead(n integer) returns uuid language sql immutable as $$ select pg_temp.uid(1000 + n) $$;
create function pg_temp.app(n integer) returns uuid language sql immutable as $$ select pg_temp.uid(2000 + n) $$;
create function pg_temp.prog(n integer) returns uuid language sql immutable as $$ select pg_temp.uid(3000 + n) $$;
create function pg_temp.cell(n integer) returns uuid language sql immutable as $$ select pg_temp.uid(4000 + n) $$;

insert into app.tenants (id, name) values (pg_temp.uid(900), 'College One');
insert into app.settings (singleton, tenant_id) values (true, pg_temp.uid(900));
insert into app.fee_schedules (id, tenant_id, name) values (pg_temp.uid(800), pg_temp.uid(900), 'Fees');
insert into app.fee_items (id, tenant_id, fee_schedule_id, kind, amount_paise) values (pg_temp.uid(801), pg_temp.uid(900), pg_temp.uid(800), 'admission_fee', 100000);
insert into app.intakes (id, tenant_id, academic_year, opens_on, fee_schedule_id)
values (pg_temp.uid(41), pg_temp.uid(900), '2027-28', (now() at time zone 'Asia/Kolkata')::date - 5, pg_temp.uid(800));

create function pg_temp.programme(n integer) returns void language sql as $$
  insert into app.programmes (id, tenant_id, name, level) values (pg_temp.prog(n), pg_temp.uid(900), 'P' || n, 'UG') $$;
create function pg_temp.add_cell(n integer, p integer, cat text, seats integer, hor text default 'none') returns void language sql as $$
  insert into app.seat_matrix (id, tenant_id, programme_id, intake_id, category, horizontal, quota, sanctioned)
  values (pg_temp.cell(n), pg_temp.uid(900), pg_temp.prog(p), pg_temp.uid(41), cat, hor, 'general', seats) $$;
create function pg_temp.person(n integer, progs integer[], gender text default null) returns void language plpgsql as $$
begin
  insert into app.leads (id, tenant_id, enquiry_ref) values (pg_temp.lead(n), pg_temp.uid(900), 'NA-27-ST' || lpad(n::text, 4, '0'));
  insert into app.applications (id, tenant_id, lead_id, intake_id, programme_ids, status)
  values (pg_temp.app(n), pg_temp.uid(900), pg_temp.lead(n), pg_temp.uid(41), array(select pg_temp.prog(x) from unnest(progs) x), 'shortlisted');
  insert into app.applicants (lead_id, tenant_id, gender) values (pg_temp.lead(n), pg_temp.uid(900), gender);
end $$;
-- A published list of programme p (general quota) with the conversions given.
create function pg_temp.published(p integer, conversions jsonb default '[]') returns void language sql as $$
  insert into app.merit_rules (tenant_id, programme_id, intake_id, version, rules)
  values (pg_temp.uid(900), pg_temp.prog(p), pg_temp.uid(41), 1, jsonb_build_object('conversions', conversions));
  insert into app.merit_lists (id, tenant_id, programme_id, intake_id, round, category, published_at)
  select pg_temp.uid(5000 + p * 10 + array_position(array['gen', 'ews', 'obc_ncl', 'sc', 'st'], c)), pg_temp.uid(900), pg_temp.prog(p), pg_temp.uid(41), 1, c, now()
  from unnest(array['gen', 'ews', 'obc_ncl', 'sc', 'st']) c $$;
create function pg_temp.ranked(p integer, n integer, cat text, rank integer, cell integer default null) returns void language sql as $$
  insert into app.merit_list_entries (tenant_id, merit_list_id, application_id, rank_overall, rank_category, score, seat_matrix_id)
  values (pg_temp.uid(900), pg_temp.uid(5000 + p * 10 + array_position(array['gen', 'ews', 'obc_ncl', 'sc', 'st'], cat)), pg_temp.app(n), rank, rank, 100 - rank,
    case when cell is not null then pg_temp.cell(cell) end) $$;
create function pg_temp.waits(p integer, n integer, cat text, pos integer) returns void language sql as $$
  insert into app.waitlist_entries (tenant_id, programme_id, intake_id, round, category, application_id, position)
  values (pg_temp.uid(900), pg_temp.prog(p), pg_temp.uid(41), 1, cat, pg_temp.app(n), pos) $$;

create temp table last_offer (who integer primary key, id uuid);
create function pg_temp.offer(n integer, c integer, days integer default 7) returns text language plpgsql as $f$
declare v jsonb;
begin
  v := app.offer_seat(pg_temp.app(n), pg_temp.cell(c), now() + make_interval(days => days));
  if v ->> 'offer_id' is not null then
    insert into last_offer values (n, (v ->> 'offer_id')::uuid) on conflict (who) do update set id = excluded.id;
  end if;
  return v ->> 'status';
end $f$;
create function pg_temp.offer_id(n integer) returns uuid language sql as $$ select l.id from last_offer l where l.who = $1 $$;
create function pg_temp.accept(n integer) returns text language sql as $$ select app.accept_offer(pg_temp.offer_id(n)) $$;
create function pg_temp.left(c integer) returns integer language sql as $$ select app.seats_left(pg_temp.cell(c)) $$;
-- A captured admission fee for the latest offer of person n (the shape T2 will write).
create function pg_temp.pay(n integer, amount bigint default 100000, p_offer uuid default null) returns uuid language sql as $$
  insert into app.payments (tenant_id, application_id, payer, purpose, status, method, amount_paise, captured_at, offer_id)
  values (pg_temp.uid(900), pg_temp.app(n), 'applicant', 'admission_fee', 'captured', 'upi', amount, now(), coalesce(p_offer, pg_temp.offer_id(n)))
  returning id $$;
create function pg_temp.waiver(n integer, waived bigint) returns uuid language sql as $$
  insert into app.payments (tenant_id, application_id, payer, purpose, channel, status, method, amount_paise, waived_paise, note, received_on, recorded_by, recorded_at, checked_by, checked_at, offer_id)
  values (pg_temp.uid(900), pg_temp.app(n), 'applicant', 'admission_fee', 'office', 'captured', 'waiver', 0, waived, 'waived', (now() at time zone 'Asia/Kolkata')::date,
    pg_temp.uid(1), now(), pg_temp.uid(2), now(), pg_temp.offer_id(n))
  returning id $$;
create function pg_temp.confirm(n integer, p_payment uuid) returns text language sql as $$ select app.confirm_seat(pg_temp.app(n), p_payment) $$;
create function pg_temp.rows(n integer) returns text language sql as $$
  select string_agg(s.status || coalesce(':' || s.released_reason, ''), ',' order by s.status, s.released_reason) from app.seat_allocations s where s.application_id = pg_temp.app(n) $$;
create function pg_temp.status(n integer) returns text language sql as $$ select status from app.offers where id = pg_temp.offer_id(n) $$;
create function pg_temp.expire() returns text language plpgsql as $f$
declare v text;
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  set local role service_role;
  v := api.svc_expire_holds()::text;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return v;
end $f$;
create function pg_temp.lapse(n integer) returns void language sql as $$
  update app.seat_allocations set expires_at = now() - interval '1 second' where application_id = pg_temp.app(n) and status = 'held' $$;

select pg_temp.programme(n) from generate_series(1, 2) n;
select pg_temp.add_cell(1, 1, 'gen', 20);
select pg_temp.add_cell(2, 2, 'gen', 20);
select pg_temp.published(1);
select pg_temp.published(2);
select pg_temp.person(n, '{2,1}') from generate_series(1, 9) n;

-- ---- the rule and its switch -------------------------------------------------------------------------------------------------
select is(pg_temp.offer(1, 1), 'held', 'a first hold');
select is(pg_temp.offer(1, 2), 'already_held', 'a second is refused while the policy is on');
select throws_ok($$insert into app.seat_allocations (tenant_id, seat_matrix_id, application_id, lead_id, intake_id, status)
  values (pg_temp.uid(900), pg_temp.cell(2), pg_temp.app(1), pg_temp.lead(1), pg_temp.uid(41), 'held')$$, '23505', null, 'and the index refuses it too');
update app.settings set one_seat_per_applicant = false;
select is(pg_temp.offer(1, 2), 'held', 'allowed when the policy is off');
select is(pg_temp.offer(1, 2), 'already_held', 'but never twice in one cell');
update app.settings set one_seat_per_applicant = true;

-- ---- an upgrade that runs out keeps the old seat -------------------------------------------------------------------------------
select is(pg_temp.offer(2, 1), 'held', 'person 2 takes programme 1');
select pg_temp.accept(2);
create temp table p2 as select pg_temp.pay(2) as id;
select is(pg_temp.confirm(2, (select id from p2)), 'allocated', 'and pays');
select is(pg_temp.offer(2, 2), 'held', 'an upgrade is held beside it');
select pg_temp.lapse(2);
select pg_temp.expire();
select is(pg_temp.rows(2), 'allocated,released:expired', 'the upgrade ran out: the old seat stays');

-- ---- the upgrade is accepted: the payment is carried over ----------------------------------------------------------------------
select is(pg_temp.offer(3, 1), 'held', 'person 3 takes programme 1');
create temp table o3 as select pg_temp.offer_id(3) as id;
select pg_temp.accept(3);
create temp table p3 as select pg_temp.pay(3) as id;
select pg_temp.confirm(3, (select id from p3));
select is(pg_temp.offer(3, 2), 'held', 'and is offered the higher one');
select is(pg_temp.accept(3), 'allocated', 'the fee is covered: accepting allocates at once, on the payment already made');
select is(pg_temp.rows(3), 'allocated,released:upgraded', 'the old seat is released in the same transaction');
select is((select payment_id from app.seat_allocations where application_id = pg_temp.app(3) and status = 'allocated'), (select id from p3), 'carried over');
select is((select status from app.offers where id = (select id from o3)), 'withdrawn', 'the old offer is closed');
select is(pg_temp.confirm(3, (select id from p3)), 'unchanged', 'a repeat with the same application and payment changes nothing');
select is((select count(*) from app.seat_allocations where application_id = pg_temp.app(3)), 2::bigint, 'no third row');
select is((select count(*) from app.refunds), 0::bigint, 'same fee: nothing goes back');

-- ---- a dearer seat: only after the balance -------------------------------------------------------------------------------------
select pg_temp.offer(4, 1);
select pg_temp.accept(4);
select pg_temp.confirm(4, pg_temp.pay(4));
update app.fee_items set amount_paise = 150000 where id = pg_temp.uid(801);
select is(pg_temp.offer(4, 2), 'held', 'a dearer upgrade');
select is(pg_temp.accept(4), 'accepted', 'not covered: nothing is allocated');
select is(pg_temp.confirm(4, (select payment_id from app.seat_allocations where application_id = pg_temp.app(4) and status = 'allocated')), 'waiting', 'the carried payment waits for the balance');
select is(pg_temp.rows(4), 'allocated,held', 'both stand');
select is(pg_temp.confirm(4, pg_temp.pay(4, 50000)), 'allocated', 'the balance arrives');
select is(pg_temp.rows(4), 'allocated,released:upgraded', 'and the upgrade is done');
select is((select count(*) from app.refunds), 0::bigint, 'nothing goes back');

-- ---- a cheaper seat: the difference goes back ----------------------------------------------------------------------------------
select pg_temp.offer(5, 1);
select pg_temp.accept(5);
create temp table p5 as select pg_temp.pay(5, 150000) as id;
select pg_temp.confirm(5, (select id from p5));
update app.fee_items set amount_paise = 120000 where id = pg_temp.uid(801);
select is(pg_temp.offer(5, 2), 'held', 'a cheaper upgrade');
select is(pg_temp.accept(5), 'allocated', 'confirms on the carried payment');
select is((select concat_ws(' ', reason, amount_paise::text, status, (payment_id = (select id from p5))::text) from app.refunds), 'upgrade_difference 30000 queued true',
  'and one refund of the difference is queued');
select is(app.confirm_seat(pg_temp.app(5), (select id from p5)), 'unchanged', 'a repeat queues no second one');
select is((select count(*) from app.refunds), 1::bigint, 'still one');
update app.fee_items set amount_paise = 100000 where id = pg_temp.uid(801);

-- ---- two applications of one person --------------------------------------------------------------------------------------------
insert into app.applications (id, tenant_id, lead_id, intake_id, programme_ids, status)
values (pg_temp.app(106), pg_temp.uid(900), pg_temp.lead(6), pg_temp.uid(41), array[pg_temp.prog(2)], 'shortlisted');
select pg_temp.offer(6, 1);
select pg_temp.accept(6);
create temp table p6 as select pg_temp.pay(6) as id;
select pg_temp.confirm(6, (select id from p6));
select is(pg_temp.offer(106, 2), 'held', 'the other application is offered another programme');
select is(pg_temp.accept(106), 'allocated', 'the payment of the first covers it');
select is(concat_ws(' ', pg_temp.rows(106), pg_temp.rows(6)), 'allocated released:upgraded', 'one seat for the person');
select is((select payment_id from app.seat_allocations where application_id = pg_temp.app(106)), (select id from p6), 'with the carried payment');

-- ---- a release skips who already holds ----------------------------------------------------------------------------------------------
select pg_temp.add_cell(3, 1, 'ews', 1);
select pg_temp.person(n, '{2,1}') from generate_series(20, 23) n;
select pg_temp.offer(20, 3);
select pg_temp.offer(21, 2);
select pg_temp.waits(1, 21, 'ews', 1);
select pg_temp.waits(1, 22, 'ews', 2);
select lives_ok($$select app.release_seats(pg_temp.app(20), 'withdrawn')$$, 'a withdrawal whose next one holds another offer succeeds');
select is(concat_ws(' ', pg_temp.rows(22), (select (promoted_at is null)::text from app.waitlist_entries where application_id = pg_temp.app(21))), 'held true', 'and promotes the one after, leaving the first waiting');
-- A batch of offers skips in the same way, one offer after another.
select is(string_agg(pg_temp.offer(n, 2), ',' order by n), 'already_held,held', 'a batch never fails on the index') from unnest(array[21, 23]) n;

-- ---- late money, and money that finds no seat ---------------------------------------------------------------------------------------
select pg_temp.add_cell(4, 1, 'st', 1);
select pg_temp.person(n, '{1}') from generate_series(30, 35) n;
select pg_temp.person(36, '{2,1}');
select pg_temp.offer(30, 4);
select pg_temp.lapse(30);
select pg_temp.expire();
select is(pg_temp.confirm(30, pg_temp.pay(30)), 'allocated', 'a capture after the hold ran out takes the seat while it is free');
select is(concat_ws(' ', pg_temp.rows(30), pg_temp.status(30)), 'allocated,released:expired accepted', 'a new row, and the offer is open again');

update app.seat_matrix set sanctioned = 2 where id = pg_temp.cell(4);
select pg_temp.offer(31, 4);
select pg_temp.lapse(31);
select pg_temp.expire();
select pg_temp.offer(32, 4);
create temp table p31 as select pg_temp.pay(31) as id;
select is(pg_temp.confirm(31, (select id from p31)), 'no_seat', 'with the cell full the money goes back');
select is((select status from app.payments where id = (select id from p31)), 'captured_no_seat', 'the payment says so');
select is((select concat_ws(' ', reason, amount_paise::text, status) from app.refunds where payment_id = (select id from p31)), 'captured_no_seat 100000 queued', 'all of it');
select is((select concat_ws(' ', reason, category, position::text) from app.waitlist_entries where application_id = pg_temp.app(31)), 'lost_last_seat st 1', 'and the head of the waitlist');
select is(pg_temp.confirm(31, (select id from p31)), 'unchanged', 'a repeat changes nothing');
select is((select count(*) from app.refunds where payment_id = (select id from p31)), 1::bigint, 'and queues nothing more');
-- Money after the person declined: back in full, and no place.
update app.seat_matrix set sanctioned = 3 where id = pg_temp.cell(4);
select pg_temp.offer(33, 4);
select app.decline_offer(pg_temp.offer_id(33));
select is(pg_temp.confirm(33, pg_temp.pay(33)), 'no_seat', 'after a decline the money goes back');
select is((select count(*) from app.waitlist_entries where application_id = pg_temp.app(33)), 0::bigint, 'and no place is given');
select is(pg_temp.rows(31), 'held,released:expired', 'the seat it freed goes to the one who lost the last seat');
update app.seat_matrix set sanctioned = 8 where id = pg_temp.cell(4);
-- A waiver waits for the person's answer.
select pg_temp.offer(34, 4);
select is(pg_temp.confirm(34, pg_temp.waiver(34, 100000)), 'waiting', 'a waiver does not accept for the person');
select is(pg_temp.accept(34), 'allocated', 'accepting does');
-- Less than the fee.
select pg_temp.offer(35, 4);
select is(pg_temp.confirm(35, pg_temp.pay(35, 90000)), 'no_seat', 'money short of the fee goes back');
select is(pg_temp.rows(35), 'held', 'and the hold stands');
-- A late payment never swaps a newer confirmed seat for an older offer.
select pg_temp.add_cell(5, 2, 'sc', 2);
select pg_temp.offer(36, 4);
create temp table o36 as select pg_temp.offer_id(36) as id;
update app.offers set created_at = now() - interval '1 day' where id = (select id from o36);
select pg_temp.lapse(36);
select pg_temp.expire();
select pg_temp.offer(36, 5);
select pg_temp.accept(36);
select pg_temp.confirm(36, pg_temp.pay(36));
select is(pg_temp.confirm(36, pg_temp.pay(36, 100000, (select id from o36))), 'no_seat', 'the older offer''s late money does not swap the seat');
select is((select concat_ws(' ', pg_temp.rows(36), (seat_matrix_id = pg_temp.cell(5))::text) from app.seat_allocations where application_id = pg_temp.app(36) and status = 'allocated'), 'allocated,released:expired true', 'the newer seat stays');

-- Late money for an older offer, when the person has said yes to a better seat since: the same money goes on to that seat. Left on the
-- old one, nothing would be due on the better seat and it would run out.
select pg_temp.person(37, '{2,1}');
select pg_temp.offer(37, 1);
create temp table o37 as select pg_temp.offer_id(37) as id;
update app.offers set created_at = now() - interval '1 day' where id = (select id from o37);
select pg_temp.lapse(37);
select pg_temp.expire();
select pg_temp.offer(37, 2);
select is(pg_temp.accept(37), 'accepted', 'the first seat ran out, and the higher one is accepted');
create temp table p37 as select pg_temp.pay(37, 100000, (select id from o37)) as id;
select is(pg_temp.confirm(37, (select id from p37)), 'allocated', 'then the money for the first arrives');
select is((select string_agg(r.status || ':' || c.programme_id::text, ',') from app.seat_allocations r join app.seat_matrix c on c.id = r.seat_matrix_id
  where r.application_id = pg_temp.app(37) and r.status in ('held', 'allocated')), 'allocated:' || pg_temp.prog(2), 'and confirms the higher seat, the only one the person has');
select is(pg_temp.confirm(37, (select id from p37)), 'unchanged', 'the same money again moves nothing');
-- The same when the better seat is on the person's other application.
select pg_temp.person(38, '{1}');
insert into app.applications (id, tenant_id, lead_id, intake_id, programme_ids, status)
values (pg_temp.app(138), pg_temp.uid(900), pg_temp.lead(38), pg_temp.uid(41), array[pg_temp.prog(2)], 'shortlisted');
select pg_temp.offer(38, 1);
update app.offers set created_at = now() - interval '1 day' where id = pg_temp.offer_id(38);
select pg_temp.lapse(38);
select pg_temp.expire();
select pg_temp.offer(138, 2);
select pg_temp.accept(138);
select is(pg_temp.confirm(38, pg_temp.pay(38)), 'allocated', 'late money, with the better seat on the other application');
select is(concat_ws(' ', pg_temp.rows(138), pg_temp.rows(38)), 'allocated released:expired,released:upgraded', 'goes on to that one');

-- ---- a seat given while the policy was off is not carried -----------------------------------------------------------------------
select pg_temp.person(40, '{2,1}');
update app.settings set one_seat_per_applicant = false;
select pg_temp.offer(40, 1);
select pg_temp.accept(40);
create temp table p40 as select pg_temp.pay(40) as id;
select pg_temp.confirm(40, (select id from p40));
update app.settings set one_seat_per_applicant = true;
select is(pg_temp.offer(40, 2), 'held', 'another seat is offered once the policy is on again');
select is(pg_temp.accept(40), 'accepted', 'the first payment stays with its own seat');
select is(app.confirm_seat(pg_temp.app(40), (select id from p40)), 'unchanged', 'and cannot be used for a second one');
select is((select count(*) from app.seat_allocations where payment_id = (select id from p40)), 1::bigint, 'one payment, one seat');
-- ---- a cancelled admission ends its money --------------------------------------------------------------------------------------
-- Upgraded, then cancelled, then a new seat and a new payment: the first payment counts for nothing any more.
select pg_temp.add_cell(6, 1, 'obc_ncl', 1);
select pg_temp.add_cell(7, 2, 'obc_ncl', 1);
select pg_temp.person(42, '{2,1}');
select pg_temp.offer(42, 6);
select pg_temp.accept(42);
select pg_temp.confirm(42, pg_temp.pay(42));
select pg_temp.offer(42, 7);
select pg_temp.accept(42);
select app.release_seats(pg_temp.app(42), 'cancelled');
select pg_temp.offer(42, 6);
select pg_temp.accept(42);
select pg_temp.confirm(42, pg_temp.pay(42));
select is(pg_temp.offer(42, 7), 'held', 'after a cancelled admission a new one can be upgraded too');
select is((select covered from app.seat_credit(pg_temp.app(42), pg_temp.offer_id(42))), 100000::bigint, 'and only its own payment counts');
select pg_temp.accept(42);
select is((select count(*) from app.refunds where application_id = pg_temp.app(42)), 0::bigint, 'so the old money is not returned as a difference');
-- An offer with no seat cannot be paid.
select pg_temp.person(41, '{1}');
insert into app.offers (id, tenant_id, application_id, programme_id, fee_due_paise) values (pg_temp.uid(9041), pg_temp.uid(900), pg_temp.app(41), pg_temp.prog(1), 100000);
-- As on a connection that confirms its first payment: a plan kept from the calls above would hide a variable that was never set.
discard plans;
select is(pg_temp.confirm(41, pg_temp.pay(41, 100000, pg_temp.uid(9041))), 'no_seat', 'money for an offer with no seat goes back');

select * from finish();
rollback;
