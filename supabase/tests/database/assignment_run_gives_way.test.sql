-- A scheduled run of assignment and a person (adding an enquiry, assigning by hand, editing a rule) take their locks in different
-- orders, so they can wait on each other. The run must be the one that stops: it gives up after a fifth of a second of waiting for
-- any lock, and the worker keeps each run to a hundred leads, so the run is gone long before PostgreSQL looks for a deadlock and
-- the person's transaction is never the one aborted.
begin;
select plan(2);

select is(
  (select p.proconfig @> array['lock_timeout=200ms'] from pg_proc p where p.oid = 'api.svc_run_assignment(integer, uuid[])'::regprocedure),
  true, 'a run gives up after a fifth of a second of waiting for a lock');
select is(
  (select s.setting::integer >= 1000 from pg_settings s where s.name = 'deadlock_timeout'),
  true, 'and the database looks for a deadlock only after a full second');

select * from finish();
rollback;
