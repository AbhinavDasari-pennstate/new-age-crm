-- The singleton settings row identifies the college for this project.
create function app.seed_college()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.seed_sub_processors(new.tenant_id);
  perform app.seed_breach_templates(new.tenant_id);
  return new;
end
$$;

revoke all on function app.seed_college() from public;
grant execute on function app.seed_college() to app_owner;
create trigger seed_college after insert on app.settings
  for each row execute function app.seed_college();
