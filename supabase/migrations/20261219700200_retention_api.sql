-- R1-M12: the retention periods a college sets (blueprint 2.3 retention_policies, C-6).
--
-- The DPO sets, changes or blanks a period, with a second factor. A period under the one-year floor is refused here and, behind
-- it, by the table (constraint retention_floor), so no other path can store one either. A blank period switches its rule off.

create function api.list_retention_policies()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if app.mfa_ok() is not true or not app.can_wide('privacy.requests') then
    perform app.audit_denied('retention', case when app.mfa_ok() is not true then 'mfa_required' else 'not_permitted' end, 'retention_policies');
    return jsonb_build_object('granted', false, 'code', 'not_permitted');
  end if;
  return jsonb_build_object(
    'granted', true,
    'floor_days', app.erasure_floor_days(),
    'policies', coalesce((select jsonb_agg(jsonb_build_object('rule_key', p.rule_key, 'period_days', p.period_days) order by p.rule_key) from app.retention_policies p), '[]'::jsonb)
  );
end
$$;

create function api.set_retention_period(p_rule_key text, p_period_days integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n integer;
begin
  if app.mfa_ok() is not true or not app.can_wide('privacy.requests') then
    perform app.audit_denied('retention', case when app.mfa_ok() is not true then 'mfa_required' else 'not_permitted' end, 'retention_policies');
    return jsonb_build_object('saved', false, 'code', 'not_permitted');
  end if;
  if p_period_days is not null and p_period_days < app.erasure_floor_days() then
    return jsonb_build_object('saved', false, 'code', 'below_floor', 'floor_days', app.erasure_floor_days());
  end if;
  -- Under the caller's policy on retention_policies: the DPO may read the rows, and the change is made by the migration role.
  if not exists (select 1 from app.retention_policies where rule_key = p_rule_key) then
    return jsonb_build_object('saved', false, 'code', 'unknown_rule');
  end if;
  v_n := app.set_retention_period_impl(p_rule_key, p_period_days);
  return jsonb_build_object('saved', v_n = 1, 'code', 'ok', 'rule_key', p_rule_key);
end
$$;

-- The writer. Owned by the migration role, so no policy on the table is needed for an update: only this function changes a period,
-- and only after the checks above. The table's own constraint still refuses a period under the floor.
create function app.set_retention_period_impl(p_rule_key text, p_period_days integer)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n integer;
begin
  update app.retention_policies
     set period_days = p_period_days, updated_at = now(), updated_by = app.uid()
   where tenant_id = app.tenant_id() and rule_key = p_rule_key;
  get diagnostics v_n = row_count;
  return v_n;
end
$$;

alter function api.list_retention_policies() owner to app_owner;
alter function api.set_retention_period(text, integer) owner to app_owner;
revoke all on function app.set_retention_period_impl(text, integer) from public;
grant execute on function app.set_retention_period_impl(text, integer) to app_owner;
revoke all on function api.list_retention_policies(), api.set_retention_period(text, integer) from public, anon;
grant execute on function api.list_retention_policies(), api.set_retention_period(text, integer) to authenticated;
