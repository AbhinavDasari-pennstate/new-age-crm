-- R2-M5: api.save_stage, its latest definition, keeping the two queue statuses out of the lead stages.

create or replace function api.save_stage(p_id uuid, p_code text, p_name_en text, p_name_hi text, p_position integer, p_kind text, p_sub_reasons jsonb, p_active boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  e jsonb;
begin
  if app.mfa_ok() is not true or not app.can_wide('setup.manage') then
    perform app.audit_denied('setup', case when app.mfa_ok() is not true then 'mfa_required' else 'not_permitted' end, 'stages');
    return jsonb_build_object('saved', false, 'code', 'not_permitted');
  end if;
  for e in select * from jsonb_array_elements(coalesce(p_sub_reasons, '[]'::jsonb)) loop
    if jsonb_typeof(e) <> 'object' or coalesce(e ->> 'code', '') !~ '^[a-z][a-z0-9_]{0,30}$' or coalesce(e ->> 'name_en', '') = '' or coalesce(e ->> 'name_hi', '') = '' then
      return jsonb_build_object('saved', false, 'code', 'bad_sub_reason');
    end if;
  end loop;
  -- The statuses a scrutiny officer's queue holds (app.staff_queue). A lead stage with such a code would put the enquiries in it
  -- into that queue. A stage made before this is left as it is.
  if p_id is null and p_code in ('fee_paid', 'under_scrutiny') then
    return jsonb_build_object('saved', false, 'code', 'reserved_code');
  end if;
  if p_id is null then
    insert into app.stages (tenant_id, code, name_en, name_hi, position, kind, sub_reasons, active, created_by)
    values (app.tenant_id(), p_code, btrim(p_name_en), btrim(p_name_hi), p_position, p_kind, coalesce(p_sub_reasons, '[]'::jsonb), coalesce(p_active, true), app.uid())
    returning id into v_id;
  else
    -- The code never changes: leads hold it.
    update app.stages set name_en = btrim(p_name_en), name_hi = btrim(p_name_hi), position = p_position, kind = p_kind,
           sub_reasons = coalesce(p_sub_reasons, '[]'::jsonb), active = coalesce(p_active, true), updated_at = now()
    where id = p_id returning id into v_id;
    if v_id is null then
      return jsonb_build_object('saved', false, 'code', 'not_found');
    end if;
  end if;
  return jsonb_build_object('saved', true, 'id', v_id);
end
$$;
