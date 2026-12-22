-- R2-M2: what an erasure and a merge owe the application rows.

-- A restricted profile keeps no guardian contact, as app.restrict_family keeps none of its own (lead_contact). The test is
-- restricted_at going from null to a time, which only an approved erasure does. A freeze under 18 sets erasure_state with
-- frozen_at and no restricted_at: that profile keeps its contact, because a parent may still claim it.
create function app.clear_guardian_contact()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update app.guardians set phone_enc = null, email_enc = null, updated_at = now()
   where lead_id = new.id and tenant_id = new.tenant_id and (phone_enc is not null or email_enc is not null);
  return null;
end
$$;
revoke all on function app.clear_guardian_contact() from public;

create trigger clear_guardian_contact after update of restricted_at on app.leads
  for each row when (old.restricted_at is null and new.restricted_at is not null)
  execute function app.clear_guardian_contact();

-- A profile with an application is not merged away: what hangs off a duplicate stays on it, so its owner and the staff would
-- lose the application. The person can merge the other way round. The latest definition (20261219400400) with that one
-- check, after the access check so that only someone who may merge learns of the application.
create or replace function api.merge_leads(p_survivor uuid, p_duplicate uuid, p_choices jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a app.leads;
  b app.leads;
  c jsonb := coalesce(p_choices, '{}'::jsonb);
  v_taken text[] := '{}';
  k text;
begin
  if app.mfa_ok() is not true then
    perform app.audit_denied('merge', 'mfa_required', 'leads');
    return jsonb_build_object('merged', false, 'code', 'mfa_required');
  end if;
  if p_survivor is null or p_duplicate is null or p_survivor = p_duplicate then
    return jsonb_build_object('merged', false, 'code', 'bad_selection');
  end if;
  select * into a from app.leads x where x.id = least(p_survivor, p_duplicate) for update;
  select * into b from app.leads x where x.id = greatest(p_survivor, p_duplicate) for update;
  if a.id is null or b.id is null then
    perform app.audit_denied('merge', 'no_access', 'leads');
    return jsonb_build_object('merged', false, 'code', 'no_access');
  end if;
  -- a and b are in id order; put them back as survivor and duplicate.
  if a.id <> p_survivor then
    declare t app.leads := a; begin a := b; b := t; end;
  end if;
  if a.duplicate_of is not null or b.duplicate_of is not null or a.deleted_at is not null or b.deleted_at is not null then
    return jsonb_build_object('merged', false, 'code', 'already_merged');
  end if;
  -- A lead that others were merged into stays as it is. What was written under them reaches a survivor by one hop, and a second hop
  -- would leave it with the first survivor's team after the person moved to another. (The migration role counts them: the caller may
  -- not see all of them.) Merge the other way round, or leave them be.
  if cardinality(app.merged_ids(b.id)) > 0 then
    return jsonb_build_object('merged', false, 'code', 'has_merged');
  end if;
  if not (app.can('lead.merge', app.lead_row_scope(a.id, a.owner_id, a.team_id, a.stage, a.interested_programme_ids))
          and app.can('lead.merge', app.lead_row_scope(b.id, b.owner_id, b.team_id, b.stage, b.interested_programme_ids))
          and app.can('lead.edit', app.lead_row_scope(a.id, a.owner_id, a.team_id, a.stage, a.interested_programme_ids))) then
    perform app.audit_denied('merge', 'no_access', 'leads');
    return jsonb_build_object('merged', false, 'code', 'no_access');
  end if;

  -- Brothers and sisters share their parent's contact, so they look like one person twice. They are two people: no merge, and no undo to
  -- need.
  if app.same_family(a.id, b.id) then
    return jsonb_build_object('merged', false, 'code', 'siblings');
  end if;

  if exists (select 1 from app.applications x where x.lead_id = b.id and x.deleted_at is null) then
    return jsonb_build_object('merged', false, 'code', 'has_application');
  end if;

  foreach k in array array['first_name', 'last_name', 'state', 'city', 'source'] loop
    if c ->> k = 'duplicate' then v_taken := v_taken || k; end if;
  end loop;
  insert into app.interactions (tenant_id, lead_id, kind, detail, actor_id, created_by)
  values (app.tenant_id(), a.id, 'merge', jsonb_build_object('merged_lead', b.id, 'merged_ref', b.enquiry_ref, 'fields_taken', to_jsonb(v_taken)), app.uid(), app.uid());
  update app.leads set
    first_name = case when 'first_name' = any (v_taken) then b.first_name else first_name end,
    last_name = case when 'last_name' = any (v_taken) then b.last_name else last_name end,
    state = case when 'state' = any (v_taken) then b.state else state end,
    city = case when 'city' = any (v_taken) then b.city else city end,
    source = case when 'source' = any (v_taken) then b.source else source end,
    interested_programme_ids = (select coalesce(array_agg(distinct p order by p), '{}') from unnest(a.interested_programme_ids || b.interested_programme_ids) p),
    last_activity_at = now(), updated_at = now()
  where id = a.id;
  update app.leads set duplicate_of = a.id, merged_at = now(), merged_by = app.uid(), updated_at = now() where id = b.id;
  return jsonb_build_object('merged', true, 'survivor', a.id, 'duplicate', b.id);
end
$$;
