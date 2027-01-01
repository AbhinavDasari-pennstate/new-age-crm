-- R3-M3: a template text is usable only once it is approved, and only template.publish (administrator, marketing manager)
-- approves one. Whoever may only edit templates (the marketing executive) drafts. Every send path already asks
-- app.template_registered, which now also asks for the approval, so no path goes around it.
--
-- approval_status is for SMS and email; WhatsApp keeps wa_approval_status, the decision Meta made. Null is a row from before (or one
-- a publisher entered in one go): app.template_state reads it as it was read until now.

alter table app.templates
  add column approval_status text check (approval_status is null or approval_status in ('draft', 'submitted', 'approved', 'rejected')),
  add column submitted_at timestamptz,
  add column submitted_by uuid,
  add column decided_at timestamptz,
  add column decided_by uuid,
  add column decision_note text check (decision_note is null or (char_length(decision_note) between 1 and 300 and decision_note !~ '[[:cntrl:]]')),
  add constraint templates_approval_channel check (channel <> 'whatsapp' or approval_status is null),
  -- A draft in use would hide the approved text from the lookups by use, which pick by use and language first.
  add constraint templates_draft_off check (approval_status is null or approval_status = 'approved' or not active);

create function app.template_state(t app.templates)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when t.channel = 'whatsapp' then t.wa_approval_status
    else coalesce(t.approval_status, case
      when t.channel = 'email' or (t.dlt_template_id is not null and t.dlt_header is not null and t.dlt_category is not null) then 'approved'
      else 'draft' end)
  end
$$;
revoke all on function app.template_state(app.templates) from public;
grant execute on function app.template_state(app.templates) to app_owner;

-- As in 20261219600100, and the text must be approved.
create or replace function app.template_registered(t app.templates)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select app.template_state(t) is not distinct from 'approved' and case t.channel
    when 'sms' then t.dlt_template_id is not null and t.dlt_header is not null and t.dlt_category is not null
    when 'whatsapp' then t.wa_template_name is not null
    else true
  end
$$;

-- api.save_template as in 20261224100000, with the approval rules:
--   draft mode (the caller may not publish, or asks for approval_status 'draft') stores a draft: off and with no DLT id;
--   a caller who may not publish may not send a DLT id, a WhatsApp decision or active;
--   the words of a text that is submitted, approved or paused never change in place;
--   the sign-in code and breach notice texts take setup.manage.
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
  v_publisher boolean;
  v_draft boolean;
  -- The text is in the cycle already: its words stay, and so does what was decided on it.
  v_held boolean := false;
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
  v_publisher := app.can_wide('template.publish');
  if not v_publisher and (nullif(f ->> 'dlt_template_id', '') is not null or coalesce(nullif(f ->> 'wa_approval_status', ''), 'draft') <> 'draft'
                          or coalesce((f ->> 'active')::boolean, false)) then
    perform app.audit_denied('template', 'cannot_publish', 'templates', p_id::text);
    return jsonb_build_object('saved', false, 'code', 'cannot_publish');
  end if;
  v_draft := not v_publisher or coalesce(f ->> 'approval_status', '') = 'draft';
  if p_id is not null then
    select * into v_old from app.templates t where t.id = p_id for update;
    if not found then
      return jsonb_build_object('saved', false, 'code', 'not_found');
    end if;
  end if;
  if (coalesce(f ->> 'system_use', '') in ('otp_fallback', 'breach_notice') or coalesce(v_old.system_use, '') in ('otp_fallback', 'breach_notice'))
     and not app.can_wide('setup.manage') then
    perform app.audit_denied('template', 'setup_only', 'templates', p_id::text);
    return jsonb_build_object('saved', false, 'code', 'setup_only');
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
                               dlt_template_id, dlt_header, dlt_category, wa_template_name, wa_approval_status, approval_status, system_use, active, created_by)
    values (app.tenant_id(), f ->> 'code', f ->> 'name', v_channel, f ->> 'language', v_category, nullif(f ->> 'subject', ''), f ->> 'body', v_vars, v_purpose,
            case when not v_draft then nullif(f ->> 'dlt_template_id', '') end, nullif(f ->> 'dlt_header', ''), nullif(f ->> 'dlt_category', ''), nullif(f ->> 'wa_template_name', ''),
            case when v_draft and v_channel = 'whatsapp' then 'draft' else nullif(f ->> 'wa_approval_status', '') end,
            case when v_draft and v_channel <> 'whatsapp' then 'draft' end,
            nullif(f ->> 'system_use', ''), not v_draft and coalesce((f ->> 'active')::boolean, true), app.uid())
    returning id into v_new_id;
    return jsonb_build_object('saved', true, 'id', v_new_id);
  end if;

  if f ->> 'code' is distinct from v_old.code or v_channel is distinct from v_old.channel or f ->> 'language' is distinct from v_old.language then
    return jsonb_build_object('saved', false, 'code', 'bad_change');
  end if;
  v_held := coalesce(app.template_state(v_old) in ('submitted', 'approved', 'paused'), false);
  if v_held and (v_draft or f ->> 'body' is distinct from v_old.body or nullif(f ->> 'subject', '') is distinct from v_old.subject
                 or v_category is distinct from v_old.category or nullif(f ->> 'system_use', '') is distinct from v_old.system_use) then
    return jsonb_build_object('saved', false, 'code', 'locked');
  end if;
  update app.templates set
    name = f ->> 'name', category = v_category, subject = nullif(f ->> 'subject', ''), body = f ->> 'body', variable_count = v_vars, consent_purpose = v_purpose,
    dlt_template_id = case when not v_draft then nullif(f ->> 'dlt_template_id', '') end, dlt_header = nullif(f ->> 'dlt_header', ''), dlt_category = nullif(f ->> 'dlt_category', ''),
    wa_template_name = nullif(f ->> 'wa_template_name', ''),
    wa_approval_status = case when v_draft and v_channel = 'whatsapp' then 'draft' else nullif(f ->> 'wa_approval_status', '') end,
    approval_status = case when v_held then approval_status when v_draft and v_channel <> 'whatsapp' then 'draft' end,
    submitted_at = case when v_held then submitted_at end, submitted_by = case when v_held then submitted_by end,
    decided_at = case when v_held then decided_at end, decided_by = case when v_held then decided_by end,
    decision_note = case when v_held then decision_note end,
    system_use = nullif(f ->> 'system_use', ''),
    active = not v_draft and coalesce((f ->> 'active')::boolean, active), updated_at = clock_timestamp()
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

-- The moves of the approval cycle. p_seen is the updated_at the person read: a text changed since is not decided on.
--   submit  draft to submitted (SMS, WhatsApp)          approve  draft, submitted or paused to approved, and on
--   reject  submitted to rejected, with a note          pause    approved to paused (WhatsApp)
--   reopen  submitted, approved or paused to draft      off, on  an approved text
create function api.move_template(p_id uuid, p_action text, p_seen timestamptz, p_fields jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  f jsonb := coalesce(p_fields, '{}'::jsonb);
  t app.templates;
  v_state text;
  v_to text;
  v_active boolean;
  v_note text;
  v_dlt_id text;
  v_header text;
  v_class text;
  v_wa_name text;
  v_code text;
  v_constraint text;
begin
  if app.mfa_ok() is not true then
    v_code := 'mfa_required';
  elsif not app.can_wide('template.publish') then
    v_code := case when app.can_wide('template.manage') then 'cannot_publish' else 'no_access' end;
  end if;
  if v_code is not null then
    perform app.audit_denied('template', v_code, 'templates', p_id::text);
    return jsonb_build_object('moved', false, 'code', v_code);
  end if;
  if p_action is null or p_action not in ('submit', 'approve', 'reject', 'pause', 'reopen', 'off', 'on') then
    return jsonb_build_object('moved', false, 'code', 'invalid');
  end if;
  select * into t from app.templates x where x.id = p_id for update;
  if not found then
    return jsonb_build_object('moved', false, 'code', 'not_found');
  end if;
  if t.system_use in ('otp_fallback', 'breach_notice') and not app.can_wide('setup.manage') then
    perform app.audit_denied('template', 'setup_only', 'templates', p_id::text);
    return jsonb_build_object('moved', false, 'code', 'setup_only');
  end if;
  if p_seen is distinct from t.updated_at then
    return jsonb_build_object('moved', false, 'code', 'changed');
  end if;
  v_state := app.template_state(t);
  if not coalesce(case p_action
    when 'submit' then t.channel in ('sms', 'whatsapp') and v_state = 'draft'
    when 'approve' then v_state in ('draft', 'submitted', 'paused')
    when 'reject' then v_state = 'submitted'
    when 'pause' then t.channel = 'whatsapp' and v_state = 'approved'
    when 'reopen' then v_state in ('submitted', 'approved', 'paused')
    else v_state = 'approved'
  end, false) then
    return jsonb_build_object('moved', false, 'code', 'bad_state');
  end if;

  v_to := case p_action when 'submit' then 'submitted' when 'approve' then 'approved' when 'reject' then 'rejected'
                        when 'pause' then 'paused' when 'reopen' then 'draft' end;
  v_active := case p_action when 'approve' then true when 'on' then true else false end;
  v_dlt_id := t.dlt_template_id;
  v_header := t.dlt_header;
  v_class := t.dlt_category;
  v_wa_name := t.wa_template_name;
  if p_action = 'reject' then
    v_note := btrim(f ->> 'note');
    if v_note is null or v_note = '' then
      return jsonb_build_object('moved', false, 'code', 'note_required');
    end if;
  elsif p_action = 'reopen' then
    v_dlt_id := null;
  elsif p_action = 'approve' and t.channel = 'sms' then
    v_dlt_id := coalesce(nullif(f ->> 'dlt_template_id', ''), v_dlt_id);
    v_header := coalesce(nullif(f ->> 'dlt_header', ''), v_header);
    v_class := coalesce(nullif(f ->> 'dlt_category', ''), v_class);
    -- The names of the column checks, so the form marks the field that is missing.
    v_constraint := case when v_dlt_id is null then 'templates_dlt_template_id_check' when v_header is null then 'templates_dlt_header_check'
                         when v_class is null then 'templates_dlt_category_check' end;
  elsif p_action = 'approve' and t.channel = 'whatsapp' then
    v_wa_name := coalesce(nullif(f ->> 'wa_template_name', ''), v_wa_name);
    v_constraint := case when v_wa_name is null then 'templates_wa_template_name_check' end;
  end if;
  if v_constraint is not null then
    return jsonb_build_object('moved', false, 'code', 'invalid', 'constraint', v_constraint);
  end if;

  update app.templates set
    approval_status = case when channel <> 'whatsapp' then coalesce(v_to, approval_status) end,
    wa_approval_status = case when channel = 'whatsapp' then coalesce(v_to, wa_approval_status) end,
    active = v_active,
    dlt_template_id = v_dlt_id, dlt_header = v_header, dlt_category = v_class, wa_template_name = v_wa_name,
    submitted_at = case p_action when 'submit' then now() when 'reopen' then null else submitted_at end,
    submitted_by = case p_action when 'submit' then app.uid() when 'reopen' then null else submitted_by end,
    decided_at = case when p_action in ('approve', 'reject', 'pause') then now() when p_action in ('off', 'on') then decided_at end,
    decided_by = case when p_action in ('approve', 'reject', 'pause') then app.uid() when p_action in ('off', 'on') then decided_by end,
    decision_note = case when p_action = 'reject' then v_note when p_action in ('off', 'on') then decision_note end,
    updated_at = clock_timestamp()
  where id = p_id;
  return jsonb_build_object('moved', true);
exception
  when check_violation then
    get stacked diagnostics v_constraint = constraint_name;
    return jsonb_build_object('moved', false, 'code', 'invalid', 'constraint', v_constraint);
  when unique_violation then
    return jsonb_build_object('moved', false, 'code', 'use_taken');
end
$$;

-- As in 20261219600400, with the state, who made, submitted and decided it, and updated_at (what a move is sent back with).
drop function api.list_templates();
create function api.list_templates()
returns table (
  id uuid, code text, name text, channel text, language text, category text, subject text, body text, variable_count integer, consent_purpose text,
  dlt_template_id text, dlt_header text, dlt_category text, wa_template_name text, wa_approval_status text, system_use text, active boolean, registered boolean,
  state text, decision_note text, created_by_name text, submitted_at timestamptz, submitted_by_name text, decided_at timestamptz, decided_by_name text, updated_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select t.id, t.code, t.name, t.channel, t.language, t.category, t.subject, t.body, t.variable_count, t.consent_purpose,
         t.dlt_template_id, t.dlt_header, t.dlt_category, t.wa_template_name, t.wa_approval_status, t.system_use, t.active, app.template_registered(t),
         app.template_state(t), t.decision_note, app.staff_display_name(t.created_by), t.submitted_at, app.staff_display_name(t.submitted_by),
         t.decided_at, app.staff_display_name(t.decided_by), t.updated_at
  from app.templates t
  order by t.channel, t.code, t.language
$$;

do
$$
declare
  f text;
begin
  foreach f in array array['api.list_templates()', 'api.move_template(uuid, text, timestamptz, jsonb)']
  loop
    execute format('alter function %s owner to app_owner', f);
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end
$$;
