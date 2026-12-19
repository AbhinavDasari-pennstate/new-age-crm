-- R1-M2: the sub-processor register (blueprint 1.4, 2.3). A college starts with the nine providers of 1.4, each with what it
-- receives, where it processes and whether it is a residency exception.
--   A. seeding: the nine rows, in the order of 1.4, once per college, through the service role only.
--   B. the rows: five exceptions each with a status, four in India, no row without a purpose or data classes.
--   C. the table refuses a repeated vendor, an unknown residency, no data classes and a blank name.
--   D. every write is audited, and the audit row names columns, never a value.
begin;
select plan(26);

-- Call as a role with claims; returns the first column as text or 'error:<sqlstate>'.
create function pg_temp.call(p_role text, p_sub uuid, p_stmt text) returns text language plpgsql as $fn$
declare v text;
begin
  perform set_config('request.jwt.claims', jsonb_build_object('role', p_role, 'sub', p_sub)::text, true);
  begin
    execute format('set local role %I', p_role);
    execute p_stmt into v;
    reset role;
    perform set_config('request.jwt.claims', '', true);
    return v;
  exception when others then
    reset role;
    perform set_config('request.jwt.claims', '', true);
    return 'error:' || sqlstate;
  end;
end $fn$;

insert into app.tenants (id, name) values
  ('11111111-1111-4111-8111-000000000001', 'College One'),
  ('11111111-1111-4111-8111-000000000002', 'College Two');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
insert into auth.users (id, email) values ('44444444-4444-4444-8444-000000000002', 'adm@college.example');
insert into app.staff_users (id, tenant_id, name, work_email) values ('44444444-4444-4444-8444-000000000002', '11111111-1111-4111-8111-000000000001', 'Admin', 'adm@college.example');

-- ---- A. seeding ---------------------------------------------------------------------------------------------------
select is(pg_temp.call('anon', null, $$ select api.svc_seed_sub_processors()::text $$), 'error:42501', 'anon cannot seed the register');
select is(pg_temp.call('authenticated', '44444444-4444-4444-8444-000000000002', $$ select api.svc_seed_sub_processors()::text $$), 'error:42501', 'a signed-in user cannot seed the register');
select is((select count(*) from app.sub_processors), 0::bigint, 'nothing is seeded until the college asks');
select is(pg_temp.call('service_role', null, $$ select api.svc_seed_sub_processors()::text $$), '9', 'the service role seeds the nine providers of blueprint 1.4 for the college of this project');
select is(pg_temp.call('service_role', null, $$ select api.svc_seed_sub_processors()::text $$), '0', 'seeding again adds nothing and changes nothing');
select is((select count(*) from app.sub_processors), 9::bigint, 'nine rows');
select is((select count(*) from app.sub_processors where tenant_id = '11111111-1111-4111-8111-000000000002'), 0::bigint, 'the other college was not seeded');
select is(
  (select string_agg(vendor, ' | ' order by sort_order) from app.sub_processors),
  'WhatsApp Business Platform (Meta) and the chosen BSP | SMS gateway (DLT-registered Indian provider) and telecom operators | Email delivery | Supabase platform logs (Auth, API gateway, Postgres) | Cloudflare Turnstile | Razorpay | DigiLocker | AWS (ECS, S3, key management, SES, CloudWatch, Bedrock India profile) | Supabase (database and auth)',
  'the providers, in the order of blueprint 1.4'
);

-- ---- B. the rows --------------------------------------------------------------------------------------------------
select is(
  (select string_agg(vendor, ' | ' order by sort_order) from app.sub_processors where residency = 'exception'),
  'WhatsApp Business Platform (Meta) and the chosen BSP | SMS gateway (DLT-registered Indian provider) and telecom operators | Email delivery | Supabase platform logs (Auth, API gateway, Postgres) | Cloudflare Turnstile',
  'five providers are residency exceptions: WhatsApp, the SMS gateway, email delivery, Supabase platform logs and Turnstile'
);
select is(
  (select string_agg(vendor, ' | ' order by sort_order) from app.sub_processors where residency = 'india'),
  'Razorpay | DigiLocker | AWS (ECS, S3, key management, SES, CloudWatch, Bedrock India profile) | Supabase (database and auth)',
  'four are in India: Razorpay, DigiLocker, AWS and Supabase'
);
select is_empty($$ select vendor from app.sub_processors where residency = 'exception' and nullif(btrim(status_note), '') is null $$, 'every exception says why it is accepted and what is still open');
select is_empty($$ select vendor from app.sub_processors where nullif(btrim(purpose), '') is null or nullif(btrim(processing_location), '') is null or cardinality(data_classes) = 0 $$, 'every row says what it is for, where it processes and what it receives');
select is(
  (select status_note from app.sub_processors where vendor like 'Supabase platform logs%'),
  'Exception until verified: Supabase has not confirmed where its log store is',
  'the Supabase log store is an exception until its location is verified'
);
select is((select data_classes from app.sub_processors where vendor = 'Cloudflare Turnstile'), array['ip_address', 'browser_signals'], 'Turnstile receives the visitor address and browser signals, and no form contents');
select ok((select data_classes from app.sub_processors where vendor like 'WhatsApp%') @> array['phone_number', 'message_text', 'media'], 'WhatsApp receives phone numbers, message text and media');
select is((select dpa_signed_on from app.sub_processors where vendor = 'Razorpay'), null::date, 'no agreement date is invented: it stays empty until the college records one');
select is((select count(*) from app.sub_processors where created_by is not null), 0::bigint, 'a seeded row names nobody as its author');

-- ---- C. what the table refuses -------------------------------------------------------------------------------------
select throws_ok($$ insert into app.sub_processors (tenant_id, vendor, purpose, data_classes, processing_location, country, residency, sort_order) values ('11111111-1111-4111-8111-000000000001', 'Razorpay', 'Again', array['payer_details'], 'India', 'India', 'india', 99) $$, '23505', null, 'a vendor is listed once per college');
select throws_ok($$ insert into app.sub_processors (tenant_id, vendor, purpose, data_classes, processing_location, country, residency, sort_order) values ('11111111-1111-4111-8111-000000000001', 'Abroad Inc', 'Mail', array['email_address'], 'US', 'US', 'abroad', 99) $$, '23514', null, 'residency is india or exception, nothing else');
select throws_ok($$ insert into app.sub_processors (tenant_id, vendor, purpose, data_classes, processing_location, country, residency, sort_order) values ('11111111-1111-4111-8111-000000000001', 'Nobody Inc', 'Mail', '{}', 'US', 'US', 'exception', 99) $$, '23514', null, 'a provider must name at least one class of data it receives');
select throws_ok($$ insert into app.sub_processors (tenant_id, vendor, purpose, data_classes, processing_location, country, residency, sort_order) values ('11111111-1111-4111-8111-000000000001', '  ', 'Mail', array['email_address'], 'US', 'US', 'exception', 99) $$, '23514', null, 'a vendor needs a name');
select throws_ok($$ insert into app.sub_processors (tenant_id, vendor, purpose, data_classes, processing_location, country, residency, status_note, sort_order) values ('11111111-1111-4111-8111-000000000001', 'Quiet Inc', 'Mail', array['email_address'], 'US', 'US', 'exception', null, 99) $$, '23514', null, 'an exception without a status note is refused');
select is((select count(*) from app.sub_processors), 9::bigint, 'none of the refused rows was stored');

-- ---- D. audit -----------------------------------------------------------------------------------------------------
select is((select count(*) from app.audit_log where table_name = 'sub_processors' and action = 'insert'), 9::bigint, 'each seeded row wrote one audit row');
select is_empty(
  $$ select 1 from app.audit_log where table_name = 'sub_processors' and (detail <> '{}'::jsonb or reason is not null) $$,
  'the audit rows carry no detail and no reason: column names only, never a value'
);
select is(
  (select array_to_string(fields, ',') from app.audit_log where table_name = 'sub_processors' and action = 'insert' order by id limit 1),
  'country,created_at,data_classes,id,processing_location,purpose,residency,sort_order,status_note,tenant_id,updated_at,vendor',
  'an audit row names the columns that held a value, in order, and the empty ones (agreement date, author) are not listed'
);

select * from finish();
rollback;
