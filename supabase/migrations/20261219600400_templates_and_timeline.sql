-- R1-M10: the templates a CRM administrator enters, and the timeline that now carries messages.
--
-- The Templates and DLT manager is R3-M3; this is the plain fields it will replace: the DLT template id, header and class for
-- an SMS, the approval status of a WhatsApp template, the text. The administrator enters what the provider's portal told them. No
-- network call is made from here.

-- Every staff member reads the templates (the send form lists them); `registered` is what the guard calls registered.
create function api.list_templates()
returns table (
  id uuid, code text, name text, channel text, language text, category text, subject text, body text, variable_count integer, consent_purpose text,
  dlt_template_id text, dlt_header text, dlt_category text, wa_template_name text, wa_approval_status text, system_use text, active boolean, registered boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select t.id, t.code, t.name, t.channel, t.language, t.category, t.subject, t.body, t.variable_count, t.consent_purpose,
         t.dlt_template_id, t.dlt_header, t.dlt_category, t.wa_template_name, t.wa_approval_status, t.system_use, t.active, app.template_registered(t)
  from app.templates t
  order by t.channel, t.code, t.language
$$;

-- p_id null creates, else edits. The variable count and the consent a template relies on are derived, never typed: a
-- marketing template relies on the marketing consent of its own channel, any other on the contact consent. A refusal by a rule
-- of the table names the rule (a constraint of ours, never a value), so the form can say which field is wrong.
create function api.save_template(p_id uuid, p_fields jsonb)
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

-- The timeline gains what a message needs: where it stands (sent, delivered, read, failed), the template it came from, and the id its
-- text is bound to (a message belongs to its conversation, a note to its profile).
drop function api.lead_timeline(uuid, integer);
create function api.lead_timeline(p_lead_id uuid, p_limit integer default 100)
returns table (
  id uuid, subject_id uuid, kind text, direction text, outcome text, duration_seconds integer, body_enc bytea, detail jsonb, actor_id uuid, actor_name text,
  actor_kind text, occurred_at timestamptz, delivery_status text, failure_code text, template_name text
)
language sql
stable
security definer
set search_path = ''
as $$
  select i.id, coalesce(i.conversation_id, i.lead_id), i.kind, i.direction, i.outcome, i.duration_seconds, i.body_enc, i.detail, i.actor_id,
         app.staff_display_name(i.actor_id), i.actor_kind, i.occurred_at, i.delivery_status, i.failure_code,
         (select t.name from app.templates t where t.id = i.template_id)
  from app.interactions i
  where i.lead_id = p_lead_id or i.lead_id = any (app.merged_ids(p_lead_id))
  order by i.occurred_at desc, i.id
  limit least(greatest(coalesce(p_limit, 100), 0), 500)
$$;

do
$$
declare
  f text;
begin
  foreach f in array array['api.list_templates()', 'api.save_template(uuid, jsonb)', 'api.lead_timeline(uuid, integer)']
  loop
    execute format('alter function %s owner to app_owner', f);
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end
$$;
