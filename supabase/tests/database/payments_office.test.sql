-- R2-M6 T2: money taken at the office. One accounts officer records it, a second person checks it, and only then is it taken (the same
-- code as the gateway's news: receipt, GST, effects). Nothing is taken in by one person alone.
--   A. who may record and check, and the reference and date rules
--   B. the check: never by the recorder, refused, already paid, changed
--   C. waiver, admission fee, minor, restricted profile, find_payer
--   D. money waiting for its check is settled whatever happened to the profile, naming nobody
begin;
select plan(113);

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

create function pg_temp.rec(p_staff int, p_app int, p_method text default 'dd', p_ref text default 'DD 123456', p_bank text default 'SBI', p_on date default current_date, p_note text default null,
  p_purpose text default 'application_fee', p_aal text default 'aal2') returns text
language sql as $fn$
  select pg_temp.val(pg_temp.s(p_staff), format($$select api.record_office_payment(pg_temp.a(%s), %L, %L, %L, %L, %L::date, %L) ->> 'status'$$, p_app, p_purpose, p_method, p_ref, p_bank, p_on, p_note), p_aal)
$fn$;
create function pg_temp.chk(p_staff int, p_id uuid, p_ok boolean default true, p_note text default null, p_aal text default 'aal2') returns text
language sql as $fn$ select pg_temp.val(pg_temp.s(p_staff), format($$select api.check_office_payment(%L, %L, %L) ->> 'status'$$, p_id, p_ok, p_note), p_aal) $fn$;
create function pg_temp.pid(p_app int, p_purpose text default 'application_fee') returns uuid language sql stable as $$
  select id from app.payments where application_id = pg_temp.a(p_app) and purpose = p_purpose and channel = 'office' order by (status = 'created') desc, (status = 'captured') desc limit 1 $$;
create function pg_temp.denied(p_kind text, p_code text) returns bigint language sql stable as $$
  select count(*) from app.audit_log where action = 'access_denied' and detail ->> 'kind' = p_kind and detail ->> 'code' = p_code $$;

-- ---- A. recording ------------------------------------------------------------------------------------------------------------
select is(pg_temp.rec(s.n, 1), 'no_access', 'staff ' || s.n || ' may not record') from unnest(array[1, 4, 5, 6, 7, 8, 9, 10, 11]) s(n);
select is(pg_temp.val(pg_temp.h(1), $$select api.record_office_payment(pg_temp.a(1), 'application_fee', 'dd', 'DD 123456', 'SBI', current_date, null) ->> 'status'$$), 'no_access', 'nor the applicant');
select is(pg_temp.val(null, $$select api.record_office_payment(pg_temp.a(1), 'application_fee', 'dd', 'DD 123456', 'SBI', current_date, null)::text$$), 'error:42501', 'nor anybody signed out');
select is(pg_temp.rec(2, 1, p_aal => 'aal1'), 'mfa_required', 'the second factor is needed');
select is(pg_temp.denied('office_payment', 'no_access'), 10::bigint, 'one denied row for each refusal');
select is(pg_temp.rec(2, 99), 'no_access', 'an application that is not there');
select is(pg_temp.rec(2, 1, 'cash'), 'bad_input', 'cash is not a method');
select is(pg_temp.rec(2, 1, p_ref => '12345'), 'bad_input', 'a DD number has at least 6');
select is(pg_temp.rec(2, 1, p_ref => repeat('1', 21)), 'bad_input', 'and at most 20');
select is(pg_temp.rec(2, 1, p_ref => 'DD#123456'), 'bad_input', 'letters, digits, spaces, / and - only');
select is(pg_temp.rec(2, 1, p_bank => null), 'bad_input', 'a DD names its bank');
select is(pg_temp.rec(2, 1, 'bank_transfer', p_ref => '12345'), 'bad_input', 'a transfer reference has at least 6');
select is(pg_temp.rec(2, 1, 'bank_transfer', p_ref => repeat('1', 41)), 'bad_input', 'and at most 40');
select is(pg_temp.rec(2, 1, p_on => (current_date + 2)), 'bad_input', 'not in the future');
select is(pg_temp.rec(2, 1, p_on => (current_date - 370)), 'bad_input', 'not older than a year');
select is(pg_temp.rec(2, 1, p_on => null), 'bad_input', 'and it is given');
select is(pg_temp.rec(2, 1, p_note => repeat('x', 301)), 'bad_input', 'a note up to 300');
select is(pg_temp.rec(2, 1, 'waiver', null, null, current_date, null), 'bad_input', 'a waiver says why');
select is(pg_temp.rec(2, 1, p_note => 'Paid by 2000 0000 0003'), 'aadhaar', 'an Aadhaar number in the note is refused');
select is(pg_temp.rec(2, 1, p_bank => '2000 0000 0003'), 'aadhaar', 'and in the bank');
select is(pg_temp.rec(2, 1, 'bank_transfer', p_ref => '200000000003', p_bank => null), 'recorded', 'a bank reference of 12 digits is a reference');
select is(pg_temp.rec(2, 1), 'already_waiting', 'one waiting for each fee');
select is((select status || ':' || channel || ':' || method || ':' || amount_paise || ':' || reference || ':' || payer || ':' || (recorded_by = pg_temp.s(2))::text || ':' || coalesce(receipt_number, 'none')
  from app.payments where id = pg_temp.pid(1)), 'created:office:bank_transfer:50000:200000000003:applicant:true:none', 'waiting, nothing taken yet');
select is((select status from app.applications where id = pg_temp.a(1)), 'submitted', 'and the application has not moved');
select is(pg_temp.rec(3, 2, p_ref => 'dd 77 7777'), 'recorded', 'a DD, stored without spaces');
select is((select reference || ':' || bank || ':' || payer from app.payments where id = pg_temp.pid(2)), 'DD777777:SBI:guardian', 'in upper case; a child''s payer is the guardian');
select is(pg_temp.rec(2, 6, p_ref => 'DD777777', p_bank => 's b i'), 'reference_used', 'one DD number of one bank pays once');
select is(pg_temp.rec(2, 6, p_ref => 'DD777777', p_bank => 'HDFC'), 'recorded', 'another bank''s is another DD');
select is(pg_temp.rec(2, 3, 'bank_transfer', p_ref => '200000000003', p_bank => null), 'reference_used', 'a transfer reference is used once');

-- ---- B. the check ------------------------------------------------------------------------------------------------------------
select is(pg_temp.chk(s.n, pg_temp.pid(1)), 'no_access', 'staff ' || s.n || ' may not check') from unnest(array[4, 5, 6, 7, 8, 9, 10, 11]) s(n);
select is(pg_temp.chk(1, pg_temp.pid(1), p_aal => 'aal1'), 'mfa_required', 'with the second factor');
select is(pg_temp.chk(2, pg_temp.pid(1)), 'own', 'never the one who recorded it');
update app.memberships set role_id = (select id from app.roles where code = 'DIR') where staff_user_id = pg_temp.s(2);
insert into app.memberships (tenant_id, staff_user_id, role_id) values ('11111111-1111-4111-8111-000000000001', pg_temp.s(2), (select id from app.roles where code = 'ACC'));
select is(pg_temp.chk(2, pg_temp.pid(1)), 'own', 'also when they hold both roles');
select is(pg_temp.denied('office_payment', 'own'), 2::bigint, 'and each refusal is written');
select is(pg_temp.chk(1, pg_temp.pid(1), false), 'bad_input', 'a refusal says why');
select is(pg_temp.chk(1, pg_temp.pid(1), false, 'no'), 'bad_input', 'in at least three letters');
select is(pg_temp.chk(1, pg_temp.pid(1), false, 'No such transfer'), 'refused', 'the director refuses it');
select is((select status || ':' || (checked_by = pg_temp.s(1))::text || ':' || check_note || ':' || coalesce(receipt_number, 'none') from app.payments where id = pg_temp.pid(1)), 'failed:true:No such transfer:none', 'failed, by name, with the note');
select is(pg_temp.chk(3, pg_temp.pid(1)), 'not_waiting', 'it no longer waits');
select is(pg_temp.rec(2, 1, 'bank_transfer', p_ref => '200000000003', p_bank => null), 'recorded', 'a refused reference may be recorded again');
select is(pg_temp.chk(3, pg_temp.pid(1)), 'approved', 'another accounts officer approves');
select is((select status || ':' || (receipt_number ~ '^NA-R[0-9]{2}-[0-9]{6}$')::text || ':' || (checked_by = pg_temp.s(3))::text || ':' || (captured_at is not null)::text from app.payments where id = pg_temp.pid(1)),
  'captured:true:true:true', 'taken, with a receipt');
select is(pg_temp.val(pg_temp.s(1), format($$select (api.payment_receipt(%L) ->> 'method') || ':' || coalesce(api.payment_receipt(%L) ->> 'payer', 'not said')$$, pg_temp.pid(1), pg_temp.pid(1))),
  'bank_transfer:not said', 'the receipt does not guess who came to the office');
select is((select status from app.applications where id = pg_temp.a(1)), 'fee_paid', 'and the application moves');
select is(pg_temp.chk(1, pg_temp.pid(1)), 'not_waiting', 'twice is not_waiting');
select is(pg_temp.rec(2, 1, p_ref => 'DD999999'), 'not_due', 'nothing is recorded for a paid fee');

-- An online capture arrives while an office payment waits.
select is(pg_temp.val(pg_temp.h(2), $$select api.start_payment(pg_temp.a(2), 'application_fee') ->> 'status'$$), 'off', 'payments are off');
update app.settings set payments_ready_ref = 'OWNER-1';
insert into app.payments (tenant_id, application_id, payer, purpose, amount_paise, razorpay_order_id) values ('11111111-1111-4111-8111-000000000001', pg_temp.a(2), 'guardian', 'application_fee', 50000, 'order_2');
select is(pg_temp.svc(format($$select api.svc_apply_payment(%L::jsonb, 'e') ->> 'status'$$, jsonb_build_object('id', 'pay_2', 'order_id', 'order_2', 'amount', 50000, 'currency', 'INR', 'status', 'captured', 'method', 'upi',
  'captured', true, 'amount_refunded', 0, 'created_at', floor(extract(epoch from now()))::bigint))), 'captured', 'an online one is taken');
select is(pg_temp.chk(1, pg_temp.pid(2)), 'already_paid', 'approving now would take the fee twice');
select is((select status from app.payments where id = pg_temp.pid(2)), 'created', 'it stays waiting for a person');
select is(pg_temp.chk(1, pg_temp.pid(2), false, 'Paid online'), 'refused', 'refusing is the way out');

-- The fee changed or is not due any more.
select is(pg_temp.rec(2, 3, p_ref => 'DD333333'), 'recorded', 'another one');
update app.fee_items set amount_paise = 60000;
select is(pg_temp.chk(1, pg_temp.pid(3)), 'changed', 'another amount now');
update app.fee_items set amount_paise = 50000;
update app.applications set status = 'withdrawn' where id = pg_temp.a(3);
select is(pg_temp.chk(1, pg_temp.pid(3)), 'changed', 'not due any more');
select is(pg_temp.chk(1, pg_temp.pid(3), false, 'Withdrawn'), 'refused', 'refused then');
select is(pg_temp.chk(1, gen_random_uuid()), 'no_access', 'a payment that is not there');
select is(pg_temp.chk(1, (select id from app.payments where razorpay_payment_id = 'pay_2')), 'not_waiting', 'an online payment is not for checking');
update app.applications set status = 'submitted' where id = pg_temp.a(3);

-- ---- C. waiver, admission fee, restricted, find_payer ----------------------------------------------------------------------
select is(pg_temp.rec(2, 3, p_purpose => 'admission_fee', p_ref => 'DD444444'), 'recorded', 'an offer that is issued: the admission fee may be recorded');
select is((select amount_paise from app.payments where id = pg_temp.pid(3, 'admission_fee')), 2000000::bigint, 'the amount is the offer''s');
select is(pg_temp.rec(2, 5, p_purpose => 'admission_fee', p_ref => 'DD555555'), 'expired', 'past its date');
select is(pg_temp.rec(2, 4, p_purpose => 'admission_fee', p_ref => 'DD666666'), 'not_due', 'no offer, nothing due');
select is(pg_temp.rec(2, 1, 'waiver', 'DD000000', 'X', current_date, 'Scholarship', 'admission_fee'), 'recorded', 'a waiver of the admission fee');
select is((select method || ':' || amount_paise || ':' || coalesce(reference, 'none') || ':' || coalesce(bank, 'none') from app.payments where id = pg_temp.pid(1, 'admission_fee')), 'waiver:0:none:none', 'is nothing paid, and has no reference');
select is(pg_temp.chk(1, pg_temp.pid(1, 'admission_fee')), 'approved', 'checked like money');
select is((select status || ':' || coalesce(receipt_number, 'none') from app.payments where id = pg_temp.pid(1, 'admission_fee')), 'captured:none', 'with no receipt');
select is(pg_temp.rec(2, 5, 'waiver', null, null, current_date, 'Scholarship'), 'recorded', 'a waiver of the application fee');

update app.leads set erasure_state = 'restricted', restricted_at = now() where id = pg_temp.l(4);
select is(pg_temp.rec(2, 4, p_ref => 'DD666666'), 'no_access', 'a restricted profile takes nothing');
update app.leads set erasure_state = 'restricted', restricted_at = now() where id = pg_temp.l(5);
select is(pg_temp.chk(1, pg_temp.pid(5)), 'no_access', 'nor is a waiting waiver approved: it holds no money and goes with the person');
update app.leads set erasure_state = 'none', restricted_at = null where id in (pg_temp.l(4), pg_temp.l(5));

select is(pg_temp.val(pg_temp.s(2), $$select r ->> 'granted' || ':' || (r ->> 'code') || ':' || (r ->> 'name') || ':' || (r ->> 'application_number') || ':' || (r ->> 'application_id' = pg_temp.a(3)::text)::text
  from (select api.find_payer(' na-a27-000003 ') r) x$$), 'true:ok:Pay3 Er3:NA-A27-000003:true', 'found by its number, any case');
select is(pg_temp.val(pg_temp.s(2), $$select string_agg(d ->> 'purpose' || ':' || (d ->> 'amount_paise') || ':' || (d ->> 'code') || ':' || coalesce(d ->> 'waiting', '-'), ',' order by d ->> 'purpose')
  from jsonb_array_elements(api.find_payer('NA-A27-000003') -> 'due') d$$), 'admission_fee:2000000:answer_first:office,application_fee:50000:due:-', 'with what is due and waiting');
select is(pg_temp.val(pg_temp.s(1), $$select api.find_payer('NA-A27-000003') ->> 'code'$$), 'no_access', 'only for who records');
select is(pg_temp.val(pg_temp.s(2), $$select api.find_payer('NA-A27-000003') ->> 'code'$$, 'aal1'), 'mfa_required', 'with the second factor');
select is(pg_temp.val(pg_temp.s(2), $$select api.find_payer('NA-A27-999999') ->> 'code'$$), 'not_found', 'no such number');
update app.leads set erasure_state = 'restricted', restricted_at = now() where id = pg_temp.l(3);
select is(pg_temp.val(pg_temp.s(2), $$select api.find_payer('NA-A27-000003')::text$$), '{"code": "not_found", "granted": false}', 'a restricted profile answers as no such number');

-- ---- D. money that waits for its second check is settled whatever happened to the profile ----------------------------------
-- The college already holds it. Profile 3 (an admission fee waiting) is restricted; so are 6 (an application fee waiting) and 5 (a waiver).
update app.payments set note = 'Brought in by the uncle of Pay6' where id = pg_temp.pid(6);
update app.leads set erasure_state = 'restricted', restricted_at = now() where id in (pg_temp.l(5), pg_temp.l(6));
create function pg_temp.sum(p_key text) returns text language sql as $$ select pg_temp.val(pg_temp.s(1), format($q$select api.payment_summary(current_date - 30, current_date + 1) ->> %L$q$, p_key)) $$;
create function pg_temp.list(p_staff int, p_filters text default '{}') returns text language sql as $$ select pg_temp.val(pg_temp.s(p_staff), format('select api.list_payments(%L)::text', p_filters)) $$;
create function pg_temp.one(p_staff int, p_id uuid) returns text language sql as $$ select pg_temp.val(pg_temp.s(p_staff), format('select api.get_payment(%L)::text', p_id)) $$;
-- Anything that says whose it is: a name, an application number or id, the office's note.
create function pg_temp.whose(p_answer text) returns boolean language sql as $$
  select p_answer ~* ('(Pay[356]|Er[356]|NA-A27-00000[356]|uncle|' || pg_temp.a(3) || '|' || pg_temp.a(5) || '|' || pg_temp.a(6) || ')') $$;
create temp table closed as select pg_temp.pid(6) as six, pg_temp.pid(3, 'admission_fee') as three, pg_temp.pid(5) as five, pg_temp.sum('collected_paise')::bigint as collected;

select is(pg_temp.rec(2, 6, p_ref => 'DD616161'), 'no_access', 'nothing new is recorded for a closed profile');
select is(pg_temp.sum('to_check'), '2', 'the money waiting is counted, the waiver is not');
select is(pg_temp.val(pg_temp.s(3), 'select api.payment_attention()::text')::bigint, (select count(*) from app.payment_gaps where closed_at is null) + 2, 'and so in the menu number of who checks');
select is((select string_agg(coalesce(x ->> 'application_number', '-') || ':' || (x ->> 'name') || ':' || coalesce(x ->> 'application_id', '-') || ':' || (x ->> 'purpose'), ',' order by x ->> 'purpose')
  from jsonb_array_elements(pg_temp.list(1, '{"state":"to_check"}')::jsonb -> 'rows') x), '-::-:admission_fee,-::-:application_fee', 'who reads every row sees them, naming nobody');
select is(pg_temp.whose(pg_temp.list(1)), false, 'nothing in the list says whose they are');
select is(pg_temp.list(2, '{"state":"to_check","purpose":"admission_fee","channel":"office"}')::jsonb ->> 'total', '1', 'found by state, fee and channel');
select is(pg_temp.list(1, '{"q":"NA-A27-000006"}')::jsonb ->> 'total', '0', 'and never by the number of a closed profile');
select is((select (j ->> 'code') || ':' || (j #>> '{payment,name}') || ':' || coalesce(j #>> '{payment,application_number}', '-') || ':' || coalesce(j #>> '{payment,application_id}', '-')
    || ':' || (j ->> 'others') || ':' || (j ->> 'can_check') || ':' || (j ->> 'can_record') || ':' || (j -> 'office' ? 'reference') || ':' || (j -> 'office' ? 'note')
  from (select pg_temp.one(1, (select six from closed))::jsonb j) x), 'ok::-:-:[]:true:false:true:false', 'its page opens for the check, with no name, no others and no note');
select is(pg_temp.whose(pg_temp.one(1, (select six from closed))) or pg_temp.whose(pg_temp.one(3, (select three from closed))), false, 'and nothing on it says whose it is');
select is(pg_temp.chk(1, (select five from closed)) || ':' || (pg_temp.one(1, (select five from closed))::jsonb ->> 'code'), 'no_access:no_access', 'a waiver of a closed profile is neither decided nor opened');
select is((pg_temp.list(s.n, '{"state":"to_check"}')::jsonb -> 'rows' @> jsonb_build_array(jsonb_build_object('id', (select six from closed))))::text || ':' || (pg_temp.one(s.n, (select six from closed))::jsonb ->> 'code'),
  'false:no_access', 'staff ' || s.n || ' sees nothing of it') from unnest(array[4, 5, 6]) s(n);
select is(pg_temp.chk(1, (select six from closed)), 'approved', 'approved for a restricted profile');
select is((select status || ':' || (receipt_number is not null)::text from app.payments where id = (select six from closed)), 'captured:true', 'captured');
select is(pg_temp.sum('collected_paise')::bigint - (select collected from closed), 50000::bigint, 'and in the collected sum');
select is((pg_temp.one(1, (select six from closed))::jsonb ->> 'code') || ':' || (pg_temp.list(1)::jsonb -> 'rows' @> jsonb_build_array(jsonb_build_object('id', (select six from closed))))::text,
  'no_access:false', 'once settled it neither opens nor is listed');
select is(pg_temp.chk(3, (select six from closed)), 'no_access', 'nor is it decided again');
select is(pg_temp.chk(1, (select three from closed), false, 'Wrong student'), 'refused', 'refused with a note');
select is((select status from app.payments where id = (select three from closed)), 'failed', 'failed');
select is(pg_temp.rec(2, 4, p_ref => 'DD444444'), 'recorded', 'and the same draft is recorded for the right application');

select is((select count(*) from app.audit_log a where a.detail::text || coalesce(a.reason, '') ~* '(Pay[0-9] Er|DD[0-9]{6}|Scholarship)'), 0::bigint, 'no audit row holds a value');

-- Who may be invited: an accounts officer never gets a queue, so a lead stage sent along opens no enquiry to them.
select is(app.staff_queue('ACC', '{}', array['new', 'submitted']), '{}'::text[], 'an accounts officer gets no queue, whatever is sent');
select is(app.staff_queue('TC', '{}', array['new']), array['new'], 'a tele-caller keeps the one sent');

select * from finish();
rollback;
