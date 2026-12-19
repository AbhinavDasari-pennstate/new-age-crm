-- R1-M8: what staff do to a lead (blueprint 7.6 to 7.9): add it, change it, log work on it, schedule follow-ups, move its stage,
-- assign it, merge duplicates, save a view, read its contact.
--
-- Same rules as the rest of `api`: security definer, owned by app_owner, so every statement runs under the caller's policies,
-- and a refusal is returned after its access_denied row is written (a raise would roll that row back). An api function never
-- names lead_contact: the one place contact ciphertext is written is app.store_contact below, and the one place it is read
-- by anyone but a revealer is app.read_contact (the pgTAP guards in access_denied.test.sql and mfa_gate.test.sql read the source).

-- Does the caller hold `p_perm` with exactly scope `p_scope` on at least one active membership? (A counsellor role holds lead.edit at O.)
create function app.holds_scope(p_perm text, p_scope text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from app.staff_users su
    join app.memberships m on m.staff_user_id = su.id and m.tenant_id = su.tenant_id
    join app.role_permissions rp on rp.role_id = m.role_id
    join app.permissions p on p.id = rp.permission_id
    where su.id = app.uid() and su.status = 'active' and su.deleted_at is null and su.tenant_id = app.tenant_id()
      and p.code = p_perm and rp.scope = p_scope and not rp.limited
      and m.revoked_at is null and m.valid_from <= now() and (m.valid_to is null or m.valid_to > now())
  )
$$;

-- Is p_id an active member of this college who can own leads (a counsellor role)? Returns the team of that membership.
create function app.assignable_owner(p_id uuid)
returns table (team_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select m.team_id
  from app.staff_users su
  join app.memberships m on m.staff_user_id = su.id and m.tenant_id = su.tenant_id
  join app.role_permissions rp on rp.role_id = m.role_id
  join app.permissions p on p.id = rp.permission_id and p.code = 'lead.read'
  where su.id = p_id and su.tenant_id = app.tenant_id() and su.status = 'active' and su.deleted_at is null
    and rp.scope = 'O' and not rp.limited
    and m.revoked_at is null and m.valid_from <= now() and (m.valid_to is null or m.valid_to > now())
  order by m.team_id nulls last, m.id
  limit 1
$$;

-- Is p_id an active member of this college? (A follow-up can go to anyone on staff.) The migration role reads staff on the caller's
-- behalf: a team leader may not read staff_users, but may hand a follow-up to a colleague.
create function app.is_active_staff(p_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.is_staff() and exists (
    select 1 from app.staff_users su
    where su.id = p_id and su.tenant_id = app.tenant_id() and su.status = 'active' and su.deleted_at is null
  )
$$;

-- How many people the assignment rules can hand a team's leads to. The migration role reads staff on the caller's behalf: the count
-- is all a setup page shows.
create function app.team_assignee_count(p_team uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(distinct su.id)::integer
  from app.staff_users su
  join app.memberships m on m.staff_user_id = su.id and m.tenant_id = su.tenant_id
  join app.role_permissions rp on rp.role_id = m.role_id
  join app.permissions p on p.id = rp.permission_id and p.code = 'lead.read'
  where su.tenant_id = app.tenant_id() and su.status = 'active' and su.deleted_at is null and m.team_id = p_team
    and rp.scope = 'O' and not rp.limited and m.revoked_at is null and m.valid_from <= now() and (m.valid_to is null or m.valid_to > now())
    and app.is_staff()
$$;

-- ---- contact: the only writer of contact ciphertext ---------------------------------------------------------------------
-- The application encrypts the value, indexes it blind and masks it (protectContact in packages/core/src/crypto) and hands over the
-- three parts of each field together. The database cannot check that they belong together (it never sees the value); it checks that
-- they arrive together and that the masked copy has a masked shape (a table constraint, 20261219200100). Owned by the migration
-- role, so a person who may edit a lead but not read its contact (the administrator) can still replace it. Only the two api
-- functions below call it, each after its own check of lead.create or lead.edit on this very lead: no client role can execute it.
create function app.store_contact(
  p_lead uuid,
  p_phone_enc bytea, p_phone_bidx text, p_phone_masked text,
  p_email_enc bytea, p_email_bidx text, p_email_masked text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (p_phone_enc is null) <> (p_phone_bidx is null) or (p_phone_enc is null) <> (p_phone_masked is null)
     or (p_email_enc is null) <> (p_email_bidx is null) or (p_email_enc is null) <> (p_email_masked is null) then
    raise exception 'contact parts arrive together' using errcode = '22023';
  end if;
  if p_phone_enc is null and p_email_enc is null then
    return;
  end if;
  insert into app.lead_contact (lead_id, tenant_id, phone_enc, email_enc, created_by)
  values (p_lead, app.tenant_id(), p_phone_enc, p_email_enc, app.uid())
  on conflict (lead_id) do update
    set phone_enc = coalesce(excluded.phone_enc, app.lead_contact.phone_enc),
        email_enc = coalesce(excluded.email_enc, app.lead_contact.email_enc),
        updated_at = now();
  update app.leads l
  set phone_bidx = coalesce(p_phone_bidx, l.phone_bidx), phone_masked = coalesce(p_phone_masked, l.phone_masked),
      email_bidx = coalesce(p_email_bidx, l.email_bidx), email_masked = coalesce(p_email_masked, l.email_masked),
      updated_at = now()
  where l.id = p_lead;
end
$$;

-- ---- contact: the everyday read -------------------------------------------------------------------------------------------
-- A counsellor on their own lead, a team leader on the team's, a tele-caller on a queue lead (phone only, blueprint 4.4) hold
-- pii.contact.full and need the number without a reason. Same shape as app.reveal: ciphertext only, the application decrypts,
-- and every read writes a privileged_read row, so the log still shows each full-contact read. Owned by the migration role
-- (it must read lead_contact for a tele-caller, whose grant is limited and so opens no row through the policy), so it
-- checks the scope itself.
create function app.read_contact(p_field text, p_lead uuid)
returns table (granted boolean, code text, ciphertext bytea)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_col text := case p_field when 'phone' then 'phone_enc' when 'email' then 'email_enc' when 'alt_phone' then 'alt_phone_enc' end;
  v_scope jsonb;
  v_value bytea;
begin
  if v_col is null then
    perform app.audit_denied('contact_read', 'unknown_field');
    return query select false, 'unknown_field'::text, null::bytea;
    return;
  end if;
  if app.uid() is null or not app.is_staff() then
    perform app.audit_denied('contact_read', 'not_permitted', 'lead_contact', p_lead::text, array[v_col]);
    return query select false, 'not_permitted'::text, null::bytea;
    return;
  end if;
  if app.mfa_ok() is not true then
    perform app.audit_denied('contact_read', 'mfa_required', 'lead_contact', p_lead::text, array[v_col]);
    return query select false, 'mfa_required'::text, null::bytea;
    return;
  end if;
  -- A lead that was merged into another is read as its survivor is: the person is the survivor's owner's now, and the former owner,
  -- who no longer has them, may not read the contact by the old lead's address. For any other lead this is the lead's own scope.
  v_scope := app.history_scope(p_lead);
  -- Out of scope and nonexistent get the same answer. The grant may be limited (a tele-caller's is, to the phone number).
  if not app.can('pii.contact.full', v_scope, true) then
    perform app.audit_denied('contact_read', 'no_access', 'lead_contact', p_lead::text, array[v_col]);
    return query select false, 'no_access'::text, null::bytea;
    return;
  end if;
  if p_field <> 'phone' and not app.can('pii.contact.full', v_scope) then
    perform app.audit_denied('contact_read', 'not_permitted', 'lead_contact', p_lead::text, array[v_col]);
    return query select false, 'not_permitted'::text, null::bytea;
    return;
  end if;
  execute format('select %I from app.lead_contact where lead_id = $1 and tenant_id = $2', v_col) into v_value using p_lead, app.tenant_id();
  if v_value is null then
    return query select false, 'no_value'::text, null::bytea;
    return;
  end if;
  perform app.audit_event('privileged_read', 'lead_contact', p_lead::text, array[v_col], null, jsonb_build_object('kind', 'contact_read', 'field', p_field));
  return query select true, 'ok'::text, v_value;
end
$$;

create function api.read_contact(p_field text, p_lead_id uuid)
returns table (granted boolean, code text, ciphertext bytea)
language sql
security definer
set search_path = ''
as $$
  select r.granted, r.code, r.ciphertext from app.read_contact(p_field, p_lead_id) r
$$;

-- ---- assignment ----------------------------------------------------------------------------------------------------------
-- Round robin by team and programme. The first active rule (lowest priority) whose programmes match takes the enquiry, and the
-- team's counsellors take turns in id order, the turn counted on the rule so a restart does not reset it. One run serialises
-- on a lock, so parallel enquiries cannot hand two people the same turn, and one run assigns every unassigned lead it finds
-- (up to p_limit), which is the "one job cycle" of the roadmap. It runs as the migration role: the job is the system, not the
-- person who happened to trigger it, and leads_guard lets it through (app.assigning).
create function app.assign_unassigned(p_ids uuid[] default null, p_limit integer default 5000)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_members uuid[];
  v_n integer;
  v_done integer;
  v_total integer := 0;
begin
  perform pg_advisory_xact_lock(hashtextextended('newage.assign', 0));
  perform set_config('app.assigning', 'on', true);
  for r in
    select ar.* from app.assignment_rules ar
    where ar.tenant_id = app.tenant_id() and ar.active
    order by ar.priority, ar.created_at, ar.id
  loop
    exit when v_total >= p_limit;
    select coalesce(array_agg(x.id order by x.id), '{}') into v_members
    from (
      select distinct su.id
      from app.staff_users su
      join app.memberships m on m.staff_user_id = su.id and m.tenant_id = su.tenant_id
      join app.role_permissions rp on rp.role_id = m.role_id
      join app.permissions p on p.id = rp.permission_id and p.code = 'lead.read'
      where su.tenant_id = r.tenant_id and su.status = 'active' and su.deleted_at is null
        and m.team_id = r.team_id and rp.scope = 'O' and not rp.limited
        and m.revoked_at is null and m.valid_from <= now() and (m.valid_to is null or m.valid_to > now())
    ) x;
    v_n := cardinality(v_members);
    continue when v_n = 0;
    with c as (
      select l.id, row_number() over (order by l.created_at, l.id) as rn
      from app.leads l
      where l.tenant_id = r.tenant_id and l.owner_id is null and l.deleted_at is null and l.duplicate_of is null
        and (p_ids is null or l.id = any (p_ids))
        and (cardinality(r.programme_ids) = 0 or r.programme_ids && l.interested_programme_ids)
      order by l.created_at, l.id
      limit p_limit - v_total
    ), u as (
      update app.leads l
      set owner_id = v_members[1 + ((r.next_index + c.rn - 1) % v_n)::integer], team_id = r.team_id, updated_at = now()
      from c
      where l.id = c.id and l.owner_id is null
      returning l.id, l.tenant_id, l.owner_id
    ), i as (
      insert into app.interactions (tenant_id, lead_id, kind, detail, actor_kind)
      select u.tenant_id, u.id, 'assignment', jsonb_build_object('to', u.owner_id, 'rule', r.id), 'system' from u
    )
    select count(*)::integer into v_done from u;
    if v_done > 0 then
      update app.assignment_rules set next_index = next_index + v_done, updated_at = now() where id = r.id;
      v_total := v_total + v_done;
    end if;
  end loop;
  perform set_config('app.assigning', 'off', true);
  return v_total;
end
$$;

-- The job's entry point: the service key only. Returns how many leads it assigned. With a list of ids it looks at those leads only
-- (a worker that has just loaded a batch, and the integration test, which must not touch anyone else's rows).
create function api.svc_run_assignment(p_limit integer default 5000, p_lead_ids uuid[] default null)
returns integer
language sql
security definer
set search_path = ''
as $$
  select app.assign_unassigned(p_lead_ids, least(greatest(coalesce(p_limit, 5000), 1), 20000))
$$;

-- ---- leads ----------------------------------------------------------------------------------------------------------------

-- Add a lead (walk-in, call). The date of birth comes first (blueprint 7.0): a minor, or no date, stores nothing and gives the
-- parent-start link, which the application shows; this function returns code 'minor' and has written no row by then.
-- The application generates p_id and binds it into the ciphertext, so it exists before the row does.
create function api.create_lead(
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
  insert into app.interactions (tenant_id, lead_id, kind, detail, actor_id, created_by)
  values (app.tenant_id(), v_id, 'created', jsonb_build_object('source', coalesce(nullif(btrim(p_source), ''), 'staff')), app.uid(), app.uid());

  if v_owner is null and coalesce(p_assign_now, true) then
    perform app.assign_unassigned(array[v_id], 1);
  end if;
  select l.owner_id is not null into v_assigned from app.leads l where l.id = v_id;
  return jsonb_build_object('created', true, 'id', v_id, 'enquiry_ref', v_ref, 'assigned', coalesce(v_assigned, false));
end
$$;

-- Change what a person typed wrong: name, place, programmes, source. Contact goes through update_lead_contact.
create function api.update_lead(p_id uuid, p_fields jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  f jsonb := coalesce(p_fields, '{}'::jsonb);
  v_n integer;
  v_programmes uuid[];
begin
  if app.mfa_ok() is not true then
    perform app.audit_denied('lead_edit', 'mfa_required', 'leads', p_id::text);
    return jsonb_build_object('updated', false, 'code', 'mfa_required');
  end if;
  if f ? 'programme_ids' then
    select coalesce(array_agg(p.id order by p.id), '{}') into v_programmes
    from app.programmes p where p.id in (select (jsonb_array_elements_text(f -> 'programme_ids'))::uuid);
  end if;
  update app.leads l set
    first_name = case when f ? 'first_name' then nullif(btrim(f ->> 'first_name'), '') else l.first_name end,
    last_name = case when f ? 'last_name' then nullif(btrim(f ->> 'last_name'), '') else l.last_name end,
    state = case when f ? 'state' then nullif(btrim(f ->> 'state'), '') else l.state end,
    city = case when f ? 'city' then nullif(btrim(f ->> 'city'), '') else l.city end,
    source = case when f ? 'source' then nullif(btrim(f ->> 'source'), '') else l.source end,
    interested_programme_ids = case when f ? 'programme_ids' then v_programmes else l.interested_programme_ids end,
    updated_at = now()
  where l.id = p_id and l.deleted_at is null and l.duplicate_of is null and app.can('lead.edit', app.lead_row_scope(l.id, l.owner_id, l.team_id, l.stage, l.interested_programme_ids));
  get diagnostics v_n = row_count;
  if v_n = 0 then
    perform app.audit_denied('lead_edit', 'no_access', 'leads', p_id::text);
    return jsonb_build_object('updated', false, 'code', 'no_access');
  end if;
  return jsonb_build_object('updated', true);
end
$$;

-- A new phone or email for a lead. The three parts of a field come from protectContact; send a field's parts or none of them.
create function api.update_lead_contact(
  p_id uuid, p_phone_enc bytea, p_phone_bidx text, p_phone_masked text, p_email_enc bytea, p_email_bidx text, p_email_masked text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if app.mfa_ok() is not true then
    perform app.audit_denied('contact_edit', 'mfa_required', 'leads', p_id::text);
    return jsonb_build_object('updated', false, 'code', 'mfa_required');
  end if;
  if not exists (select 1 from app.leads l where l.id = p_id and l.deleted_at is null and l.duplicate_of is null
                 and app.can('lead.edit', app.lead_row_scope(l.id, l.owner_id, l.team_id, l.stage, l.interested_programme_ids))) then
    perform app.audit_denied('contact_edit', 'no_access', 'leads', p_id::text);
    return jsonb_build_object('updated', false, 'code', 'no_access');
  end if;
  if p_phone_enc is null and p_email_enc is null then
    return jsonb_build_object('updated', false, 'code', 'nothing_to_change');
  end if;
  perform app.store_contact(p_id, p_phone_enc, p_phone_bidx, p_phone_masked, p_email_enc, p_email_bidx, p_email_masked);
  return jsonb_build_object('updated', true);
end
$$;

-- ---- work on a lead -------------------------------------------------------------------------------------------------------

-- A call, message, visit or note. A note's text (and a call's remark) is ciphertext from the application.
create function api.log_interaction(p_lead_id uuid, p_kind text, p_direction text, p_outcome text, p_duration_seconds integer, p_body_enc bytea)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_kind is null or p_kind not in ('call', 'whatsapp', 'sms', 'email', 'visit', 'note') then
    return jsonb_build_object('logged', false, 'code', 'bad_kind');
  end if;
  if app.mfa_ok() is not true then
    perform app.audit_denied('interaction', 'mfa_required', 'interactions', p_lead_id::text);
    return jsonb_build_object('logged', false, 'code', 'mfa_required');
  end if;
  if not exists (select 1 from app.leads l where l.id = p_lead_id and l.deleted_at is null and l.duplicate_of is null
                 and app.can('lead.edit', app.lead_row_scope(l.id, l.owner_id, l.team_id, l.stage, l.interested_programme_ids))) then
    perform app.audit_denied('interaction', 'no_access', 'interactions', p_lead_id::text);
    return jsonb_build_object('logged', false, 'code', 'no_access');
  end if;
  insert into app.interactions (tenant_id, lead_id, kind, direction, outcome, duration_seconds, body_enc, actor_id, created_by)
  values (app.tenant_id(), p_lead_id, p_kind, case when p_kind = 'note' then null else p_direction end, p_outcome, p_duration_seconds, p_body_enc, app.uid(), app.uid())
  returning id into v_id;
  update app.leads set last_activity_at = now(), updated_at = now() where id = p_lead_id;
  return jsonb_build_object('logged', true, 'id', v_id);
end
$$;

create function api.schedule_follow_up(p_lead_id uuid, p_due_at timestamptz, p_note_enc bytea, p_assignee_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  l app.leads;
  v_assignee uuid;
  v_id uuid;
begin
  if app.mfa_ok() is not true then
    perform app.audit_denied('follow_up', 'mfa_required', 'tasks', p_lead_id::text);
    return jsonb_build_object('scheduled', false, 'code', 'mfa_required');
  end if;
  select * into l from app.leads x where x.id = p_lead_id and x.deleted_at is null and x.duplicate_of is null
    and app.can('lead.edit', app.lead_row_scope(x.id, x.owner_id, x.team_id, x.stage, x.interested_programme_ids));
  if not found then
    perform app.audit_denied('follow_up', 'no_access', 'tasks', p_lead_id::text);
    return jsonb_build_object('scheduled', false, 'code', 'no_access');
  end if;
  if p_due_at is null or p_due_at < now() - interval '5 minutes' or p_due_at > now() + interval '2 years' then
    return jsonb_build_object('scheduled', false, 'code', 'bad_due');
  end if;
  v_assignee := coalesce(p_assignee_id, l.owner_id, app.uid());
  if not app.is_active_staff(v_assignee) then
    return jsonb_build_object('scheduled', false, 'code', 'bad_assignee');
  end if;
  insert into app.tasks (tenant_id, lead_id, due_at, assignee_id, note_enc, created_by)
  values (app.tenant_id(), p_lead_id, p_due_at, v_assignee, p_note_enc, app.uid())
  returning id into v_id;
  insert into app.interactions (tenant_id, lead_id, kind, detail, actor_id, created_by)
  values (app.tenant_id(), p_lead_id, 'follow_up', jsonb_build_object('task_id', v_id, 'due_at', p_due_at, 'state', 'scheduled'), app.uid(), app.uid());
  update app.leads set last_activity_at = now(), updated_at = now() where id = p_lead_id;
  return jsonb_build_object('scheduled', true, 'id', v_id);
end
$$;

-- Done, or moved to another time. Both leave a line on the timeline of the lead the task belongs to.
create function api.update_follow_up(p_task_id uuid, p_action text, p_due_at timestamptz default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  t app.tasks;
begin
  if app.mfa_ok() is not true then
    perform app.audit_denied('follow_up', 'mfa_required', 'tasks', p_task_id::text);
    return jsonb_build_object('updated', false, 'code', 'mfa_required');
  end if;
  if p_action not in ('done', 'reschedule') then
    return jsonb_build_object('updated', false, 'code', 'bad_action');
  end if;
  select * into t from app.tasks x where x.id = p_task_id and x.status = 'open';
  if not found then
    perform app.audit_denied('follow_up', 'no_access', 'tasks', p_task_id::text);
    return jsonb_build_object('updated', false, 'code', 'no_access');
  end if;
  if p_action = 'reschedule' then
    if p_due_at is null or p_due_at < now() - interval '5 minutes' or p_due_at > now() + interval '2 years' then
      return jsonb_build_object('updated', false, 'code', 'bad_due');
    end if;
    update app.tasks set due_at = p_due_at, updated_at = now() where id = t.id;
  else
    update app.tasks set status = 'done', completed_at = now(), updated_at = now() where id = t.id;
  end if;
  insert into app.interactions (tenant_id, lead_id, kind, detail, actor_id, created_by)
  values (app.tenant_id(), t.lead_id, 'follow_up', jsonb_build_object('task_id', t.id, 'state', case p_action when 'done' then 'done' else 'rescheduled' end, 'due_at', coalesce(p_due_at, t.due_at)), app.uid(), app.uid());
  update app.leads set last_activity_at = now(), updated_at = now() where id = t.lead_id;
  return jsonb_build_object('updated', true);
end
$$;

-- Sets the stage of one lead. It belongs to the migration role because an update that names its row by id must also pass the
-- caller's SELECT policy on the NEW row (PostgreSQL applies the read policy to both sides of an update that reads a column), and a
-- tele-caller who works a lead out of their queue no longer sees it: the stage change would be refused after the fact. The
-- function checks what the policy would (lead.edit on the lead as it was, and a second factor) before it writes.
create function app.set_lead_stage(p_id uuid, p_stage text, p_sub_reason text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  l app.leads;
begin
  select * into l from app.leads x where x.id = p_id and x.tenant_id = app.tenant_id() and x.deleted_at is null and x.duplicate_of is null for update;
  if not found or app.mfa_ok() is not true
     or not app.can('lead.edit', app.lead_row_scope(l.id, l.owner_id, l.team_id, l.stage, l.interested_programme_ids)) then
    return false;
  end if;
  update app.leads set stage = p_stage, sub_reason = p_sub_reason, last_activity_at = now(), updated_at = now() where id = p_id;
  return true;
end
$$;

-- Move leads to a stage, with a sub-reason when the stage has any. More than one lead is a bulk change and needs lead.bulk. The
-- timeline line is written before the stage moves, so a tele-caller who works a lead out of their queue can still log the move.
create function api.change_stage(p_lead_ids uuid[], p_stage text, p_sub_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s app.stages;
  l app.leads;
  v_ids uuid[] := (select coalesce(array_agg(distinct x), '{}') from unnest(coalesce(p_lead_ids, '{}')) x);
  v_sub text := nullif(btrim(p_sub_reason), '');
  v_changed integer := 0;
begin
  if cardinality(v_ids) = 0 or cardinality(v_ids) > 500 then
    return jsonb_build_object('changed', 0, 'code', 'bad_selection');
  end if;
  if app.mfa_ok() is not true then
    perform app.audit_denied('stage_change', 'mfa_required', 'leads');
    return jsonb_build_object('changed', 0, 'code', 'mfa_required');
  end if;
  if cardinality(v_ids) > 1 and not app.holds_perm('lead.bulk') then
    perform app.audit_denied('stage_change', 'bulk_not_permitted', 'leads');
    return jsonb_build_object('changed', 0, 'code', 'bulk_not_permitted');
  end if;
  select * into s from app.stages x where x.code = p_stage and x.active;
  if not found then
    return jsonb_build_object('changed', 0, 'code', 'unknown_stage');
  end if;
  if jsonb_array_length(s.sub_reasons) > 0 then
    if v_sub is null or not exists (select 1 from jsonb_array_elements(s.sub_reasons) e where e ->> 'code' = v_sub) then
      return jsonb_build_object('changed', 0, 'code', 'sub_reason_required');
    end if;
  else
    v_sub := null;
  end if;
  for l in
    select x.* from app.leads x where x.id = any (v_ids) and x.deleted_at is null and x.duplicate_of is null order by x.id
  loop
    continue when not app.can('lead.edit', app.lead_row_scope(l.id, l.owner_id, l.team_id, l.stage, l.interested_programme_ids));
    insert into app.interactions (tenant_id, lead_id, kind, detail, actor_id, created_by)
    values (app.tenant_id(), l.id, 'stage_change', jsonb_build_object('from', l.stage, 'to', s.code, 'sub_reason', v_sub), app.uid(), app.uid());
    -- A lead that leaves the pipeline takes its open follow-ups with it, and those of the leads merged into it (a merged lead's tasks
    -- belong to the survivor's history). Left open they would turn overdue for ever, and the only way out would be Mark done, which
    -- counts as on time. They are cancelled, so the on-time figure is not touched. This runs before the stage moves, while the lead is
    -- still in the caller's scope: a tele-caller's grant is a queue of stages, and a closed stage is not in it, so after the move the
    -- policy on tasks would no longer let them update. If the move is refused below, the exception rolls the cancel back with it.
    if s.kind = 'closed' then
      update app.tasks set status = 'cancelled', updated_at = now()
      where (lead_id = l.id or lead_id = any (app.merged_ids(l.id))) and status = 'open';
    end if;
    if app.set_lead_stage(l.id, s.code, v_sub) then
      v_changed := v_changed + 1;
    else
      raise exception 'stage change refused after its timeline line was written' using errcode = '42501';
    end if;
  end loop;
  if v_changed = 0 then
    perform app.audit_denied('stage_change', 'no_access', 'leads');
    return jsonb_build_object('changed', 0, 'code', 'no_access');
  end if;
  return jsonb_build_object('changed', v_changed, 'skipped', cardinality(v_ids) - v_changed);
end
$$;

-- Give leads to a counsellor. The lead takes the team of the counsellor's membership. leads_guard checks lead.assign on the lead
-- as it was and as it will be, so a team leader cannot hand a lead to another team.
create function api.assign_leads(p_lead_ids uuid[], p_owner_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  l app.leads;
  v_ids uuid[] := (select coalesce(array_agg(distinct x), '{}') from unnest(coalesce(p_lead_ids, '{}')) x);
  v_team uuid;
  v_changed integer := 0;
begin
  if cardinality(v_ids) = 0 or cardinality(v_ids) > 500 then
    return jsonb_build_object('assigned', 0, 'code', 'bad_selection');
  end if;
  if app.mfa_ok() is not true then
    perform app.audit_denied('assign', 'mfa_required', 'leads');
    return jsonb_build_object('assigned', 0, 'code', 'mfa_required');
  end if;
  if not app.holds_perm('lead.assign') or (cardinality(v_ids) > 1 and not app.holds_perm('lead.bulk')) then
    perform app.audit_denied('assign', 'not_permitted', 'leads');
    return jsonb_build_object('assigned', 0, 'code', 'not_permitted');
  end if;
  if not exists (select 1 from app.assignable_owner(p_owner_id)) then
    return jsonb_build_object('assigned', 0, 'code', 'bad_owner');
  end if;
  select o.team_id into v_team from app.assignable_owner(p_owner_id) o;
  for l in select x.* from app.leads x where x.id = any (v_ids) and x.deleted_at is null and x.duplicate_of is null order by x.id for update
  loop
    continue when l.owner_id is not distinct from p_owner_id;
    continue when not (
      app.can('lead.assign', app.lead_row_scope(l.id, l.owner_id, l.team_id, l.stage, l.interested_programme_ids))
      and app.can('lead.assign', app.lead_row_scope_moved(l.id, p_owner_id, coalesce(v_team, l.team_id), l.stage, l.interested_programme_ids))
    );
    insert into app.interactions (tenant_id, lead_id, kind, detail, actor_id, created_by)
    values (app.tenant_id(), l.id, 'assignment', jsonb_build_object('from', l.owner_id, 'to', p_owner_id), app.uid(), app.uid());
    update app.leads set owner_id = p_owner_id, team_id = coalesce(v_team, l.team_id), updated_at = now() where id = l.id;
    v_changed := v_changed + 1;
  end loop;
  if v_changed = 0 then
    perform app.audit_denied('assign', 'no_access', 'leads');
    return jsonb_build_object('assigned', 0, 'code', 'no_access');
  end if;
  return jsonb_build_object('assigned', v_changed);
end
$$;

-- ---- duplicates -----------------------------------------------------------------------------------------------------------

-- Pairs of live leads with the same phone or the same email, by blind index (exact match on the normalised value, so every
-- spelling of one number is one index). Only pairs the caller may merge, and not pairs someone said are different people.
create function api.list_duplicate_pairs(p_limit integer default 100)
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
    and app.mfa_ok() is true
    and app.can('lead.merge', app.lead_row_scope(a.id, a.owner_id, a.team_id, a.stage, a.interested_programme_ids))
    and app.can('lead.merge', app.lead_row_scope(b.id, b.owner_id, b.team_id, b.stage, b.interested_programme_ids))
  order by greatest(a.created_at, b.created_at) desc, a.id, b.id
  limit least(greatest(coalesce(p_limit, 100), 0), 500)
$$;

-- Open pairs and merges this week. Nothing merges by itself in R1, so there is no figure for it.
create function api.duplicate_summary()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'open_pairs', (select count(*) from api.list_duplicate_pairs(500)),
    'merged_this_week', (select count(*) from app.leads l where l.duplicate_of is not null and l.merged_at >= date_trunc('week', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata')
  )
$$;

-- Merge p_duplicate into p_survivor. p_choices says, per field (first_name, last_name, state, city, source), whether to keep the
-- survivor's value ('survivor', the default) or take the duplicate's ('duplicate'). Programme interest is the union. The survivor
-- keeps its contact, owner and stage. The duplicate keeps its own row, its history and its contact (they stay for audit and
-- erasure) and leaves every list and count (duplicate_of is set); the survivor's timeline shows its history.
create function api.merge_leads(p_survivor uuid, p_duplicate uuid, p_choices jsonb default '{}'::jsonb)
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

create function api.dismiss_duplicate(p_a uuid, p_b uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a app.leads;
  b app.leads;
begin
  if app.mfa_ok() is not true then
    perform app.audit_denied('merge', 'mfa_required', 'leads');
    return jsonb_build_object('dismissed', false, 'code', 'mfa_required');
  end if;
  if p_a is null or p_b is null or p_a = p_b then
    return jsonb_build_object('dismissed', false, 'code', 'bad_selection');
  end if;
  select * into a from app.leads x where x.id = least(p_a, p_b) for update;
  select * into b from app.leads x where x.id = greatest(p_a, p_b) for update;
  if a.id is null or b.id is null
     or not (app.can('lead.merge', app.lead_row_scope(a.id, a.owner_id, a.team_id, a.stage, a.interested_programme_ids))
             and app.can('lead.merge', app.lead_row_scope(b.id, b.owner_id, b.team_id, b.stage, b.interested_programme_ids))) then
    perform app.audit_denied('merge', 'no_access', 'leads');
    return jsonb_build_object('dismissed', false, 'code', 'no_access');
  end if;
  update app.leads set not_duplicates = array(select distinct u from unnest(not_duplicates || b.id) u), updated_at = now() where id = a.id;
  update app.leads set not_duplicates = array(select distinct u from unnest(not_duplicates || a.id) u), updated_at = now() where id = b.id;
  return jsonb_build_object('dismissed', true);
end
$$;

-- ---- saved views ----------------------------------------------------------------------------------------------------------

create function api.save_view(p_name text, p_filters jsonb, p_share boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_team uuid;
  v_id uuid;
begin
  if nullif(btrim(p_name), '') is null or jsonb_typeof(coalesce(p_filters, '{}'::jsonb)) <> 'object' then
    return jsonb_build_object('saved', false, 'code', 'bad_input');
  end if;
  if coalesce(p_share, false) then
    select t into v_team from unnest(app.my_teams()) t order by t limit 1;
    if v_team is null then
      return jsonb_build_object('saved', false, 'code', 'no_team');
    end if;
  end if;
  insert into app.saved_views (tenant_id, owner_id, team_id, name, filters, created_by)
  values (app.tenant_id(), app.uid(), v_team, left(btrim(p_name), 60), coalesce(p_filters, '{}'::jsonb), app.uid())
  returning id into v_id;
  return jsonb_build_object('saved', true, 'id', v_id);
end
$$;

create function api.delete_saved_view(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n integer;
begin
  delete from app.saved_views where id = p_id;
  get diagnostics v_n = row_count;
  return jsonb_build_object('deleted', v_n = 1);
end
$$;

-- ---- setup: stages and assignment rules ------------------------------------------------------------------------------------

-- The standard stages, once, when a college has none. English and Hindi names; the college edits them afterwards.
create function api.seed_default_stages()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if app.mfa_ok() is not true or not app.can_wide('setup.manage') then
    perform app.audit_denied('setup', case when app.mfa_ok() is not true then 'mfa_required' else 'not_permitted' end, 'stages');
    return jsonb_build_object('seeded', false, 'code', 'not_permitted');
  end if;
  if exists (select 1 from app.stages) then
    return jsonb_build_object('seeded', false, 'code', 'already_has_stages');
  end if;
  insert into app.stages (tenant_id, code, name_en, name_hi, position, kind, sub_reasons, created_by) values
    (app.tenant_id(), 'new', 'New', 'नया', 10, 'open', '[]', app.uid()),
    (app.tenant_id(), 'contacted', 'Contacted', 'संपर्क हुआ', 20, 'open',
      '[{"code":"interested","name_en":"Interested","name_hi":"रुचि है"},{"code":"call_back","name_en":"Asked for a call back","name_hi":"दोबारा कॉल करने को कहा"},{"code":"comparing","name_en":"Comparing colleges","name_hi":"कॉलेज की तुलना कर रहे हैं"}]', app.uid()),
    (app.tenant_id(), 'qualified', 'Qualified', 'योग्य', 30, 'qualified', '[]', app.uid()),
    (app.tenant_id(), 'lost', 'Not pursuing', 'आगे नहीं बढ़ा', 40, 'closed',
      '[{"code":"chose_other","name_en":"Chose another college","name_hi":"दूसरा कॉलेज चुना"},{"code":"fees","name_en":"Fees too high","name_hi":"फ़ीस ज़्यादा है"},{"code":"not_eligible","name_en":"Not eligible","name_hi":"पात्र नहीं"},{"code":"no_response","name_en":"No response","name_hi":"कोई जवाब नहीं"}]', app.uid());
  return jsonb_build_object('seeded', true);
end
$$;

create function api.save_stage(p_id uuid, p_code text, p_name_en text, p_name_hi text, p_position integer, p_kind text, p_sub_reasons jsonb, p_active boolean)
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

create function api.list_assignment_rules()
returns table (id uuid, name text, team_id uuid, team_name text, programme_ids uuid[], priority integer, active boolean, members integer, assigned bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select r.id, r.name, r.team_id, t.name, r.programme_ids, r.priority, r.active, app.team_assignee_count(r.team_id), r.next_index
  from app.assignment_rules r
  join app.teams t on t.id = r.team_id
  order by r.priority, r.created_at, r.id
$$;

create function api.save_assignment_rule(p_id uuid, p_name text, p_team_id uuid, p_programme_ids uuid[], p_priority integer, p_active boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_programmes uuid[];
begin
  if app.mfa_ok() is not true or not app.can_wide('setup.manage') then
    perform app.audit_denied('setup', case when app.mfa_ok() is not true then 'mfa_required' else 'not_permitted' end, 'assignment_rules');
    return jsonb_build_object('saved', false, 'code', 'not_permitted');
  end if;
  if not exists (select 1 from app.teams t where t.id = p_team_id) then
    return jsonb_build_object('saved', false, 'code', 'bad_team');
  end if;
  select coalesce(array_agg(p.id order by p.id), '{}') into v_programmes from app.programmes p where p.id = any (coalesce(p_programme_ids, '{}'));
  if p_id is null then
    insert into app.assignment_rules (tenant_id, name, team_id, programme_ids, priority, active, created_by)
    values (app.tenant_id(), btrim(p_name), p_team_id, v_programmes, coalesce(p_priority, 100), coalesce(p_active, true), app.uid())
    returning id into v_id;
  else
    update app.assignment_rules set name = btrim(p_name), team_id = p_team_id, programme_ids = v_programmes,
           priority = coalesce(p_priority, 100), active = coalesce(p_active, true), updated_at = now()
    where id = p_id returning id into v_id;
    if v_id is null then
      return jsonb_build_object('saved', false, 'code', 'not_found');
    end if;
  end if;
  return jsonb_build_object('saved', true, 'id', v_id);
end
$$;

create function api.delete_assignment_rule(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n integer;
begin
  if app.mfa_ok() is not true or not app.can_wide('setup.manage') then
    perform app.audit_denied('setup', case when app.mfa_ok() is not true then 'mfa_required' else 'not_permitted' end, 'assignment_rules');
    return jsonb_build_object('deleted', false, 'code', 'not_permitted');
  end if;
  delete from app.assignment_rules where id = p_id;
  get diagnostics v_n = row_count;
  return jsonb_build_object('deleted', v_n = 1);
end
$$;

do
$$
declare
  f text;
begin
  foreach f in array array[
    'api.read_contact(text, uuid)', 'api.create_lead(uuid, text, text, date, bytea, text, text, bytea, text, text, text, text, uuid[], text, boolean)',
    'api.update_lead(uuid, jsonb)', 'api.update_lead_contact(uuid, bytea, text, text, bytea, text, text)',
    'api.log_interaction(uuid, text, text, text, integer, bytea)', 'api.schedule_follow_up(uuid, timestamptz, bytea, uuid)',
    'api.update_follow_up(uuid, text, timestamptz)', 'api.change_stage(uuid[], text, text)', 'api.assign_leads(uuid[], uuid)',
    'api.list_duplicate_pairs(integer)', 'api.duplicate_summary()', 'api.merge_leads(uuid, uuid, jsonb)', 'api.dismiss_duplicate(uuid, uuid)',
    'api.save_view(text, jsonb, boolean)', 'api.delete_saved_view(uuid)', 'api.seed_default_stages()',
    'api.save_stage(uuid, text, text, text, integer, text, jsonb, boolean)', 'api.list_assignment_rules()',
    'api.save_assignment_rule(uuid, text, uuid, uuid[], integer, boolean)', 'api.delete_assignment_rule(uuid)', 'api.svc_run_assignment(integer, uuid[])'
  ]
  loop
    execute format('alter function %s owner to app_owner', f);
    execute format('revoke all on function %s from public', f);
    if f like 'api.svc\_%' then
      execute format('grant execute on function %s to service_role', f);
    else
      execute format('grant execute on function %s to authenticated', f);
    end if;
  end loop;
end
$$;

-- These belong to the migration role: they read or write on the system's behalf, and the api function that calls one has checked the
-- caller's scope first. No client role can execute them (app_owner only).
revoke all on function
  app.holds_scope(text, text), app.assignable_owner(uuid), app.team_assignee_count(uuid), app.is_active_staff(uuid), app.set_lead_stage(uuid, text, text),
  app.store_contact(uuid, bytea, text, text, bytea, text, text), app.read_contact(text, uuid), app.assign_unassigned(uuid[], integer)
from public;
grant execute on function
  app.holds_scope(text, text), app.assignable_owner(uuid), app.team_assignee_count(uuid), app.is_active_staff(uuid), app.set_lead_stage(uuid, text, text),
  app.store_contact(uuid, bytea, text, text, bytea, text, text), app.read_contact(text, uuid), app.assign_unassigned(uuid[], integer)
to app_owner;
