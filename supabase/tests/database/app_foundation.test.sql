-- The shape that keeps the R1 tables safe (blueprint 4.5 items 1, 2 and 8). Every table sits in schema
-- app with forced RLS under a role that cannot bypass it; no client role can touch app directly; the
-- only exposed schema, api, holds functions and nothing else.
begin;
select plan(17);

select is((select rolcanlogin or rolsuper or rolbypassrls from pg_roles where rolname = 'app_owner'), false, 'app_owner cannot log in, is no superuser and cannot bypass RLS');

select is_empty(
  $$ select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'app' and c.relkind in ('r', 'p') and pg_get_userbyid(c.relowner) <> 'app_owner' $$,
  'every table in schema app is owned by app_owner'
);
select is_empty(
  $$ select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'app' and c.relkind in ('r', 'p') and not c.relrowsecurity $$,
  'every table in schema app has RLS enabled'
);
select is_empty(
  $$ select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'app' and c.relkind in ('r', 'p') and not c.relforcerowsecurity $$,
  'every table in schema app has RLS forced'
);
select is_empty(
  $$ select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'app' and c.relkind = 'r' and c.relname <> 'settings'
       and not exists (select 1 from pg_policy p where p.polrelid = c.oid) $$,
  'every table in schema app has a policy (settings has none on purpose: only the tenant_id helper reads it)'
);

-- No client role holds any privilege on app.
select is_empty(
  $$ select r.role || ' on ' || c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
     cross join (values ('anon'), ('authenticated'), ('service_role')) r(role)
     where n.nspname = 'app' and c.relkind in ('r', 'p', 'v', 'm', 'S')
       and has_table_privilege(r.role, c.oid, 'select, insert, update, delete, truncate, references, trigger') $$,
  'anon, authenticated and service_role hold no privilege on any relation in schema app'
);
select is_empty(
  $$ select r.role from (values ('anon'), ('authenticated'), ('service_role')) r(role) where has_schema_privilege(r.role, 'app', 'usage') $$,
  'no client role can use schema app'
);
select is_empty(
  $$ select r.role || ' runs ' || p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     cross join (values ('anon'), ('authenticated'), ('service_role')) r(role)
     where n.nspname = 'app' and has_function_privilege(r.role, p.oid, 'execute') $$,
  'no client role can execute a function in schema app'
);
select is_empty(
  $$ select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'app' and p.prosecdef
       and not exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%') $$,
  'every security definer function in schema app pins its search_path'
);

-- The exposed schema: functions only, each owned by app_owner, security definer, search_path pinned.
select is_empty(
  $$ select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'api' and c.relkind in ('r', 'p', 'v', 'm', 'f', 'S') $$,
  'schema api holds no table, view, materialized view or sequence'
);
select is_empty(
  $$ select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'api'
       and not (p.prosecdef and pg_get_userbyid(p.proowner) = 'app_owner'
                and exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%')) $$,
  'every api function is security definer, owned by app_owner, with a pinned search_path'
);
select is_empty(
  $$ select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'api' and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('public', p.oid, 'execute'))
       and p.proname not in ('log_access_denied', 'public_programmes', 'public_intakes', 'public_notice', 'public_parent_notice', 'parent_path_status') $$,
  'anon cannot execute any api function but log_access_denied (a 401 has no session to report from) and the public reads: the catalogue (R1-M6), the parent notice and whether the parent path is open (R1-M7)'
);
select is_empty(
  $$ select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'api' and p.proname not like 'svc\_%' and not has_function_privilege('authenticated', p.oid, 'execute')
       and p.proname not in ('record_privileged_read', 'audit_ship_batch', 'audit_ship_commit') $$,
  'authenticated can execute every api function except the svc_ ones and the three audit functions that need the service key'
);
-- The svc_ functions (OTP limits, R1-M5) are for the web server and the Send SMS hook, which hold the service
-- key. No browser token reaches them.
select is_empty(
  $$ select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'api' and p.proname like 'svc\_%'
       and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute')) $$,
  'no browser role can execute an svc_ function'
);
select is_empty(
  $$ select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'api' and p.proname like 'svc\_%' and not has_function_privilege('service_role', p.oid, 'execute') $$,
  'service_role can execute every svc_ function'
);
select ok((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'api') >= 2, 'schema api has its functions');

-- The migration role (postgres) is what the SECURITY DEFINER helpers run as; they read policy tables
-- from inside policies, so it must bypass RLS or every policy would recurse.
select is((select rolbypassrls from pg_roles where rolname = 'postgres'), true, 'the migration role bypasses RLS');

select * from finish();
rollback;
