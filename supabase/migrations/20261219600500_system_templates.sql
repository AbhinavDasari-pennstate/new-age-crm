-- R1-M10: the templates the system itself sends (the reply to an unknown sender is handled inside the database; the WhatsApp
-- code that stands in for a failed SMS is sent by the sign-in hook, which needs the template to name). The hook asks for the
-- active, registered one; a template that is a draft or that Meta has not approved is not returned, so nothing goes out.

create function app.system_template_impl(p_use text, p_channel text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select to_jsonb(r) from (
    select t.id, t.code, t.name, t.channel, t.language, t.category, t.body, t.variable_count, t.wa_template_name
    from app.templates t
    where t.tenant_id = app.tenant_id() and t.system_use = p_use and t.channel = p_channel and t.active and app.template_registered(t)
    order by (t.language = 'en') desc
    limit 1
  ) r
$$;

create function api.svc_system_template(p_use text, p_channel text default 'whatsapp')
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select app.system_template_impl(p_use, p_channel)
$$;

alter function api.svc_system_template(text, text) owner to app_owner;
revoke all on function api.svc_system_template(text, text) from public;
grant execute on function api.svc_system_template(text, text) to service_role;
revoke all on function app.system_template_impl(text, text) from public;
grant execute on function app.system_template_impl(text, text) to app_owner;
