-- A scheduled run of assignment and a person (adding an enquiry, or assigning by hand) take their locks in different orders, so
-- they can wait on each other. The run must be the one that stops: it gives up after half a second of waiting for any lock,
-- which is sooner than PostgreSQL looks for a deadlock, so the person's transaction is never the one aborted.
begin;
select plan(2);

select is(
  (select p.proconfig @> array['lock_timeout=500ms'] from pg_proc p where p.oid = 'api.svc_run_assignment(integer, uuid[])'::regprocedure),
  true, 'a run gives up after half a second of waiting for a lock');
select is(
  (select s.setting::integer > 500 from pg_settings s where s.name = 'deadlock_timeout'),
  true, 'which is sooner than the database looks for a deadlock');

select * from finish();
rollback;
