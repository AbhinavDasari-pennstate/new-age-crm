-- R1-M7 fix round: children of one parent are not duplicates of each other.
--
-- A parent starts each child with their own contact, so two children of one parent carry the same phone or email and R1-M8's duplicate
-- search pairs them. The pair is left out of the list, and a merge of it is refused (a merge has no undo). "Of one parent" means one account
-- holder owns both profiles. The two functions below are R1-M8's, unchanged except for that one condition each.

create function app.same_family(p_a uuid, p_b uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from app.account_profile_links x
    join app.account_profile_links y on y.account_holder_id = x.account_holder_id and y.tenant_id = x.tenant_id
    where x.lead_id = p_a and y.lead_id = p_b and x.owner and y.owner
  )
$$;
alter function app.same_family(uuid, uuid) owner to app_owner;
revoke all on function app.same_family(uuid, uuid) from public;
grant execute on function app.same_family(uuid, uuid) to app_owner;

create or replace function api.list_duplicate_pairs(p_limit integer default 100)
returns table (
  a_id uuid, a_name text, a_ref text, a_stage text, a_created_at timestamptz, a_owner_name text,
  b_id uuid, b_name text, b_ref text, b_stage text, b_created_at timestamptz, b_owner_name text,
  reasons text[], a_has_merged boolean, b_has_merged boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select a.id, btrim(coalesce(a.first_name, '') || ' ' || coalesce(a.last_name, '')), a.enquiry_ref, a.stage, a.created_at, app.staff_display_name(a.owner_id),
         b.id, btrim(coalesce(b.first_name, '') || ' ' || coalesce(b.last_name, '')), b.enquiry_ref, b.stage, b.created_at, app.staff_display_name(b.owner_id),
         array_remove(array[case when a.phone_bidx = b.phone_bidx then 'phone' end, case when a.email_bidx = b.email_bidx then 'email' end], null),
         cardinality(app.merged_ids(a.id)) > 0, cardinality(app.merged_ids(b.id)) > 0
  from app.leads a
  join app.leads b on b.tenant_id = a.tenant_id and a.id < b.id
    and ((a.phone_bidx is not null and a.phone_bidx = b.phone_bidx) or (a.email_bidx is not null and a.email_bidx = b.email_bidx))
  where a.duplicate_of is null and b.duplicate_of is null and a.deleted_at is null and b.deleted_at is null
    and not (b.id = any (a.not_duplicates)) and not (a.id = any (b.not_duplicates))
    and not app.same_family(a.id, b.id)
    and app.mfa_ok() is true
    and app.can('lead.merge', app.lead_row_scope(a.id, a.owner_id, a.team_id, a.stage, a.interested_programme_ids))
    and app.can('lead.merge', app.lead_row_scope(b.id, b.owner_id, b.team_id, b.stage, b.interested_programme_ids))
  order by greatest(a.created_at, b.created_at) desc, a.id, b.id
  limit least(greatest(coalesce(p_limit, 100), 0), 500)
$$;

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
