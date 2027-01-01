-- Gate item 6: reminders belong to one person. On a shared device the next person sees them off until they turn them on, and the
-- earlier person's reminder goes. A page asks, once for each load, whose its browser's subscription is; one that is not the caller's
-- is deleted. save and delete are as they were.

-- The migration role does it, as app.upsert_push_subscription does the move: the row policy shows a person only their own.
create function app.check_push_subscription(p_staff uuid, p_endpoint text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from app.push_subscriptions s where s.endpoint = p_endpoint and s.staff_id = p_staff) then
    return true;
  end if;
  delete from app.push_subscriptions s where s.endpoint = p_endpoint and s.tenant_id = app.tenant_id();
  return false;
end
$$;

create function api.check_push_subscription(p_endpoint text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.is_staff() or app.mfa_ok() is not true then
    return jsonb_build_object('mine', null, 'code', 'not_permitted');
  end if;
  return jsonb_build_object('mine', app.check_push_subscription(app.uid(), p_endpoint));
end
$$;

alter function api.check_push_subscription(text) owner to app_owner;
revoke all on function api.check_push_subscription(text) from public, anon;
grant execute on function api.check_push_subscription(text) to authenticated;
revoke all on function app.check_push_subscription(uuid, text) from public;
grant execute on function app.check_push_subscription(uuid, text) to app_owner;
