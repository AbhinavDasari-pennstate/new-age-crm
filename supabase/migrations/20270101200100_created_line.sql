-- R3-M3: marketing adds and imports leads, and holds no lead.edit. api.create_lead wrote the new lead's first timeline line
-- under the caller's own policies, which ask for lead.edit, so every lead a marketing person added or imported failed.
-- The one line is now written by a small helper owned by the migration role, like app.store_contact. The policy on the timeline
-- is not widened: nobody gains a read, and no other line can be written this way.

-- The `created` line of a lead. Only api.create_lead calls it, for the lead it has just made after checking lead.create, and no
-- client role can execute it. It writes that one kind and nothing the caller may choose but the source.
create function app.write_created_line(p_lead uuid, p_source text)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into app.interactions (tenant_id, lead_id, kind, detail, actor_id, created_by)
  values (app.tenant_id(), p_lead, 'created', jsonb_build_object('source', p_source), app.uid(), app.uid())
$$;
revoke all on function app.write_created_line(uuid, text) from public;
grant execute on function app.write_created_line(uuid, text) to app_owner;

-- api.create_lead as in 20261219200400, with that one insert replaced by the helper.
create or replace function api.create_lead(
  p_id uuid, p_first_name text, p_last_name text, p_dob date,
  p_phone_enc bytea, p_phone_bidx text, p_phone_masked text,
  p_email_enc bytea, p_email_bidx text, p_email_masked text,
  p_state text, p_city text, p_programme_ids uuid[], p_source text, p_assign_now boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid := coalesce(p_id, gen_random_uuid());
  v_ref text;
  v_stage text;
  v_owner uuid;
  v_team uuid;
  v_programmes uuid[];
  v_assigned boolean := false;
begin
  if app.uid() is null or not app.holds_perm('lead.create') then
    perform app.audit_denied('lead_create', 'not_permitted', 'leads');
    return jsonb_build_object('created', false, 'code', 'not_permitted');
  end if;
  if app.mfa_ok() is not true then
    perform app.audit_denied('lead_create', 'mfa_required', 'leads');
    return jsonb_build_object('created', false, 'code', 'mfa_required');
  end if;
  -- The adult path only (blueprint 7.0): under 18 or no date of birth stores nothing about the person.
  if p_dob is null or not app.is_adult(p_dob, null) then
    return jsonb_build_object('created', false, 'code', 'minor');
  end if;
  if p_phone_enc is null and p_email_enc is null then
    return jsonb_build_object('created', false, 'code', 'contact_required');
  end if;
  if nullif(btrim(p_first_name), '') is null then
    return jsonb_build_object('created', false, 'code', 'name_required');
  end if;

  select s.code into v_stage from app.stages s where s.active order by s.position limit 1;
  select coalesce(array_agg(p.id order by p.id), '{}') into v_programmes from app.programmes p where p.id = any (coalesce(p_programme_ids, '{}'));
  -- A counsellor's own walk-in is theirs. Anyone else's goes to the assignment rules.
  if app.holds_scope('lead.edit', 'O') and not app.holds_scope('lead.edit', 'A') then
    v_owner := app.uid();
    v_team := (select o.team_id from app.assignable_owner(v_owner) o);
  end if;

  -- The reference comes from the one counter every creation path shares (the trigger leads_enquiry_ref, R1-M6): the column is left out.
  insert into app.leads (id, tenant_id, first_name, last_name, state, city, interested_programme_ids, source, stage, owner_id, team_id, dob_declared, marketing_blocked, created_by)
  values (v_id, app.tenant_id(), btrim(p_first_name), nullif(btrim(p_last_name), ''), nullif(btrim(p_state), ''), nullif(btrim(p_city), ''),
          v_programmes, coalesce(nullif(btrim(p_source), ''), 'staff'), coalesce(v_stage, 'new'), v_owner, v_team, p_dob, true, app.uid())
  returning enquiry_ref into v_ref;
  perform app.store_contact(v_id, p_phone_enc, p_phone_bidx, p_phone_masked, p_email_enc, p_email_bidx, p_email_masked);
  perform app.write_created_line(v_id, coalesce(nullif(btrim(p_source), ''), 'staff'));

  if v_owner is null and coalesce(p_assign_now, true) then
    perform app.assign_unassigned(array[v_id], 1);
  end if;
  select l.owner_id is not null into v_assigned from app.leads l where l.id = v_id;
  return jsonb_build_object('created', true, 'id', v_id, 'enquiry_ref', v_ref, 'assigned', coalesce(v_assigned, false));
end
$$;
