-- Serialize saves for one staff member so two new devices cannot take the same slot.
create or replace function app.upsert_push_subscription(p_staff uuid, p_endpoint text, p_p256dh text, p_auth text, p_lang text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from app.staff_users where id = p_staff for no key update;
  if not exists (select 1 from app.push_subscriptions where staff_id = p_staff and endpoint = p_endpoint)
     and (select count(*) from app.push_subscriptions where staff_id = p_staff) >= 10 then
    delete from app.push_subscriptions
    where staff_id = p_staff and id = (
      select id from app.push_subscriptions where staff_id = p_staff
      order by updated_at, created_at limit 1
    );
  end if;
  insert into app.push_subscriptions (tenant_id, staff_id, endpoint, p256dh, auth, lang, created_by)
  values (app.tenant_id(), p_staff, p_endpoint, p_p256dh, p_auth, p_lang, p_staff)
  on conflict (endpoint) do update
    set staff_id = excluded.staff_id, p256dh = excluded.p256dh, auth = excluded.auth, lang = excluded.lang, updated_at = now();
  return true;
end
$$;
