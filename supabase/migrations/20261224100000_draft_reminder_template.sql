-- R2-M3 T1: the text of the reminder for an unfinished application. A system template like the others, with one rule of its own:
-- it is a utility message about the person's own application, never a marketing one, and it carries the slot for the link back.

alter table app.templates drop constraint templates_system_use_check;
alter table app.templates add constraint templates_system_use_check
  check (system_use is null or system_use in ('unknown_sender_reply', 'otp_fallback', 'breach_notice', 'draft_reminder'));
alter table app.templates drop constraint templates_system_use;
alter table app.templates add constraint templates_system_use check (
  case system_use
    when 'unknown_sender_reply' then category = 'utility' and channel in ('whatsapp', 'sms') and variable_count = 0
    when 'otp_fallback' then category = 'authentication' and channel = 'whatsapp' and variable_count = 1
    when 'breach_notice' then category = 'utility' and channel in ('sms', 'email') and variable_count = 5
    when 'draft_reminder' then category = 'utility' and consent_purpose = 'application_processing' and variable_count = 0
      and position('{{resume}}' in body) > 0
    -- The link slot is filled only for the reminder the job queues, so no other text may carry it.
    else position('{{resume}}' in body) = 0
  end
);

-- The link slot is not a variable, like {{ref}} and {{withdraw}}. Redefined from 20261219700600 with that one change.
create or replace function app.template_var_count(p_channel text, p_body text)
returns integer
language sql
immutable
set search_path = ''
as $$
  select case
    when p_channel = 'sms' then
      case when replace(replace(replace(p_body, '{{ref}}', ''), '{{withdraw}}', ''), '{{resume}}', '') ~ '\{\{' then null else (char_length(p_body) - char_length(replace(p_body, '{#var#}', ''))) / 7 end
    when p_body ~ '\{#var#\}' then null
    else (
      select case when coalesce(max(n), 0) = count(distinct n) then coalesce(max(n), 0)::integer else null end
      from (select (m[1])::integer as n from regexp_matches(p_body, '\{\{([0-9]{1,2})\}\}', 'g') m) v
    )
  end
$$;

-- api.save_template as in 20261219700600, with one change: a draft reminder takes the application consent.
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
  -- R2-M3: the reminder for an unfinished application rests on the application consent; the form does not ask for it.
  v_purpose := case when v_category = 'marketing' then 'marketing_' || v_channel
                    when f ->> 'system_use' = 'draft_reminder' then 'application_processing'
                    else coalesce(nullif(f ->> 'consent_purpose', ''), 'counselling_contact') end;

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
