-- R1-M3: the schemas and the owner role of the database-first access model (blueprint 4.5).
--
-- app_owner owns every table in `app` and every function in `api`. Row level security is forced on
-- those tables, so an api function (security definer, owned by app_owner) still runs under the
-- caller's policies: the owner is not exempt. No client role is a member of app_owner, and the
-- client roles hold no privilege on any table in `app`. Only the `api` schema is exposed.
--
-- The helper functions in `app` are security definer functions owned by the migration role. That
-- role bypasses RLS (as `postgres` does on Supabase), which lets a helper read the identity tables
-- without re-entering their own policies. pgTAP checks both facts.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'app_owner') then
    create role app_owner nologin noinherit nobypassrls;
  end if;
  -- The migration role needs to hand objects to app_owner, and to SET ROLE in the pgTAP suites.
  execute format('grant app_owner to %I', current_user);
end
$$;

create schema if not exists app;
create schema if not exists api;

grant usage, create on schema app to app_owner;
grant usage, create on schema api to app_owner;
grant usage on schema api to anon, authenticated, service_role;

-- Nothing in `app` is reachable by a client role, even if a default privilege says otherwise.
alter default privileges in schema app revoke all on tables from anon, authenticated, service_role;
alter default privileges in schema app revoke all on sequences from anon, authenticated, service_role;
