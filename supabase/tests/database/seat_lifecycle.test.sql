-- R2-M9 acceptance: the life of a seat (blueprint 7.17a). A seat is taken by a Held or an Allocated row and by nothing else, so
-- no application status can free it. Holds end in our database only; what is freed is offered to the next person who waits.
begin;
select plan(62);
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

-- ---- one application from the offer to the ERP ------------------------------------------------------------------------------
select pg_temp.programme(1);
select pg_temp.add_cell(1, 1, 'gen', 3);
select pg_temp.published(1);
select pg_temp.person(1, '{1}');
select is(pg_temp.offer(1, 1), 'held', 'an offer holds a seat');
select is((select concat_ws(' ', status, fee_due_paise::text, category_seat, (seat_allocation_id is not null)::text) from app.offers where id = pg_temp.offer_id(1)), 'issued 100000 gen true', 'and the offer is the fee of the intake, on its seat');
select is(pg_temp.left(1), 2, 'one seat less');
select is(pg_temp.accept(1), 'accepted', 'accepted, and nothing paid yet');
create temp table paid as select pg_temp.pay(1) as id;
select is(pg_temp.confirm(1, (select id from paid)), 'allocated', 'the money allocates the held seat');
select is(pg_temp.rows(1), 'allocated', 'one row, allocated');
select is((select payment_id from app.seat_allocations where application_id = pg_temp.app(1)), (select id from paid), 'and it names the payment');
select is(pg_temp.confirm(1, (select id from paid)), 'unchanged', 'the same news again changes nothing');
create temp table walk (n integer, status text);
insert into walk values (1, 'fee_received'), (2, 'checks_complete'), (3, 'admission_confirmed'), (4, 'erp_handover_acknowledged');
create function pg_temp.walk(s text) returns text language plpgsql as $f$
begin
  update app.applications set status = s where id = pg_temp.app(1);
  return concat_ws(' ', pg_temp.left(1), pg_temp.rows(1));
end $f$;
select is(pg_temp.walk(status), '2 allocated', 'the seat stays taken at ' || status) from walk order by n;
select is((app.seat_matrix_impl(pg_temp.uid(41), '{}', '{}', true, false) -> 'programmes' -> 0 -> 'quotas' -> 0 -> 'cells' -> 0) - 'id',
  '{"category": "gen", "horizontal": "none", "sanctioned": 3, "filled": 1, "held": 0, "confirmed": 1, "remaining": 2}'::jsonb, 'the Seat Matrix counts it, and confirmed');

-- ---- full: the waitlist ------------------------------------------------------------------------------------------------------
select pg_temp.programme(2);
select pg_temp.add_cell(2, 2, 'gen', 1);
select pg_temp.published(2);
select pg_temp.person(2, '{2}');
select pg_temp.person(3, '{2}');
select pg_temp.person(4, '{2}');
select pg_temp.ranked(2, 3, 'gen', 2);
select pg_temp.ranked(2, 4, 'gen', 3);
select is(pg_temp.offer(2, 2), 'held', 'the last seat is held');
select is(pg_temp.offer(3, 2), 'full', 'a second hold is refused: one seat, one hold');
select is(pg_temp.offer(3, 2), 'full', 'and again');
select is((select string_agg(concat_ws(' ', w.category, w.reason, w.round::text), ',') from app.waitlist_entries w where w.application_id = pg_temp.app(3)), 'gen merit 1', 'on the waitlist once, for merit');
select is((select count(*) from app.offers where application_id = pg_temp.app(3)), 0::bigint, 'and no offer');
select is(pg_temp.offer(4, 2), 'full', 'another');

-- ---- a hold past its time -----------------------------------------------------------------------------------------------------
select is(pg_temp.offer(1, 2), 'not_possible', 'an application that did not choose the programme is not offered it');
select is(app.offer_seat(pg_temp.app(2), pg_temp.cell(2), now() - interval '1 second') ->> 'status', 'not_possible', 'nor is a past deadline');
select is(pg_temp.expire()::jsonb, '{"released": 0, "promoted": 0}'::jsonb, 'nothing is over yet');
select pg_temp.lapse(2);
select is(pg_temp.expire()::jsonb, '{"released": 1, "promoted": 1}'::jsonb, 'the hold is over: released, and the next is offered');
select is(concat_ws(' ', pg_temp.rows(2), pg_temp.status(2)), 'released:expired lapsed', 'the old row and offer');
select is(concat_ws(' ', pg_temp.rows(3), (select status from app.offers where application_id = pg_temp.app(3))), 'held issued', 'rank 2 has it');
select is((select round(extract(epoch from o.expires_at - now()) / 86400)::int from app.offers o where o.application_id = pg_temp.app(3)), 7, 'with the days of the setting');
select is((select concat_ws(' ', (promoted_at is not null)::text, (select (passed_on_at is not null)::text from app.seat_allocations where application_id = pg_temp.app(2)))
  from app.waitlist_entries where application_id = pg_temp.app(3)), 'true true', 'the entry is promoted and the freed seat given on');
select is(pg_temp.expire()::jsonb, '{"released": 0, "promoted": 0}'::jsonb, 'the job again does nothing');

-- ---- declined, and withdrawn -------------------------------------------------------------------------------------------------
select is(app.decline_offer((select id from app.offers where application_id = pg_temp.app(3))), 'declined', 'rank 2 declines');
select is(concat_ws(' ', pg_temp.rows(3), (select status from app.offers where application_id = pg_temp.app(3))), 'released:declined declined', 'the row and offer say so');
select is(pg_temp.rows(4), 'held', 'and the next is offered at once');
select is(app.decline_offer((select id from app.offers where application_id = pg_temp.app(3))), 'not_open', 'a second decline does nothing');
update app.waitlist_entries set promoted_at = null where application_id = pg_temp.app(4);
select lives_ok($$select app.release_seats(pg_temp.app(4), 'withdrawn')$$, 'withdrawn before the status is written');
select is(concat_ws(' ', pg_temp.rows(4), (select status from app.offers where application_id = pg_temp.app(4))), 'released:withdrawn withdrawn', 'released, and the withdrawing person is not offered it back');
select is(pg_temp.left(2), 1, 'the seat is free');

-- ---- nobody waiting, then somebody ------------------------------------------------------------------------------------------
select pg_temp.person(5, '{2}');
select pg_temp.waits(2, 5, 'gen', 10);
select is(pg_temp.expire()::jsonb, '{"released": 0, "promoted": 1}'::jsonb, 'the minute job gives the free seat to who now waits');
select is(pg_temp.rows(5), 'held', 'them');

-- ---- a director adds a seat ---------------------------------------------------------------------------------------------------
select pg_temp.person(6, '{2}');
select pg_temp.waits(2, 6, 'gen', 11);
update app.seat_matrix set sanctioned = 2 where id = pg_temp.cell(2);
select is(pg_temp.left(2), 1, 'a seat added by hand is free');
select pg_temp.expire();
select is(pg_temp.rows(6), null::text, 'and not offered by itself');

-- ---- the order of a queue ------------------------------------------------------------------------------------------------------
select pg_temp.programme(3);
select pg_temp.add_cell(3, 3, 'gen', 1);
select pg_temp.published(3);
select pg_temp.person(n, '{3}') from generate_series(10, 14) n;
select pg_temp.ranked(3, 11, 'gen', 2);
select pg_temp.ranked(3, 12, 'gen', 1);
select pg_temp.ranked(3, 13, 'gen', 5);
select pg_temp.waits(3, 11, 'gen', 1);
select pg_temp.waits(3, 12, 'gen', 2);
select pg_temp.waits(3, 13, 'gen', 3);
update app.waitlist_entries set reason = 'lost_last_seat' where application_id = pg_temp.app(13);
select pg_temp.offer(10, 3);
select pg_temp.lapse(10);
select pg_temp.expire();
select is(pg_temp.rows(13), 'held', 'the one who lost the last seat comes first');
select pg_temp.lapse(13);
select pg_temp.expire();
select is(pg_temp.rows(12), 'held', 'then the better rank');
select pg_temp.lapse(12);
select pg_temp.expire();
select is(pg_temp.rows(11), 'held', 'then the next');

-- ---- a seat kept for women ---------------------------------------------------------------------------------------------------
select pg_temp.programme(4);
select pg_temp.add_cell(4, 4, 'gen', 1, 'women');
select pg_temp.published(4, '[]');
select pg_temp.person(20, '{4}');
select pg_temp.person(21, '{4}', 'male');
select pg_temp.waits(4, 21, 'gen', 1);
select pg_temp.offer(20, 4);
select pg_temp.lapse(20);
select pg_temp.expire();
select is(pg_temp.rows(21), null::text, 'no rule: the women seat waits for a woman');
update app.merit_rules set rules = '{"conversions": [{"from": "women", "to": "same"}]}' where programme_id = pg_temp.prog(4);
select pg_temp.person(22, '{4}', 'female');
select pg_temp.waits(4, 22, 'gen', 2);
select pg_temp.expire();
select is(concat_ws(' ', pg_temp.rows(22), pg_temp.rows(21)), 'held', 'a woman who waits comes first, whatever her rank');
select pg_temp.lapse(22);
select pg_temp.expire();
select is(pg_temp.rows(21), 'held', 'no woman waits and the rule says so: to the category');

-- ---- a category that nobody waits for ----------------------------------------------------------------------------------------
select pg_temp.programme(5);
select pg_temp.add_cell(5, 5, 'sc', 1);
select pg_temp.published(5, '[]');
select pg_temp.person(30, '{5}');
select pg_temp.person(31, '{5}');
select pg_temp.waits(5, 31, 'gen', 1);
select pg_temp.offer(30, 5);
select pg_temp.lapse(30);
select pg_temp.expire();
select is(pg_temp.rows(31), null::text, 'no rule: the SC seat waits');
update app.merit_rules set rules = '{"conversions": [{"from": "sc", "to": "gen"}]}' where programme_id = pg_temp.prog(5);
select pg_temp.expire();
select is(pg_temp.rows(31), 'held', 'the rule sends it to the next category');

-- ---- a seat owed to a published winner ---------------------------------------------------------------------------------------
select pg_temp.programme(6);
select pg_temp.add_cell(6, 6, 'gen', 2);
select pg_temp.published(6);
select pg_temp.person(n, '{6}') from generate_series(40, 43) n;
select pg_temp.ranked(6, 40, 'gen', 1, 6);
select pg_temp.waits(6, 42, 'gen', 1);
select pg_temp.waits(6, 43, 'gen', 2);
select pg_temp.offer(41, 6);
select pg_temp.lapse(41);
select pg_temp.expire();
select is(concat_ws(' ', pg_temp.rows(42), pg_temp.rows(43), pg_temp.left(6)), 'held 1', 'the winner''s seat is not given away');
select is(app.seats_owed(pg_temp.cell(6)), 1, 'it is owed');

-- A winner whose profile is restricted or frozen can never be offered it (neither is ever lifted), so it is owed to nobody: the waitlist goes on.
select pg_temp.programme(8);
select pg_temp.add_cell(8, 8, 'gen', 2);
select pg_temp.published(8);
select pg_temp.person(n, '{8}') from generate_series(60, 63) n;
select pg_temp.ranked(8, 60, 'gen', 1, 8);
select pg_temp.ranked(8, 61, 'gen', 2, 8);
select pg_temp.waits(8, 63, 'gen', 1);
select pg_temp.offer(60, 8);
select pg_temp.offer(62, 8);
select pg_temp.lapse(62);
update app.leads set restricted_at = now(), erasure_state = 'restricted' where id = pg_temp.lead(61);
select pg_temp.expire();
select is(pg_temp.rows(63), 'held', 'a winner being erased is owed no seat: the next person is offered it');
update app.leads set restricted_at = null, erasure_state = 'none' where id = pg_temp.lead(61);
select is(app.seats_owed(pg_temp.cell(8)), 1, 'a live winner is owed one');
update app.leads set frozen_at = now(), erasure_state = 'restricted' where id = pg_temp.lead(61);
select is(app.seats_owed(pg_temp.cell(8)), 0, 'a frozen one is not');

-- ---- somebody with a confirmed seat does not wait any more ------------------------------------------------------------------------
-- An SC person without a seat stands on the general and on the SC waitlist. They are given a general seat; the SC queue then holds only them.
select pg_temp.programme(9);
select pg_temp.add_cell(9, 9, 'gen', 1);
select pg_temp.add_cell(10, 9, 'sc', 1);
select pg_temp.published(9, '[{"from": "sc", "to": "gen"}]');
select pg_temp.person(n, '{9}') from generate_series(70, 74) n;
select pg_temp.waits(9, 72, 'gen', 1);
select pg_temp.waits(9, 72, 'sc', 1);
select pg_temp.waits(9, 73, 'gen', 2);
select pg_temp.offer(70, 9);
select pg_temp.offer(71, 10);
select pg_temp.lapse(70);
select pg_temp.expire();
select is(pg_temp.rows(72), 'held', 'the general seat goes to the SC person who is first');
select pg_temp.lapse(71);
select pg_temp.expire();
select is(pg_temp.rows(73), null::text, 'while they only hold it the SC seat waits for them: that hold may still run out');
insert into last_offer select 72, o.id from app.offers o where o.application_id = pg_temp.app(72);
select pg_temp.accept(72);
select is(pg_temp.confirm(72, pg_temp.pay(72)), 'allocated', 'they pay');
select pg_temp.expire();
select is(pg_temp.rows(73), 'held', 'now nobody of the category waits, and the rule sends the SC seat to the next');

-- ---- many seats in one run ------------------------------------------------------------------------------------------------------
-- Three seats run out together, one person waits in the category and three in the next one. The queue is read once, and again only when
-- it has run out: the job holds the audit chain while it reads, and every other audited write waits for it.
select pg_temp.programme(7);
select pg_temp.add_cell(7, 7, 'sc', 3);
select pg_temp.published(7, '[{"from": "sc", "to": "gen"}]');
select pg_temp.person(n, '{7}') from generate_series(50, 56) n;
select pg_temp.offer(n, 7) from generate_series(50, 52) n;
select pg_temp.waits(7, 53, 'sc', 1);
select pg_temp.waits(7, n, 'gen', n - 53) from generate_series(54, 56) n;
select pg_temp.lapse(n) from generate_series(50, 52) n;
create sequence pg_temp.queue_reads;
alter function app.seat_waiting(uuid, uuid, text, integer, text, text) rename to seat_waiting_counted;
do $do$
begin
  execute format($f$
    create function app.seat_waiting(a uuid, b uuid, c text, d integer, e text, f text) returns table (entry_id uuid, application_id uuid)
    language plpgsql security definer set search_path = '' as $b$
    begin
      perform nextval('%s.queue_reads');
      return query select * from app.seat_waiting_counted(a, b, c, d, e, f);
    end $b$ $f$, (select nspname from pg_namespace where oid = pg_my_temp_schema()));
end $do$;
grant execute on function app.seat_waiting(uuid, uuid, text, integer, text, text) to app_owner;
select pg_temp.expire();
select is((select string_agg(n || coalesce(':' || pg_temp.rows(n), ''), ' ' order by n) from generate_series(53, 56) n), '53:held 54:held 55:held 56', 'one in the category, then two of the next');
select is((select last_value from pg_temp.queue_reads), 3::bigint, 'the queue was read once, and again for the next category');

-- ---- no fee, and who may run the job ------------------------------------------------------------------------------------------
update app.fee_items set deleted_at = now() where id = pg_temp.uid(801);
select is(pg_temp.offer(6, 2), 'no_fee', 'with no admission fee set nothing is offered');
select is(has_function_privilege('authenticated', 'api.svc_expire_holds(integer)', 'execute'), false, 'a signed-in person cannot run the job');
select is(has_function_privilege('anon', 'api.svc_expire_holds(integer)', 'execute'), false, 'nor anyone else');
-- The job holds people's rows while it waits for the audit chain lock, and a manager who assigns many leads holds that lock while taking
-- the next row. Whoever waits first is not the one who loses their work: the jobs give up long before the database would choose.
select is((select count(*) from pg_proc p where p.proconfig @> array['lock_timeout=200ms'] and p.oid in ('api.svc_expire_holds(integer)'::regprocedure,
  'api.svc_check_seats()'::regprocedure, 'api.svc_claim_refunds(integer, timestamptz)'::regprocedure)), 3::bigint, 'a job that would wait gives way');

select * from finish();
rollback;
