-- R1-M15 acceptance: a materialised view has no row security, so none may sit where a client can reach it. The Overview's snapshot is one, and
-- it is private: in schema app (never an exposed schema), owned by app_owner, closed to every client role, and it holds no name, number or address.
-- Clients reach the figures only through the scoped api functions (kpi_scope.test.sql).
--   A. no materialised view outside the private schema, and the check catches one (it is not an always-green query)
--   B. the Overview's views: where they are, who owns them, who can read them
--   C. what they hold
begin;
select plan(13);

create function pg_temp.val(p_sub uuid, p_aal text, p_stmt text) returns text
language plpgsql as $fn$
declare v text; v_state text; v_role text := case when p_sub is null then 'anon' else 'authenticated' end;
begin
  perform set_config('request.jwt.claims', jsonb_strip_nulls(jsonb_build_object('role', v_role, 'sub', p_sub, 'aal', p_aal))::text, true);
  begin
    execute format('set local role %I', v_role);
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

-- The check itself: every materialised view that is not in the private schema, by name.
create function pg_temp.matviews_outside_app() returns text
language sql as $fn$
  select string_agg(n.nspname || '.' || c.relname, ',' order by n.nspname, c.relname)
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where c.relkind = 'm' and n.nspname <> 'app'
$fn$;

-- ---- A. none outside ------------------------------------------------------------------------------------------------------------------

select is(pg_temp.matviews_outside_app(), null, 'no materialised view outside the private schema app: none in api, public, graphql_public, storage or anywhere else');
select is(
  (select string_agg(n.nspname, ',') from pg_namespace n where n.nspname = any (array['api', 'public', 'graphql_public']) and exists (
     select 1 from pg_class c where c.relnamespace = n.oid and c.relkind = 'm')),
  null, 'in particular none in the schemas the API exposes');
create materialized view public.zz_probe as select 1 as one;
select is(pg_temp.matviews_outside_app(), 'public.zz_probe', 'the check does catch a materialised view in an exposed schema (a probe made here, rolled back)');
drop materialized view public.zz_probe;
select is(pg_temp.matviews_outside_app(), null, 'and sees none once it is gone');

-- ---- B. the Overview's views --------------------------------------------------------------------------------------------------------------

select is(
  (select string_agg(c.relname::text, ',' order by c.relname) from pg_class c where c.relnamespace = 'app'::regnamespace and c.relkind = 'm'),
  'overview_leads,overview_refreshed', 'the Overview has two materialised views, both in schema app');
select is(
  (select count(*) from pg_class c where c.relnamespace = 'app'::regnamespace and c.relkind = 'm' and pg_get_userbyid(c.relowner) <> 'app_owner'),
  0::bigint, 'both are owned by app_owner, like every other table of the application');
select is(
  (select count(*) from pg_class c cross join (values ('anon'), ('authenticated'), ('service_role')) r(rolname)
    where c.relnamespace = 'app'::regnamespace and c.relkind = 'm'
      and (has_table_privilege(r.rolname, c.oid, 'select') or has_table_privilege(r.rolname, c.oid, 'insert') or has_table_privilege(r.rolname, c.oid, 'update')
           or has_table_privilege(r.rolname, c.oid, 'delete') or has_table_privilege(r.rolname, c.oid, 'truncate'))),
  0::bigint, 'no client role (anonymous, signed in, service) holds any right on either');
select is(
  (select count(*) from pg_class c cross join (values ('anon'), ('authenticated'), ('service_role')) r(rolname)
    where c.relnamespace = 'app'::regnamespace and c.relkind = 'm' and has_schema_privilege(r.rolname, 'app', 'usage')),
  0::bigint, 'and none of them can even enter the schema');
select is(pg_temp.val('44444444-4444-4444-8444-000000000001', 'aal2', $$select count(*)::text from app.overview_leads$$), 'error:42501', 'a signed-in caller who reads it directly is refused by the database, not by the page');
select is(
  (select count(*) from pg_class c where c.relnamespace = 'api'::regnamespace and c.relkind in ('v', 'm') and c.relname like 'overview%'),
  0::bigint, 'no view in the API schema fronts it');
select is(
  (select count(*) from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname in ('overview', 'overview_drill', 'pilot_metrics')
     and p.prosecdef and p.proconfig @> array['search_path=""'] and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')),
  3::bigint, 'the three functions that read it are security definer with an empty search path, for signed-in callers only');

-- ---- C. what they hold ------------------------------------------------------------------------------------------------------------------

select is(
  (select string_agg(a.attname::text, ',' order by a.attnum) from pg_attribute a where a.attrelid = 'app.overview_leads'::regclass and a.attnum > 0 and not a.attisdropped),
  'lead_id,tenant_id,stage,stage_entered_at,first_response_at,qualified_at,assigned_at,refreshed_at',
  'the snapshot holds ids, a stage code and times: no name, phone, email or address column');
select is(
  (select count(*) from pg_index i where i.indrelid = 'app.overview_leads'::regclass and i.indisunique),
  1::bigint, 'it has the one unique index that lets the worker refresh it without locking readers out');

select * from finish();
rollback;
