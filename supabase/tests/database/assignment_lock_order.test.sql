-- A scheduled assignment run and a new enquiry must take their locks in one order. api.create_lead writes its audited rows first
-- (the audit chain lock) and then assigns (the assignment lock). A run that took the assignment lock first could wait on a new
-- enquiry that waits on it, and PostgreSQL would abort one of the two. This file is its own transaction and writes nothing before
-- the run, so the lock it finds afterwards was taken by the run itself.
begin;
select plan(2);

create function pg_temp.holds(p_key text) returns boolean
language sql as $fn$
  select exists (
    select 1 from pg_locks l
    where l.locktype = 'advisory' and l.pid = pg_backend_pid() and l.objsubid = 1
      and ((l.classid::bigint << 32) | l.objid::bigint) = hashtextextended(p_key, 0)
  )
$fn$;

select is(pg_temp.holds('newage.audit_chain'), false, 'before the run this transaction holds no audit chain lock');
set local role service_role;
do $$ begin perform api.svc_run_assignment(); end $$;
reset role;
select is(pg_temp.holds('newage.audit_chain'), true, 'the run takes the audit chain lock, the one api.create_lead takes first');

select * from finish();
rollback;
