-- R2-M9 acceptance (roadmap): held plus allocated never exceeds sanctioned; every Allocated row maps to a captured admission fee
-- payment (gateway, offline, waiver or carried over); a fully waived applicant reaches Allocated on acceptance through a second-checked
-- waiver payment, with no row inserted by hand. And the nightly checks: each kind of disagreement opens one gap and one alert, and
-- closes by itself when it is put right.
begin;
select plan(30);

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
create function pg_temp.acc(n integer) returns uuid language sql immutable as $$ select pg_temp.uid(6000 + n) $$;

insert into app.tenants (id, name) values (pg_temp.uid(900), 'College One');
insert into app.settings (singleton, tenant_id) values (true, pg_temp.uid(900));
insert into app.fee_schedules (id, tenant_id, name) values (pg_temp.uid(800), pg_temp.uid(900), 'Fees');
insert into app.fee_items (id, tenant_id, fee_schedule_id, kind, amount_paise) values (pg_temp.uid(801), pg_temp.uid(900), pg_temp.uid(800), 'admission_fee', 100000);
insert into app.intakes (id, tenant_id, academic_year, opens_on, fee_schedule_id)
values (pg_temp.uid(41), pg_temp.uid(900), '2027-28', (now() at time zone 'Asia/Kolkata')::date - 5, pg_temp.uid(800));
insert into auth.users (id, email) select pg_temp.acc(n), 'acc' || n || '@si.invalid' from generate_series(1, 2) n;
insert into app.staff_users (id, tenant_id, name) select pg_temp.acc(n), pg_temp.uid(900), 'Accounts ' || n from generate_series(1, 2) n;
insert into app.memberships (tenant_id, staff_user_id, role_id, programme_ids, queue_stages)
select pg_temp.uid(900), pg_temp.acc(n), (select id from app.roles where code = 'ACC'), '{}', '{}' from generate_series(1, 2) n;

create function pg_temp.programme(n integer, seats integer) returns void language sql as $$
  insert into app.programmes (id, tenant_id, name, level) values (pg_temp.prog(n), pg_temp.uid(900), 'BSc ' || n, 'UG');
  insert into app.seat_matrix (id, tenant_id, programme_id, intake_id, category, horizontal, quota, sanctioned)
  values (pg_temp.cell(n), pg_temp.uid(900), pg_temp.prog(n), pg_temp.uid(41), 'obc_ncl', 'none', 'general', seats) $$;
create function pg_temp.person(n integer, progs integer[]) returns void language plpgsql as $$
begin
  insert into app.leads (id, tenant_id, enquiry_ref, dob_declared) values (pg_temp.lead(n), pg_temp.uid(900), 'NA-27-SI' || lpad(n::text, 4, '0'), date '2000-01-01');
  insert into app.applications (id, tenant_id, lead_id, intake_id, programme_ids, status, application_number, submitted_at)
  values (pg_temp.app(n), pg_temp.uid(900), pg_temp.lead(n), pg_temp.uid(41), array(select pg_temp.prog(x) from unnest(progs) x), 'shortlisted',
    'NA-A27-' || lpad(n::text, 6, '0'), now());
end $$;
create temp table last_offer (who integer primary key, id uuid);
create function pg_temp.offer(n integer, c integer) returns text language plpgsql as $f$
declare v jsonb;
begin
  update app.offers set created_at = created_at - interval '1 hour' where application_id = pg_temp.app(n);
  v := app.offer_seat(pg_temp.app(n), pg_temp.cell(c), now() + interval '7 days');
  if v ->> 'offer_id' is not null then
    insert into last_offer values (n, (v ->> 'offer_id')::uuid) on conflict (who) do update set id = excluded.id;
  end if;
  return v ->> 'status';
end $f$;
create function pg_temp.accept(n integer) returns text language sql as $$ select app.accept_offer((select l.id from last_offer l where l.who = n)) $$;
create function pg_temp.rec(n integer, p_method text, p_ref text default null) returns text language sql as $$
  select pg_temp.val(pg_temp.acc(1), format($q$select api.record_office_payment(%L, 'admission_fee', %L, %L, %L, %L::date, %L) ->> 'status'$q$,
    pg_temp.app(n), p_method, p_ref, case when p_method = 'dd' then 'SBI' end, (now() at time zone 'Asia/Kolkata')::date, case when p_method = 'waiver' then 'Scholarship' end)) $$;
create function pg_temp.chk(n integer) returns text language sql as $$
  select pg_temp.val(pg_temp.acc(2), format($q$select api.check_office_payment(%L, true) ->> 'status'$q$,
    (select id from app.payments where application_id = pg_temp.app(n) and channel = 'office' and status = 'created'))) $$;
-- The gateway's news for the open offer, through the real functions (the row the checkout writes, then the capture).
create function pg_temp.online(n integer) returns text language plpgsql as $f$
begin
  insert into app.payments (tenant_id, application_id, payer, purpose, amount_paise, razorpay_order_id, offer_id)
  values (pg_temp.uid(900), pg_temp.app(n), 'applicant', 'admission_fee', 100000, 'order_si' || n, (select l.id from last_offer l where l.who = n));
  return pg_temp.svc(format($q$select api.svc_apply_payment(%L::jsonb) ->> 'status'$q$,
    jsonb_build_object('id', 'pay_si' || n, 'order_id', 'order_si' || n, 'amount', 100000, 'currency', 'INR', 'status', 'captured', 'method', 'upi',
      'captured', true, 'amount_refunded', 0, 'created_at', floor(extract(epoch from now() - interval '1 minute'))::bigint)));
end $f$;
create function pg_temp.rows(n integer) returns text language sql stable as $$
  select string_agg(s.status || coalesce(':' || s.released_reason, ''), ',' order by s.status, s.released_reason) from app.seat_allocations s where s.application_id = pg_temp.app(n) $$;
create function pg_temp.over() returns bigint language sql stable as $$
  select count(*) from app.seat_matrix s where (select count(*) from app.seat_allocations r where r.seat_matrix_id = s.id and r.status in ('held', 'allocated')) > s.sanctioned $$;
create function pg_temp.unpaid() returns bigint language sql stable as $$
  select count(*) from app.seat_allocations r where r.status = 'allocated' and not exists (
    select 1 from app.payments m join app.applications a on a.id = m.application_id
    where m.id = r.payment_id and m.purpose = 'admission_fee' and m.status = 'captured' and a.lead_id = r.lead_id and a.intake_id = r.intake_id) $$;
create function pg_temp.check_seats() returns text language sql as $$ select pg_temp.svc('select api.svc_check_seats()::text') $$;
create function pg_temp.open_gaps(p_kind text) returns text language sql stable as $$
  select count(*) filter (where g.closed_at is null) || ':' || (select count(*) from app.audit_log l where l.action = 'alert' and l.detail ->> 'gap' = p_kind)
  from app.payment_gaps g where g.kind = p_kind $$;
create function pg_temp.closed_how(p_kind text) returns text language sql stable as $$
  select string_agg(coalesce(g.closed_how, 'open'), ',') from app.payment_gaps g where g.kind = p_kind $$;

-- ---- every way a seat is paid for ---------------------------------------------------------------------------------------------------
select pg_temp.programme(1, 4);
select pg_temp.programme(2, 2);
select pg_temp.person(n, '{2,1}') from generate_series(1, 5) n;
select pg_temp.offer(1, 1);
select pg_temp.accept(1);
select is(pg_temp.online(1), 'captured', 'paid through the gateway');
select pg_temp.offer(2, 1);
select is(pg_temp.rec(2, 'dd', 'DD 100002'), 'recorded', 'paid at the office');
select is(pg_temp.chk(2), 'approved', 'and checked by a second person');
select pg_temp.offer(3, 1);
select is(pg_temp.rec(3, 'waiver'), 'recorded', 'a full waiver is recorded');
select is(pg_temp.chk(3), 'approved', 'and checked');
select is(pg_temp.rows(3), 'held', 'the applicant has not accepted yet');
select is(pg_temp.accept(3), 'allocated', 'on acceptance the waived applicant reaches Allocated');
select is((select m.method || ':' || m.waived_paise || ':' || m.amount_paise from app.seat_allocations r join app.payments m on m.id = r.payment_id where r.application_id = pg_temp.app(3)),
  'waiver:100000:0', 'through the waiver, with nothing paid');
select pg_temp.offer(4, 1);
select pg_temp.accept(4);
select pg_temp.online(4);
select pg_temp.offer(4, 2);
select is(pg_temp.accept(4), 'allocated', 'an upgrade is paid by the money carried over');
select is(pg_temp.over(), 0::bigint, 'no cell holds more than it sanctioned');
select is(pg_temp.unpaid(), 0::bigint, 'every Allocated row maps to a captured admission fee');
select is((select count(*) from app.seat_allocations where status = 'allocated'), 4::bigint, 'four seats, four ways');
select is(pg_temp.check_seats(), '0', 'the nightly check finds nothing');
select is(pg_temp.val(pg_temp.acc(1), 'select api.svc_check_seats()::text'), 'error:42501', 'and only the worker may run it');

-- ---- each break: one gap, one alert, once, closed when put right -------------------------------------------------------------------
update app.seat_matrix set sanctioned = 0 where id = pg_temp.cell(1);
select is(pg_temp.check_seats(), '1', 'more seats taken than there are');
select is(pg_temp.open_gaps('seat_over'), '1:1', 'one gap, one alert');
select pg_temp.check_seats();
select is(pg_temp.open_gaps('seat_over'), '1:1', 'once');
select is((select (c ->> 'granted') || ':' || (select string_agg(k, ',' order by k) from jsonb_object_keys(g) k) || ':' || (g -> 'programme' ->> 'en') || ':' || (g ->> 'academic_year')
    from (select pg_temp.val(pg_temp.acc(1), 'select api.payment_checks()::text')::jsonb c) x, jsonb_array_elements(c -> 'open') g),
  'true:academic_year,application_number,found_at,gateway_paise,gateway_payment_id,id,kind,our_paise,payment_id,programme:BSc 1:2027-28',
  'accounts reads the programme and year, and nothing of the category, the quota or the counts');
update app.seat_matrix set sanctioned = 4 where id = pg_temp.cell(1);
select is(pg_temp.check_seats(), '0', 'put right');
select is(pg_temp.closed_how('seat_over'), 'matched', 'and closed by itself');

create temp table saved as select payment_id from app.seat_allocations where application_id = pg_temp.app(1);
update app.seat_allocations set payment_id = null where application_id = pg_temp.app(1);
select pg_temp.check_seats();
select pg_temp.check_seats();
select is(pg_temp.open_gaps('seat_no_payment'), '1:1', 'an Allocated row with no payment: one gap, one alert');
update app.seat_allocations set payment_id = (select payment_id from saved) where application_id = pg_temp.app(1);
select pg_temp.check_seats();
select is(pg_temp.closed_how('seat_no_payment'), 'matched', 'closed when put right');

insert into app.payments (id, tenant_id, application_id, payer, purpose, status, method, amount_paise, captured_at)
values (pg_temp.uid(9001), pg_temp.uid(900), pg_temp.app(5), 'applicant', 'admission_fee', 'captured', 'upi', 100000, now());
select pg_temp.check_seats();
select is(pg_temp.open_gaps('payment_no_seat'), '0:0', 'money captured a moment ago is given ten minutes');
update app.payments set updated_at = now() - interval '11 minutes' where id = pg_temp.uid(9001);
select pg_temp.check_seats();
select pg_temp.check_seats();
select is(pg_temp.open_gaps('payment_no_seat'), '1:1', 'money with no seat: one gap, one alert');
update app.payments set status = 'captured_no_seat', updated_at = now() - interval '11 minutes' where id = pg_temp.uid(9001);
select pg_temp.check_seats();
select is(pg_temp.open_gaps('payment_no_seat'), '1:1', 'still: no seat and nothing returning');
insert into app.refunds (tenant_id, application_id, payment_id, reason, amount_paise, status)
values (pg_temp.uid(900), pg_temp.app(5), pg_temp.uid(9001), 'captured_no_seat', 100000, 'queued');
select pg_temp.check_seats();
select is(pg_temp.closed_how('payment_no_seat'), 'matched', 'closed once the money is on its way back');
update app.payments set status = 'duplicate', updated_at = now() - interval '11 minutes' where id = pg_temp.uid(9001);
select is(pg_temp.check_seats(), '0', 'a duplicate with its refund is fine');

-- Two Allocated rows of one person while the rule is one: the index holds two rows made under it, so one is made as if the rule had
-- been off when it was given.
update app.settings set one_seat_per_applicant = false;
insert into app.payments (tenant_id, application_id, payer, purpose, status, method, amount_paise, captured_at, offer_id)
values (pg_temp.uid(900), pg_temp.app(1), 'applicant', 'admission_fee', 'captured', 'upi', 100000, now(), null);
insert into app.seat_allocations (tenant_id, seat_matrix_id, application_id, lead_id, intake_id, status, allocated_at, payment_id)
select pg_temp.uid(900), pg_temp.cell(2), pg_temp.app(1), pg_temp.lead(1), pg_temp.uid(41), 'allocated', now(), id
from app.payments where application_id = pg_temp.app(1) and offer_id is null;
update app.settings set one_seat_per_applicant = true;
select pg_temp.check_seats();
select pg_temp.check_seats();
select is(pg_temp.open_gaps('seat_twice'), '1:1', 'two seats for one person: one gap, one alert');
delete from app.seat_allocations where application_id = pg_temp.app(1) and seat_matrix_id = pg_temp.cell(2);
delete from app.payments where application_id = pg_temp.app(1) and offer_id is null;
select pg_temp.check_seats();
select is(pg_temp.closed_how('seat_twice'), 'matched', 'closed when put right');
select is((select count(*) from app.payment_gaps where closed_at is null), 0::bigint, 'nothing is left open');

select * from finish();
rollback;
