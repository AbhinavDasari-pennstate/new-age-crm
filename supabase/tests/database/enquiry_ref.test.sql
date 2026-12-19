-- R1-M6: every profile gets a unique enquiry_ref on every creation path, and a number is never issued twice.
--   Paths: the adult enquiry (api.svc_adult_enquiry, in adult_enquiry.test.sql), a staff "Add lead" insert as a counsellor,
--   an import that writes its own batch, and any other insert that leaves the column empty.
begin;
select plan(13);

insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
insert into auth.users (id, email) values ('44444444-4444-4444-8444-000000000004', 'cns@college.example');
insert into app.staff_users (id, tenant_id, name, work_email) values ('44444444-4444-4444-8444-000000000004', '11111111-1111-4111-8111-000000000001', 'Counsellor', 'cns@college.example');
insert into app.memberships (tenant_id, staff_user_id, role_id) values ('11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000004', (select id from app.roles where code = 'CNS'));

-- 1. A bare insert (the column left out) is issued a reference in the NA-YY-NNNNNN shape.
insert into app.leads (id, tenant_id) values ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001');
select matches((select enquiry_ref from app.leads where id = '77777777-7777-4777-8777-000000000001'), '^NA-[0-9]{2}-[0-9]{6}$', 'a lead inserted without a reference is issued one');
select is((select substr(enquiry_ref, 4, 2) from app.leads where id = '77777777-7777-4777-8777-000000000001'), to_char(now(), 'YY'), 'the reference carries the year');

-- 2. Empty and null mean "not given".
insert into app.leads (id, tenant_id, enquiry_ref) values ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000001', '');
insert into app.leads (id, tenant_id, enquiry_ref) values ('77777777-7777-4777-8777-000000000003', '11111111-1111-4111-8111-000000000001', null);
insert into app.leads (id, tenant_id, enquiry_ref) values ('77777777-7777-4777-8777-000000000004', '11111111-1111-4111-8111-000000000001', '   ');
select is((select count(distinct enquiry_ref) from app.leads), 4::bigint, 'blank, null, spaces and absent all get a distinct reference');
select is_empty($$ select id from app.leads where enquiry_ref !~ '^NA-[0-9]{2}-[0-9]{6}$' $$, 'every issued reference has the shape');

-- 3. A reference a caller supplies is kept (older fixtures, a migration of data from another system).
insert into app.leads (id, tenant_id, enquiry_ref) values ('77777777-7777-4777-8777-000000000005', '11111111-1111-4111-8111-000000000001', 'NA-27-CUSTOM');
select is((select enquiry_ref from app.leads where id = '77777777-7777-4777-8777-000000000005'), 'NA-27-CUSTOM', 'a supplied reference is kept');
select throws_ok($$ insert into app.leads (tenant_id, enquiry_ref) values ('11111111-1111-4111-8111-000000000001', 'NA-27-CUSTOM') $$, '23505', null, 'a duplicate supplied reference is refused');

-- 4. Never reused after the lead is gone, nor after a rolled-back attempt.
create temp table first_ref as select enquiry_ref r from app.leads where id = '77777777-7777-4777-8777-000000000001';
delete from app.leads where id = '77777777-7777-4777-8777-000000000001';
insert into app.leads (id, tenant_id) values ('77777777-7777-4777-8777-000000000006', '11111111-1111-4111-8111-000000000001');
select isnt((select enquiry_ref from app.leads where id = '77777777-7777-4777-8777-000000000006'), (select r from first_ref), 'a deleted lead''s reference is not issued again');
select ok((select substr(enquiry_ref, 7)::int from app.leads where id = '77777777-7777-4777-8777-000000000006') > (select substr(r, 7)::int from first_ref), 'the number keeps counting up');
do $$ begin
  begin
    insert into app.leads (id, tenant_id) values ('77777777-7777-4777-8777-000000000007', '11111111-1111-4111-8111-000000000001');
    raise exception 'undo';
  exception when others then null;
  end;
end $$;
insert into app.leads (id, tenant_id) values ('77777777-7777-4777-8777-000000000008', '11111111-1111-4111-8111-000000000001');
select ok((select substr(enquiry_ref, 7)::int from app.leads where id = '77777777-7777-4777-8777-000000000008') - (select substr(enquiry_ref, 7)::int from app.leads where id = '77777777-7777-4777-8777-000000000006') >= 2, 'a rolled-back insert burned its number');

-- 5. Staff "Add lead": a counsellor at aal2 inserts through the lead policy and is issued a reference.
create function pg_temp.staff_add() returns text language plpgsql as $fn$
declare v text;
begin
  perform set_config('request.jwt.claims', '{"role":"authenticated","sub":"44444444-4444-4444-8444-000000000004","aal":"aal2"}', true);
  set local role app_owner;
  insert into app.leads (id, tenant_id, owner_id) values ('77777777-7777-4777-8777-000000000009', '11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000004');
  reset role;
  perform set_config('request.jwt.claims', '', true);
  select enquiry_ref into v from app.leads where id = '77777777-7777-4777-8777-000000000009';
  return v;
exception when others then
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return 'error:' || sqlstate || ':' || sqlerrm;
end $fn$;
select matches(pg_temp.staff_add(), '^NA-[0-9]{2}-[0-9]{6}$', 'staff Add lead: a counsellor''s insert is issued a reference');

-- 6. Import: a bulk insert of many rows with no reference gets one each, all distinct.
insert into app.leads (tenant_id, first_name) select '11111111-1111-4111-8111-000000000001', 'Imported' || g from generate_series(1, 50) g;
select is((select count(distinct enquiry_ref) from app.leads where first_name like 'Imported%'), 50::bigint, 'an import of 50 rows is issued 50 distinct references');

-- 7. The reference is not writable to something else afterwards by a trigger side effect: the trigger only fills on insert.
select is((select count(*) from pg_trigger where tgrelid = 'app.leads'::regclass and tgname = 'leads_enquiry_ref' and tgtype & 4 = 4 and tgtype & 16 = 0), 1::bigint, 'the issuing trigger is an insert trigger only');
select is((select attnotnull from pg_attribute where attrelid = 'app.leads'::regclass and attname = 'enquiry_ref'), true, 'enquiry_ref stays not null');

select * from finish();
rollback;
