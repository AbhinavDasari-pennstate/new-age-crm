-- R1-M13: the processor agreement and the onboarding checklist (blueprint 2.1, C-1, C-5).
--
-- Onboarding cannot finish until a signed processing agreement is recorded and the college has confirmed four things: its DLT registration for SMS, that
-- WhatsApp is billed in INR, the person it names as its CERT-In point of contact, and that it has read the sub-processor register. The administrator
-- (setup.manage, with a second factor) does all of it. The wording of the agreement is the lawyer's (lawyer item 5): this records that a signed copy exists
-- and where it is filed. The rule itself is the trigger on app.settings (20261220100100); api.finish_onboarding says which item is missing.

create function app.onboarding_guard(p_kind text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  if app.uid() is null or not app.is_staff() then
    perform app.audit_denied(p_kind, 'not_permitted', 'settings');
    return 'not_permitted';
  end if;
  if app.mfa_ok() is not true then
    perform app.audit_denied(p_kind, 'mfa_required', 'settings');
    return 'mfa_required';
  end if;
  if not app.can_wide('setup.manage') then
    perform app.audit_denied(p_kind, 'not_permitted', 'settings');
    return 'not_permitted';
  end if;
  return null;
end
$$;

create function app.record_processing_agreement_impl(p_version text, p_signed_on date, p_college text, p_processor text, p_hours integer, p_file_key text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.onboarding_guard('processing_agreement');
  v_id uuid;
begin
  if v_code is not null then
    return jsonb_build_object('recorded', false, 'code', v_code);
  end if;
  if btrim(coalesce(p_version, '')) = '' or char_length(p_version) > 40 then
    return jsonb_build_object('recorded', false, 'code', 'bad_version');
  end if;
  -- Signed on a day that has happened, within the last ten years: a typing mistake otherwise.
  if p_signed_on is null or p_signed_on > (now() at time zone 'Asia/Kolkata')::date or p_signed_on < (now() at time zone 'Asia/Kolkata')::date - 3650 then
    return jsonb_build_object('recorded', false, 'code', 'bad_date');
  end if;
  if btrim(coalesce(p_college, '')) = '' or char_length(p_college) > 120 or btrim(coalesce(p_processor, '')) = '' or char_length(p_processor) > 120 then
    return jsonb_build_object('recorded', false, 'code', 'bad_signatory');
  end if;
  if p_hours is null or p_hours not between 1 and 2 then
    return jsonb_build_object('recorded', false, 'code', 'bad_hours');
  end if;
  if btrim(coalesce(p_file_key, '')) = '' or char_length(p_file_key) > 200 then
    return jsonb_build_object('recorded', false, 'code', 'bad_file');
  end if;
  if exists (select 1 from app.processing_agreements a where a.tenant_id = app.tenant_id() and a.version = btrim(p_version)) then
    return jsonb_build_object('recorded', false, 'code', 'version_exists');
  end if;
  insert into app.processing_agreements (tenant_id, version, signed_on, college_signatory, processor_signatory, breach_notice_hours, file_key, created_by)
  values (app.tenant_id(), btrim(p_version), p_signed_on, btrim(p_college), btrim(p_processor), p_hours, btrim(p_file_key), app.uid())
  returning id into v_id;
  return jsonb_build_object('recorded', true, 'id', v_id);
end
$$;

-- The checklist as the page shows it. ready: every item is done, so the college may finish.
create function app.onboarding_state()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'items', jsonb_build_array(
      jsonb_build_object('id', 'agreement', 'done', a.id is not null,
        'version', a.version, 'signed_on', a.signed_on, 'breach_notice_hours', a.breach_notice_hours, 'file_key', a.file_key,
        'college_signatory', a.college_signatory, 'processor_signatory', a.processor_signatory),
      jsonb_build_object('id', 'dlt', 'done', s.onboarding_dlt_ref is not null, 'reference', s.onboarding_dlt_ref),
      jsonb_build_object('id', 'waba_inr', 'done', s.onboarding_waba_inr_at is not null, 'at', s.onboarding_waba_inr_at),
      jsonb_build_object('id', 'cert_in_contact', 'done', s.onboarding_cert_in_contact is not null, 'staff_id', s.onboarding_cert_in_contact, 'name', c.name),
      jsonb_build_object('id', 'sub_processors', 'done', s.onboarding_sub_processors_at is not null, 'at', s.onboarding_sub_processors_at,
        'count', (select count(*) from app.sub_processors p where p.tenant_id = s.tenant_id))
    ),
    'ready', a.id is not null and s.onboarding_dlt_ref is not null and s.onboarding_waba_inr_at is not null and s.onboarding_cert_in_contact is not null
             and s.onboarding_sub_processors_at is not null,
    'finished_at', s.onboarding_finished_at
  )
  from app.settings s
  left join lateral (
    select x.* from app.processing_agreements x where x.tenant_id = s.tenant_id order by x.signed_on desc, x.created_at desc limit 1
  ) a on true
  left join app.staff_users c on c.id = s.onboarding_cert_in_contact and c.tenant_id = s.tenant_id
  where s.tenant_id = app.tenant_id()
$$;

create function app.onboarding_status_impl()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.onboarding_guard('onboarding_status');
begin
  if v_code is not null then
    return jsonb_build_object('granted', false, 'code', v_code);
  end if;
  return jsonb_build_object('granted', true) || coalesce(app.onboarding_state(), '{}'::jsonb);
end
$$;

-- item: dlt (the reference), waba_inr (yes), cert_in_contact (a staff id), sub_processors (yes). A blank value takes the confirmation back.
create function app.set_onboarding_item_impl(p_item text, p_value text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.onboarding_guard('onboarding_item');
  v_value text := btrim(coalesce(p_value, ''));
  v_staff uuid;
begin
  if v_code is not null then
    return jsonb_build_object('saved', false, 'code', v_code);
  end if;
  if p_item = 'dlt' then
    if char_length(v_value) > 200 then
      return jsonb_build_object('saved', false, 'code', 'bad_value');
    end if;
    update app.settings set onboarding_dlt_ref = nullif(v_value, ''), updated_at = now() where tenant_id = app.tenant_id();
  elsif p_item = 'waba_inr' then
    if v_value not in ('', 'yes') then
      return jsonb_build_object('saved', false, 'code', 'bad_value');
    end if;
    update app.settings set onboarding_waba_inr_at = case when v_value = 'yes' then now() else null end, updated_at = now() where tenant_id = app.tenant_id();
  elsif p_item = 'cert_in_contact' then
    if v_value = '' then
      v_staff := null;
    else
      if v_value !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        return jsonb_build_object('saved', false, 'code', 'bad_staff');
      end if;
      v_staff := v_value::uuid;
      if not exists (select 1 from app.staff_users u where u.id = v_staff and u.tenant_id = app.tenant_id() and u.status = 'active' and u.deleted_at is null) then
        return jsonb_build_object('saved', false, 'code', 'bad_staff');
      end if;
    end if;
    update app.settings set onboarding_cert_in_contact = v_staff, updated_at = now() where tenant_id = app.tenant_id();
  elsif p_item = 'sub_processors' then
    if v_value not in ('', 'yes') then
      return jsonb_build_object('saved', false, 'code', 'bad_value');
    end if;
    if v_value = 'yes' and not exists (select 1 from app.sub_processors p where p.tenant_id = app.tenant_id()) then
      return jsonb_build_object('saved', false, 'code', 'register_empty');
    end if;
    update app.settings set onboarding_sub_processors_at = case when v_value = 'yes' then now() else null end, updated_at = now() where tenant_id = app.tenant_id();
  else
    return jsonb_build_object('saved', false, 'code', 'bad_item');
  end if;
  return jsonb_build_object('saved', true);
end
$$;

-- Finish onboarding. Says which items are missing instead of failing; the trigger on app.settings is the rule underneath.
create function app.finish_onboarding_impl()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.onboarding_guard('onboarding_finish');
  v_state jsonb;
  v_missing text[];
begin
  if v_code is not null then
    return jsonb_build_object('finished', false, 'code', v_code);
  end if;
  v_state := app.onboarding_state();
  if v_state ->> 'finished_at' is not null then
    return jsonb_build_object('finished', true, 'already', true);
  end if;
  select coalesce(array_agg(i ->> 'id' order by n), '{}') into v_missing
  from jsonb_array_elements(v_state -> 'items') with ordinality as t(i, n) where (i ->> 'done')::boolean is not true;
  if cardinality(v_missing) > 0 then
    return jsonb_build_object('finished', false, 'code', 'incomplete', 'missing', to_jsonb(v_missing));
  end if;
  update app.settings set onboarding_finished_at = now(), onboarding_finished_by = app.uid(), updated_at = now() where tenant_id = app.tenant_id();
  return jsonb_build_object('finished', true);
end
$$;

create function api.record_processing_agreement(p_version text, p_signed_on date, p_college_signatory text, p_processor_signatory text, p_breach_notice_hours integer, p_file_key text)
returns jsonb language sql security definer set search_path = '' as $$ select app.record_processing_agreement_impl(p_version, p_signed_on, p_college_signatory, p_processor_signatory, p_breach_notice_hours, p_file_key) $$;
create function api.onboarding_status()
returns jsonb language sql security definer set search_path = '' as $$ select app.onboarding_status_impl() $$;
create function api.set_onboarding_item(p_item text, p_value text)
returns jsonb language sql security definer set search_path = '' as $$ select app.set_onboarding_item_impl(p_item, p_value) $$;
create function api.finish_onboarding()
returns jsonb language sql security definer set search_path = '' as $$ select app.finish_onboarding_impl() $$;

alter function api.record_processing_agreement(text, date, text, text, integer, text) owner to app_owner;
alter function api.onboarding_status() owner to app_owner;
alter function api.set_onboarding_item(text, text) owner to app_owner;
alter function api.finish_onboarding() owner to app_owner;
revoke all on function api.record_processing_agreement(text, date, text, text, integer, text), api.onboarding_status(), api.set_onboarding_item(text, text), api.finish_onboarding()
  from public, anon, authenticated;
grant execute on function api.record_processing_agreement(text, date, text, text, integer, text), api.onboarding_status(), api.set_onboarding_item(text, text), api.finish_onboarding()
  to authenticated;
revoke all on function app.onboarding_guard(text), app.record_processing_agreement_impl(text, date, text, text, integer, text), app.onboarding_state(), app.onboarding_status_impl(),
  app.set_onboarding_item_impl(text, text), app.finish_onboarding_impl() from public;
grant execute on function app.onboarding_guard(text), app.record_processing_agreement_impl(text, date, text, text, integer, text), app.onboarding_state(), app.onboarding_status_impl(),
  app.set_onboarding_item_impl(text, text), app.finish_onboarding_impl() to app_owner;
