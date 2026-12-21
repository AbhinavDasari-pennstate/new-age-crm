create or replace function app.mfa_ok()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select not app.is_staff() or coalesce(app.jwt_aal() = 'aal2', false)
$$;

revoke all on function app.mfa_ok() from public;
grant execute on function app.mfa_ok() to app_owner;
