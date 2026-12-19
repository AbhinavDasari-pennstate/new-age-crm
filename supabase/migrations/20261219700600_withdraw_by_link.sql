-- R1-M12: one-tap withdrawal from a message footer (blueprint 7.30, C-1).
--
-- A link in a marketing message carries the enquiry reference and the purpose and a signature the web server checks (packages/core/src/privacy/withdraw-link.ts).
-- The page shows one button; pressing it posts here, with the service role, after the signature has been verified. The withdrawal is a
-- new row in the consent ledger (channel link) on every profile of the person whose consent for that purpose is still given.
-- Marketing purposes only: the counselling contact and the application processing are withdrawn from the portal, with their effects explained.

create function app.withdraw_by_link_impl(p_ref text, p_purpose text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lead uuid;
  r record;
  v_n integer := 0;
begin
  perform set_config('app.job', 'withdraw_link', true);
  if p_purpose is null or p_purpose not in ('marketing_whatsapp', 'marketing_email', 'marketing_sms') then
    return jsonb_build_object('status', 'bad_purpose');
  end if;
  select l.id into v_lead from app.leads l where l.tenant_id = app.tenant_id() and l.enquiry_ref = p_ref;
  if v_lead is null then
    return jsonb_build_object('status', 'unknown');
  end if;
  for r in
    select distinct on (c.lead_id) c.* from app.consents c
    where c.tenant_id = app.tenant_id() and c.purpose = p_purpose and c.lead_id = any (app.privacy_family(v_lead))
    order by c.lead_id, c.seq desc
  loop
    continue when r.withdrawn_at is not null;
    insert into app.consents (tenant_id, lead_id, purpose, withdrawn_at, notice_id, channel)
    values (r.tenant_id, r.lead_id, r.purpose, now(), r.notice_id, 'link');
    v_n := v_n + 1;
  end loop;
  if v_n = 0 then
    return jsonb_build_object('status', 'not_given', 'purpose', p_purpose);
  end if;
  return jsonb_build_object('status', 'withdrawn', 'purpose', p_purpose);
end
$$;

create function api.svc_withdraw_by_link(p_enquiry_ref text, p_purpose text)
returns jsonb
language sql
security definer
set search_path = ''
as $$ select app.withdraw_by_link_impl(p_enquiry_ref, p_purpose) $$;

alter function api.svc_withdraw_by_link(text, text) owner to app_owner;
revoke all on function api.svc_withdraw_by_link(text, text) from public, anon, authenticated;
grant execute on function api.svc_withdraw_by_link(text, text) to service_role;
revoke all on function app.withdraw_by_link_impl(text, text) from public;
grant execute on function app.withdraw_by_link_impl(text, text) to app_owner;
