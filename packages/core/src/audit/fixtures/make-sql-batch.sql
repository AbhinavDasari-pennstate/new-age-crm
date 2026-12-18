-- Makes sql-batch.json: a real api.audit_ship_batch() answer from the database, so hash.test.ts can check that the hash the
-- database computes is the hash TypeScript computes, over rows with non-ASCII text, nulls, arrays and a jsonb detail.
-- Regenerate on a scratch database with the migrations applied:
--   PGCLIENTENCODING=UTF8 psql -X -q -A -t -d <scratch> -f make-sql-batch.sql   (run in this folder)
begin;
insert into app.tenants (id, name) values ('11111111-1111-4111-8111-000000000001', 'College One');
insert into app.settings (singleton, tenant_id) values (true, '11111111-1111-4111-8111-000000000001');
insert into app.campuses (id, tenant_id, name) values ('cccccccc-cccc-4ccc-8ccc-000000000001', '11111111-1111-4111-8111-000000000001', 'Main');
update app.campuses set name = 'Main campus' where id = 'cccccccc-cccc-4ccc-8ccc-000000000001';
select set_config('request.headers', '{"x-forwarded-for": "203.0.113.9, 10.0.0.1", "user-agent": "Mozilla/5.0 \u00e9\u0930", "x-request-id": "req-\u00fc-1"}', true);
select set_config('request.jwt.claims', '{"role": "authenticated", "sub": "44444444-4444-4444-8444-000000000001"}', true);
select app.audit_event('reveal', 'lead_contact', '77777777-7777-4777-8777-000000000001', array['phone_enc'], U&'parent called back, caf\00e9 confirmed', '{"field": "phone", "note": "caf\u00e9 \u0930\u093e\u0939\u0941\u0932"}');
select set_config('request.jwt.claims', '{"role": "anon"}', true);
select app.audit_denied('reveal', 'not_permitted');
select set_config('request.jwt.claims', '{"role": "service_role"}', true);
select app.audit_event('privileged_read', 'leads', null, '{}', null, '{"kind": "export", "rows": 3}');
delete from app.campuses where id = 'cccccccc-cccc-4ccc-8ccc-000000000001';
\o sql-batch.json
select app.audit_ship_batch()::text;
\o
-- The same log with row 4 edited after the fact: the answer a tampered chain gets.
alter table app.audit_log disable trigger audit_log_no_change;
update app.audit_log set reason = 'edited after the fact' where id = 4;
alter table app.audit_log enable trigger audit_log_no_change;
\o sql-batch-broken.json
select app.audit_ship_batch()::text;
\o
rollback;
