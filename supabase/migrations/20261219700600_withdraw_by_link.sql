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

-- R1-M12: the withdraw link slot, {{withdraw}}, is not a variable either: an SMS text is counted without {{ref}} and {{withdraw}}
-- (WhatsApp and email count only {{1}}, {{2}}, so the two named slots never reach them). Redefined from R1-M10's migration with that one change.
create or replace function app.template_var_count(p_channel text, p_body text)
returns integer
language sql
immutable
set search_path = ''
as $$
  select case
    when p_channel = 'sms' then
      case when replace(replace(p_body, '{{ref}}', ''), '{{withdraw}}', '') ~ '\{\{' then null else (char_length(p_body) - char_length(replace(p_body, '{#var#}', ''))) / 7 end
    when p_body ~ '\{#var#\}' then null
    else (
      select case when coalesce(max(n), 0) = count(distinct n) then coalesce(max(n), 0)::integer else null end
      from (select (m[1])::integer as n from regexp_matches(p_body, '\{\{([0-9]{1,2})\}\}', 'g') m) v
    )
  end
$$;

-- R1-M12: api.save_template (R1-M10, 20261219600400) with one added rule: marketing text needs the slot for the withdraw link, other text may not
-- have it. The rest is unchanged, so a direct insert (a fixture, a migration) is not held to the rule: only the administrator's form is, as for {{ref}}.
create or replace function api.save_template(p_id uuid, p_fields jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  f jsonb := p_fields;
  v_channel text;
  v_category text;
  v_vars integer;
  v_purpose text;
  v_old app.templates;
  v_new_id uuid;
  v_constraint text;
begin
  if app.mfa_ok() is not true then
    perform app.audit_denied('template', 'mfa_required', 'templates', p_id::text);
    return jsonb_build_object('saved', false, 'code', 'mfa_required');
  end if;
  if not app.can_wide('template.manage') then
    perform app.audit_denied('template', 'no_access', 'templates', p_id::text);
    return jsonb_build_object('saved', false, 'code', 'no_access');
  end if;
  if f is null or jsonb_typeof(f) <> 'object' then
    return jsonb_build_object('saved', false, 'code', 'bad_request');
  end if;
  v_channel := f ->> 'channel';
  v_category := f ->> 'category';
  v_vars := app.template_var_count(v_channel, coalesce(f ->> 'body', ''));
  if v_vars is null then
    return jsonb_build_object('saved', false, 'code', 'bad_variables');
  end if;
  -- Every message carries the person's enquiry reference in its footer (roadmap R1-M6). A registered text cannot be edited on the way out, so the
  -- slot is part of the text the administrator enters: {{ref}}, filled in at send time and not counted as a variable. Only the texts the system
  -- itself sends, to a number that has no profile or as a sign-in code, are without one.
  if nullif(f ->> 'system_use', '') is null and position('{{ref}}' in coalesce(f ->> 'body', '')) = 0 then
    return jsonb_build_object('saved', false, 'code', 'needs_reference');
  end if;
  -- Every marketing message carries the one-tap withdraw link in its footer (R1-M12, C-1), and nothing else may: the link withdraws the
  -- marketing consent, so on any other text it would promise what it cannot do. The slot is {{withdraw}}, in the registered text like {{ref}}, and
  -- is not counted as a variable. For WhatsApp the Meta template has the reference and then the link as its last two variables.
  if v_category = 'marketing' and position('{{withdraw}}' in coalesce(f ->> 'body', '')) = 0 then
    return jsonb_build_object('saved', false, 'code', 'needs_withdraw_link');
  end if;
  if v_category is distinct from 'marketing' and position('{{withdraw}}' in coalesce(f ->> 'body', '')) > 0 then
    return jsonb_build_object('saved', false, 'code', 'withdraw_link_not_allowed');
  end if;
  v_purpose := case when v_category = 'marketing' then 'marketing_' || v_channel else coalesce(nullif(f ->> 'consent_purpose', ''), 'counselling_contact') end;

  if p_id is null then
    insert into app.templates (tenant_id, code, name, channel, language, category, subject, body, variable_count, consent_purpose,
                               dlt_template_id, dlt_header, dlt_category, wa_template_name, wa_approval_status, system_use, active, created_by)
    values (app.tenant_id(), f ->> 'code', f ->> 'name', v_channel, f ->> 'language', v_category, nullif(f ->> 'subject', ''), f ->> 'body', v_vars, v_purpose,
            nullif(f ->> 'dlt_template_id', ''), nullif(f ->> 'dlt_header', ''), nullif(f ->> 'dlt_category', ''), nullif(f ->> 'wa_template_name', ''),
            nullif(f ->> 'wa_approval_status', ''), nullif(f ->> 'system_use', ''), coalesce((f ->> 'active')::boolean, true), app.uid())
    returning id into v_new_id;
    return jsonb_build_object('saved', true, 'id', v_new_id);
  end if;

  select * into v_old from app.templates t where t.id = p_id;
  if not found then
    return jsonb_build_object('saved', false, 'code', 'not_found');
  end if;
  if f ->> 'code' is distinct from v_old.code or v_channel is distinct from v_old.channel or f ->> 'language' is distinct from v_old.language then
    return jsonb_build_object('saved', false, 'code', 'bad_change');
  end if;
  update app.templates set
    name = f ->> 'name', category = v_category, subject = nullif(f ->> 'subject', ''), body = f ->> 'body', variable_count = v_vars, consent_purpose = v_purpose,
    dlt_template_id = nullif(f ->> 'dlt_template_id', ''), dlt_header = nullif(f ->> 'dlt_header', ''), dlt_category = nullif(f ->> 'dlt_category', ''),
    wa_template_name = nullif(f ->> 'wa_template_name', ''), wa_approval_status = nullif(f ->> 'wa_approval_status', ''), system_use = nullif(f ->> 'system_use', ''),
    active = coalesce((f ->> 'active')::boolean, active), updated_at = now()
  where id = p_id;
  return jsonb_build_object('saved', true, 'id', p_id);
exception
  when check_violation then
    get stacked diagnostics v_constraint = constraint_name;
    return jsonb_build_object('saved', false, 'code', 'invalid', 'constraint', v_constraint);
  when unique_violation then
    return jsonb_build_object('saved', false, 'code', 'duplicate');
  when invalid_text_representation or not_null_violation then
    return jsonb_build_object('saved', false, 'code', 'invalid');
end
$$;
