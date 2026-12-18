-- app.is_adult (blueprint 7.0): the age gate every minor-safe feature leans on.
-- Verified date of birth beats declared; with neither it is false; a person is an adult on the day
-- they turn 18, not the day before.
begin;
select plan(18);

-- Neither date known: false, never null and never an error.
select is(app.is_adult(null, null, date '2027-01-01'), false, 'both dates of birth null is false');

-- Declared only.
select is(app.is_adult(date '2000-01-01', null, date '2027-01-01'), true, 'declared adult, nothing verified is true');
select is(app.is_adult(date '2012-01-01', null, date '2027-01-01'), false, 'declared minor, nothing verified is false');

-- Verified beats declared, in both directions.
select is(app.is_adult(date '2000-01-01', date '2012-01-01', date '2027-01-01'), false, 'verified minor beats declared adult');
select is(app.is_adult(date '2012-01-01', date '2000-01-01', date '2027-01-01'), true, 'verified adult beats declared minor');
select is(app.is_adult(null, date '2000-01-01', date '2027-01-01'), true, 'verified alone is used');

-- The 18th birthday: born 15 June 2009.
select is(app.is_adult(date '2009-06-15', null, date '2027-06-14'), false, 'the day before the 18th birthday is a minor');
select is(app.is_adult(date '2009-06-15', null, date '2027-06-15'), true, 'the 18th birthday is an adult');
select is(app.is_adult(date '2009-06-15', null, date '2027-06-16'), true, 'the day after the 18th birthday is an adult');
select is(app.is_adult(date '2009-06-15', null, date '2027-01-01'), false, 'months before the 18th birthday is a minor');

-- Born on 29 February 2008: in a year with no 29 February the 18th birthday is counted from 1 March.
select is(app.is_adult(date '2008-02-29', null, date '2026-02-28'), false, 'leap-day birth is still a minor on 28 February');
select is(app.is_adult(date '2008-02-29', null, date '2026-03-01'), true, 'leap-day birth is an adult on 1 March');

-- The third argument defaults to today.
select is(app.is_adult((current_date - interval '19 years')::date, null), true, 'born 19 years ago is an adult today');
select is(app.is_adult((current_date - interval '17 years')::date, null), false, 'born 17 years ago is a minor today');
select is(app.is_adult((current_date - interval '18 years')::date, null), true, 'turning 18 today counts as an adult today');
select is(app.is_adult((current_date - interval '18 years')::date + 1, null), false, 'turning 18 tomorrow is a minor today');

-- The lead-id overload reads the lead's own dates (verified first) and fails closed for a stranger.
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
insert into app.leads (id, tenant_id, enquiry_ref, dob_declared, dob_verified) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'NA-27-ADULT1', date '2000-01-01', date '2012-01-01'),
  ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000001', 'NA-27-ADULT2', null, null);
select is(app.is_adult('77777777-7777-4777-8777-000000000001'::uuid), false, 'lead overload: verified minor beats declared adult');
select is(app.is_adult('77777777-7777-4777-8777-000000000002'::uuid), false, 'lead overload: no dates of birth is false');

select * from finish();
rollback;
