-- R2-M9 acceptance: over-offering is off for the pilot and cannot be switched on (blueprint 7.17a). A later migration has to drop
-- the constraint, which is a change somebody reads.
begin;
select plan(5);
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
select is((select concat_ws(' ', over_offering::text, one_seat_per_applicant::text, offer_days::text) from app.settings), 'false true 7', 'off, one seat each, seven days');
select throws_ok($$update app.settings set over_offering = true$$, '23514', null, 'an update is refused');
select throws_ok($$delete from app.settings; insert into app.settings (singleton, tenant_id, over_offering) values (true, '11111111-1111-4111-8111-000000000001', true)$$, '23514', null, 'and an insert');
set local role app_owner;
do $f$ begin update app.settings set over_offering = true; exception when check_violation then null; end $f$;
reset role;
select is((select over_offering from app.settings), false, 'the setting stays off after the owner tries an update');
set local role app_owner;
do $f$ begin
  insert into app.settings (singleton, tenant_id, over_offering) values (true, '11111111-1111-4111-8111-000000000001', true);
exception when check_violation or insufficient_privilege or unique_violation then null;
end $f$;
reset role;
select is((select count(*) from app.settings where over_offering), 0::bigint, 'no row has it on');
select * from finish();
rollback;
