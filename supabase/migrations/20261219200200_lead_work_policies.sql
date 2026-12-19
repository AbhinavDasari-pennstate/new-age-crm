-- R1-M8: policies for the new tables, and the write rules on leads that R1-M3 left coarse (plan/followups.md, R1-M3 item 1).
--
-- Three changes on leads, each proved in supabase/tests/database/lead_writes.test.sql and in the generated matrix:
--   1. A team leader or counsellor may not create a lead owned by someone else, nor one placed in a team that is not theirs,
--      unless they hold lead.assign for that row. (Before: a counsellor could create a lead owned by another counsellor.)
--   2. A tele-caller may move a queue lead to any stage. (Before: the new row had to stay in the queue, so the update that
--      works the lead out of the queue was refused.)
--   3. Changing a lead's owner or team needs lead.assign on the lead as it was and as it will be. (Before: a counsellor could
--      move their own lead to another team.) Merging needs lead.merge. A guard trigger reads OLD and NEW; a row policy cannot.

-- The body is the one of 20261218300100_soft_deleted_identities.sql with a single change, in the Q branch.
-- A Q (queue) grant matches a row by stage and programme. `stage_any` in the row scope drops the stage test, which is how the
-- check on the NEW row of an update lets a lead leave the queue while still holding the queue's programme test.
create or replace function app.can(perm text, row_scope jsonb, allow_limited boolean default false)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select row_scope is not null and (
    exists (
      select 1
      from app.staff_users su
      join app.memberships m on m.staff_user_id = su.id and m.tenant_id = su.tenant_id
      join app.role_permissions rp on rp.role_id = m.role_id
      join app.permissions p on p.id = rp.permission_id
      where su.id = app.uid()
        and su.status = 'active'
        and su.deleted_at is null
        and su.tenant_id = app.tenant_id()
        and p.code = perm
        and (allow_limited or not rp.limited)
        and m.revoked_at is null
        and m.valid_from <= now()
        and (m.valid_to is null or m.valid_to > now())
        and (
          rp.scope in ('A', 'Y')
          or (rp.scope = 'T' and m.team_id is not null and row_scope ->> 'team_id' = m.team_id::text)
          or (rp.scope = 'O' and row_scope ->> 'owner_id' = su.id::text)
          or (
            rp.scope = 'Q'
            and (row_scope ->> 'stage' = any (m.queue_stages) or coalesce((row_scope ->> 'stage_any')::boolean, false))
            and exists (
              select 1 from jsonb_array_elements_text(coalesce(row_scope -> 'programme_ids', '[]'::jsonb)) as pid
              where pid::uuid = any (m.programme_ids)
            )
          )
          or (
            rp.scope = 'G'
            and exists (
              select 1 from jsonb_array_elements_text(coalesce(row_scope -> 'programme_ids', '[]'::jsonb)) as pid
              where pid::uuid = any (m.programme_ids)
            )
          )
        )
    )
    or exists (
      select 1
      from app.account_holders ah
      join app.roles r on r.kind = 'account_holder' and r.holder_kind = ah.kind
      join app.role_permissions rp on rp.role_id = r.id
      join app.permissions p on p.id = rp.permission_id
      where ah.id = app.uid()
        and ah.deleted_at is null
        and ah.tenant_id = app.tenant_id()
        and p.code = perm
        and (allow_limited or not rp.limited)
        and (
          rp.scope = 'Y'
          or (
            rp.scope = 'L'
            and exists (
              select 1 from app.account_profile_links l
              where l.account_holder_id = ah.id
                and l.tenant_id = ah.tenant_id
                and l.can_view
                and l.lead_id::text = row_scope ->> 'lead_id'
            )
          )
        )
    )
  )
$$;

-- The scope of a lead row once it has moved: any stage, same programmes.
create function app.lead_row_scope_moved(p_id uuid, p_owner_id uuid, p_team_id uuid, p_stage text, p_programme_ids uuid[])
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select app.lead_row_scope(p_id, p_owner_id, p_team_id, p_stage, p_programme_ids) || jsonb_build_object('stage_any', true)
$$;

drop policy leads_insert on app.leads;
create policy leads_insert on app.leads for insert
  with check (
    tenant_id = app.tenant_id()
    and app.mfa_ok()
    and app.can('lead.create', app.lead_row_scope(id, owner_id, team_id, stage, interested_programme_ids))
    and (owner_id is null or owner_id = app.uid() or app.can('lead.assign', app.lead_row_scope_moved(id, owner_id, team_id, stage, interested_programme_ids)))
    and (team_id is null or team_id = any (app.my_teams()) or app.can('lead.assign', app.lead_row_scope_moved(id, owner_id, team_id, stage, interested_programme_ids)))
  );

drop policy leads_update on app.leads;
create policy leads_update on app.leads for update
  using (
    tenant_id = app.tenant_id()
    and app.mfa_ok()
    and app.can('lead.edit', app.lead_row_scope(id, owner_id, team_id, stage, interested_programme_ids))
  )
  with check (
    tenant_id = app.tenant_id()
    and app.mfa_ok()
    and app.can('lead.edit', app.lead_row_scope_moved(id, owner_id, team_id, stage, interested_programme_ids))
  );

-- What an update may change, by what it needs. A signed-in caller only: a job or the migration role has no uid.
create function app.leads_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_refuse constant text := 'new row violates row-level security policy for table "leads"';
begin
  if new.tenant_id is distinct from old.tenant_id or new.enquiry_ref is distinct from old.enquiry_ref or new.created_at is distinct from old.created_at then
    raise exception using errcode = '42501', message = v_refuse;
  end if;
  if app.uid() is null then
    return new;
  end if;
  -- The assignment job (app.assign_unassigned) gives an unassigned lead its first owner; nothing else passes this way.
  if (new.owner_id is distinct from old.owner_id or new.team_id is distinct from old.team_id)
     and not (current_setting('app.assigning', true) = 'on' and old.owner_id is null and new.owner_id is not null) then
    if not (
      app.can('lead.assign', app.lead_row_scope(old.id, old.owner_id, old.team_id, old.stage, old.interested_programme_ids))
      and app.can('lead.assign', app.lead_row_scope_moved(new.id, new.owner_id, new.team_id, new.stage, new.interested_programme_ids))
    ) then
      raise exception using errcode = '42501', message = v_refuse;
    end if;
  end if;
  if new.duplicate_of is distinct from old.duplicate_of or new.merged_at is distinct from old.merged_at
     or new.merged_by is distinct from old.merged_by or new.not_duplicates is distinct from old.not_duplicates then
    if not app.can('lead.merge', app.lead_row_scope(old.id, old.owner_id, old.team_id, old.stage, old.interested_programme_ids)) then
      raise exception using errcode = '42501', message = v_refuse;
    end if;
  end if;
  return new;
end
$$;
create trigger leads_guard before update on app.leads for each row execute function app.leads_guard();

-- ---- stages and assignment rules: every staff member reads them, setup.manage changes them ---------------------------

create policy stages_select on app.stages for select
  using (tenant_id = app.tenant_id() and app.is_staff());
create policy stages_insert on app.stages for insert
  with check (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('setup.manage'));
create policy stages_update on app.stages for update
  using (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('setup.manage'))
  with check (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('setup.manage'));
create policy stages_delete on app.stages for delete
  using (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('setup.manage'));

create policy assignment_rules_select on app.assignment_rules for select
  using (tenant_id = app.tenant_id() and app.is_staff());
create policy assignment_rules_insert on app.assignment_rules for insert
  with check (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('setup.manage'));
create policy assignment_rules_update on app.assignment_rules for update
  using (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('setup.manage'))
  with check (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('setup.manage'));
create policy assignment_rules_delete on app.assignment_rules for delete
  using (tenant_id = app.tenant_id() and app.mfa_ok() and app.can_wide('setup.manage'));

-- ---- interactions and tasks: whoever may work the lead; an interaction is never changed or deleted ----------------------
-- Read needs the right to edit the lead, so an applicant (who reads their own lead) never reads staff notes, and a role
-- that only reads lead lists (the DPO, a leader) never reads the timeline.
--
-- A lead that was merged into another keeps its own timeline and follow-ups, unchanged. Who may read them follows the lead it
-- was merged into: the survivor's people see the whole history, and the duplicate's former owner, who no longer has the lead,
-- does not. For any other lead the two scopes are the same.

-- The lead a lead was merged into, or the lead itself. The migration role reads it: the caller may not see the duplicate.
create function app.survivor_of(p_lead_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(l.duplicate_of, l.id) from app.leads l where l.id = p_lead_id and l.tenant_id = app.tenant_id()
$$;

-- The leads that were merged into p_lead_id.
create function app.merged_ids(p_lead_id uuid)
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(l.id), '{}'::uuid[]) from app.leads l where l.duplicate_of = p_lead_id and l.tenant_id = app.tenant_id()
$$;

create function app.history_scope(p_lead_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select app.lead_scope(app.survivor_of(p_lead_id))
$$;

create policy interactions_select on app.interactions for select
  using (tenant_id = app.tenant_id() and app.mfa_ok() and app.can('lead.edit', app.history_scope(lead_id)));
create policy interactions_insert on app.interactions for insert
  with check (tenant_id = app.tenant_id() and app.mfa_ok() and app.can('lead.edit', app.history_scope(lead_id)));

create policy tasks_select on app.tasks for select
  using (tenant_id = app.tenant_id() and app.mfa_ok() and app.can('lead.edit', app.history_scope(lead_id)));
create policy tasks_insert on app.tasks for insert
  with check (tenant_id = app.tenant_id() and app.mfa_ok() and app.can('lead.edit', app.history_scope(lead_id)));
create policy tasks_update on app.tasks for update
  using (tenant_id = app.tenant_id() and app.mfa_ok() and app.can('lead.edit', app.history_scope(lead_id)))
  with check (tenant_id = app.tenant_id() and app.mfa_ok() and app.can('lead.edit', app.history_scope(lead_id)));

-- ---- saved views: the owner's, plus the team's when shared -------------------------------------------------------------

create policy saved_views_select on app.saved_views for select
  using (tenant_id = app.tenant_id() and app.is_staff() and (owner_id = app.uid() or (team_id is not null and team_id = any (app.my_teams()))));
create policy saved_views_insert on app.saved_views for insert
  with check (tenant_id = app.tenant_id() and app.is_staff() and owner_id = app.uid() and (team_id is null or team_id = any (app.my_teams())));
create policy saved_views_update on app.saved_views for update
  using (tenant_id = app.tenant_id() and app.is_staff() and owner_id = app.uid())
  with check (tenant_id = app.tenant_id() and app.is_staff() and owner_id = app.uid() and (team_id is null or team_id = any (app.my_teams())));
create policy saved_views_delete on app.saved_views for delete
  using (tenant_id = app.tenant_id() and app.is_staff() and owner_id = app.uid());

-- ---- audit: every new table writes its rows to audit_log (the guard in audit_chain.test.sql keeps it so) --------------

do
$$
declare
  t text;
begin
  foreach t in array array['stages', 'assignment_rules', 'interactions', 'tasks', 'saved_views']
  loop
    execute format('create trigger audit_write after insert or update or delete on app.%I for each row execute function app.audit_write(%L)', t, 'id');
    execute format('create trigger audit_truncate after truncate on app.%I for each statement execute function app.audit_truncate()', t);
    execute format('alter table app.%I enable always trigger audit_write', t);
    execute format('alter table app.%I enable always trigger audit_truncate', t);
  end loop;
end
$$;

revoke all on function app.lead_row_scope_moved(uuid, uuid, uuid, text, uuid[]), app.leads_guard(), app.survivor_of(uuid), app.merged_ids(uuid), app.history_scope(uuid) from public;
grant execute on function app.lead_row_scope_moved(uuid, uuid, uuid, text, uuid[]), app.leads_guard(), app.survivor_of(uuid), app.merged_ids(uuid), app.history_scope(uuid) to app_owner;
