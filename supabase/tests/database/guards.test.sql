-- Catalog guards (blueprint 1.3). They read the database after every migration has run,
-- so they also catch SQL that the static migration lint cannot see.
begin;
select plan(3);

-- Views run with the caller's privileges, so RLS still applies to them.
select is_empty(
  $$
    select n.nspname || '.' || c.relname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where c.relkind = 'v'
      and n.nspname in ('public', 'api', 'private')
      and not (
        coalesce(c.reloptions, '{}'::text[]) && array['security_invoker=true', 'security_invoker=on']
      )
  $$,
  'every view in public, api and private has security_invoker = true'
);

-- Materialised views have no RLS, so none may sit in a schema PostgREST exposes.
select is_empty(
  $$
    select n.nspname || '.' || c.relname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where c.relkind = 'm'
      and n.nspname in ('public', 'api', 'graphql_public')
  $$,
  'no materialized view in an exposed schema'
);

-- P2 and P3 tables are reached only through api functions: no direct privilege for the client roles.
select is_empty(
  $$
    select n.nspname || '.' || c.relname || ' is open to ' || r.rolname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    cross join (values ('anon'), ('authenticated')) as r(rolname)
    where c.relkind in ('r', 'p', 'v', 'm', 'f')
      and c.relname in (
        'leads', 'lead_contact', 'lead_sensitive', 'applicants', 'applicant_sensitive',
        'guardians', 'academic_records', 'documents', 'interactions', 'payments',
        'applications', 'application_status_history', 'offers', 'refunds', 'merit_list_entries', 'waitlist_entries', 'seat_allocations'
      )
      and has_table_privilege(r.rolname, c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
  $$,
  'anon and authenticated hold no privilege on any P2 or P3 table'
);

select * from finish();
rollback;
