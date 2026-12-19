-- R1-M8 the Leads list sorts the way its Sort box says: newest first, oldest first, quietest first, by name. Oldest first was
-- sorting newest first (review of fb42f18). An unknown sort falls back to newest first.
begin;
select plan(6);

create function pg_temp.val(p_sub uuid, p_aal text, p_stmt text) returns text
language plpgsql as $fn$
declare v text; v_state text;
begin
  perform set_config('request.jwt.claims', jsonb_strip_nulls(jsonb_build_object('role', 'authenticated', 'sub', p_sub, 'aal', p_aal))::text, true);
  begin
    execute 'set local role authenticated';
    execute p_stmt into v;
    reset role;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate;
    perform set_config('request.jwt.claims', '', true);
    return 'error:' || v_state;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v;
end
$fn$;

-- The refs of the director's list in the order it comes back.
create function pg_temp.sorted(p_sort text) returns text
language sql as $fn$
  select pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', format($$select string_agg(right(enquiry_ref, 1), ',') from api.search_leads('{}'::jsonb, 50, 0, %L)$$, p_sort))
$fn$;

insert into auth.users (id, email) values ('44444444-4444-4444-8444-000000000001', 'dir@sort.invalid');
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
insert into app.staff_users (id, tenant_id, name) values ('44444444-4444-4444-8444-000000000001', '11111111-1111-4111-8111-000000000001', 'Dir');
insert into app.memberships (tenant_id, staff_user_id, role_id) values
  ('11111111-1111-4111-8111-000000000001', '44444444-4444-4444-8444-000000000001', (select id from app.roles where code = 'DIR'));

-- 1 Charu: made three days ago, last touched one day ago. 2 Anil: made two days ago, never touched. 3 Bala: made yesterday, touched an hour ago.
insert into app.leads (id, tenant_id, enquiry_ref, first_name, phone_masked, stage, dob_declared, created_at, last_activity_at) values
  ('77777777-7777-4777-8777-000000000001', '11111111-1111-4111-8111-000000000001', 'NA-27-SO0001', 'Charu', '98xxxxxx01', 'new', '2001-01-01', now() - interval '3 days', now() - interval '1 day'),
  ('77777777-7777-4777-8777-000000000002', '11111111-1111-4111-8111-000000000001', 'NA-27-SO0002', 'Anil', '98xxxxxx02', 'new', '2001-01-01', now() - interval '2 days', null),
  ('77777777-7777-4777-8777-000000000003', '11111111-1111-4111-8111-000000000001', 'NA-27-SO0003', 'Bala', '98xxxxxx03', 'new', '2001-01-01', now() - interval '1 day', now() - interval '1 hour');

select is(pg_temp.sorted('recent'), '3,2,1', 'newest first');
select is(pg_temp.sorted('oldest'), '1,2,3', 'oldest first');
select is(pg_temp.sorted('quiet'), '2,1,3', 'quietest first: the lead nobody touched counts from the day it was made');
select is(pg_temp.sorted('name'), '2,3,1', 'by name');
select is(pg_temp.sorted('whatever'), '3,2,1', 'an unknown sort is newest first');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select count(*) from api.search_leads('{}'::jsonb, 50, 0, 'oldest', false)$$), '3', 'a page that skips the total still has every row');

select * from finish();
rollback;
