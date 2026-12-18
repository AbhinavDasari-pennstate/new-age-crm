-- R1-M8: the list and the counts at 50,000 leads (roadmap R1-M8: a 50-row Leads page renders in under 500 ms).
--
-- app.can() looks the caller's grants up again for every row it is asked about: five tables joined, about 100 microseconds a
-- row. A policy that calls it per lead makes a count over 51,000 leads take five seconds for the director, and the same cost
-- is paid again by the counts in the page header and by the follow-up figure that every staff page shows. R1-M3 follow-up
-- item 7 flagged it ("list_leads checks permissions per row with no cache").
--
-- The grants a caller holds do not depend on the row. So they are read once per statement, into one value, by a function in
-- an uncorrelated sub-select (the planner runs it once, as an InitPlan), and each row is then tested against that value by a
-- pure function that reads no table. The answer is the same as app.can()'s for a policy that calls it without allow_limited:
-- supabase/tests/database/lead_grants.test.sql compares the two for every permission, every kind of grant and every lead of a
-- fixture, and the generated matrix (rls_matrix_r1.test.sql) and leads_scope.test.sql still pass unchanged.
--
-- Only the two read policies on the hot path change: leads_select and tasks_select. Writes stay on app.can(): they touch one row.

-- One queue grant (scope Q): a stage in `stages` and a programme in `programme_ids`, both from the same membership.
create type app.queue_grant as (stages text[], programme_ids uuid[]);

-- What a caller may do with one permission, over every row. every_row: scope A or Y. owner_id: the caller's own id when they
-- hold the permission for their own rows (scope O), else null. team_ids: scope T. programme_ids: scope G. queues: scope Q.
-- linked_ids: the profiles an account holder may view (scope L).
create type app.lead_grants as (
  every_row boolean,
  owner_id uuid,
  team_ids uuid[],
  programme_ids uuid[],
  queues app.queue_grant[],
  linked_ids uuid[]
);

-- The same joins and conditions as app.can() (20261219200200_lead_work_policies.sql), without the test of the row.
create function app.lead_grants_for(perm text, allow_limited boolean default false)
returns app.lead_grants
language sql
stable
security definer
set search_path = ''
as $$
  with s as (
    select rp.scope, su.id as uid, m.team_id, m.queue_stages, m.programme_ids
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
  ), h as (
    select rp.scope, ah.id, ah.tenant_id
    from app.account_holders ah
    join app.roles r on r.kind = 'account_holder' and r.holder_kind = ah.kind
    join app.role_permissions rp on rp.role_id = r.id
    join app.permissions p on p.id = rp.permission_id
    where ah.id = app.uid()
      and ah.deleted_at is null
      and ah.tenant_id = app.tenant_id()
      and p.code = perm
      and (allow_limited or not rp.limited)
  )
  select row(
    coalesce((select bool_or(s.scope in ('A', 'Y')) from s), false) or coalesce((select bool_or(h.scope = 'Y') from h), false),
    (select s.uid from s where s.scope = 'O' limit 1),
    coalesce((select array_agg(s.team_id) from s where s.scope = 'T' and s.team_id is not null), '{}'::uuid[]),
    coalesce((select array_agg(distinct pid) from s, unnest(s.programme_ids) as pid where s.scope = 'G'), '{}'::uuid[]),
    coalesce((select array_agg(row(s.queue_stages, s.programme_ids)::app.queue_grant) from s where s.scope = 'Q'), '{}'::app.queue_grant[]),
    coalesce(
      (select array_agg(l.lead_id)
       from h join app.account_profile_links l on l.account_holder_id = h.id and l.tenant_id = h.tenant_id and l.can_view
       where h.scope = 'L'),
      '{}'::uuid[])
  )::app.lead_grants
$$;

-- Does the value let the caller at this row? Reads no table, so the planner may call it a million times cheaply.
-- The row's team, owner, stage and programmes, as in app.lead_row_scope(). Null is no.
create function app.grants_allow(g app.lead_grants, p_id uuid, p_owner_id uuid, p_team_id uuid, p_stage text, p_programme_ids uuid[])
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    g.every_row
    or (p_owner_id is not null and p_owner_id = g.owner_id)
    or (p_team_id is not null and p_team_id = any (g.team_ids))
    or (p_programme_ids && g.programme_ids)
    or (p_id = any (g.linked_ids))
    or (
      cardinality(g.queues) > 0
      and exists (
        select 1 from unnest(g.queues) as q
        where p_stage = any (q.stages) and q.programme_ids && coalesce(p_programme_ids, '{}'::uuid[])
      )
    ),
    false)
$$;

-- The same for a row that hangs off a lead (a follow-up): the grant is tested against the lead a merged one now lives under,
-- as app.history_scope() does for app.can(). The survivor is found by a sub-select, which costs half what a self-join does per row.
create function app.lead_grants_allow(g app.lead_grants, p_lead_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.grants_allow(g, s.id, s.owner_id, s.team_id, s.stage, s.interested_programme_ids)
  from app.leads s
  where s.tenant_id = app.tenant_id()
    and s.id = (select coalesce(l.duplicate_of, l.id) from app.leads l where l.id = p_lead_id and l.tenant_id = app.tenant_id())
$$;

-- Is the lead a follow-up hangs off (the one a merged lead lives under) still a lead, not deleted?
create function app.survivor_live(p_lead_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from app.leads s
    where s.tenant_id = app.tenant_id() and s.deleted_at is null
      and s.id = (select coalesce(l.duplicate_of, l.id) from app.leads l where l.id = p_lead_id and l.tenant_id = app.tenant_id())
  )
$$;

revoke all on function app.lead_grants_for(text, boolean), app.grants_allow(app.lead_grants, uuid, uuid, uuid, text, uuid[]), app.lead_grants_allow(app.lead_grants, uuid), app.survivor_live(uuid) from public;
grant execute on function app.lead_grants_for(text, boolean), app.grants_allow(app.lead_grants, uuid, uuid, uuid, text, uuid[]), app.lead_grants_allow(app.lead_grants, uuid), app.survivor_live(uuid) to app_owner;

drop policy leads_select on app.leads;
create policy leads_select on app.leads for select
  using (
    tenant_id = app.tenant_id()
    and app.grants_allow((select app.lead_grants_for('lead.read')), id, owner_id, team_id, stage, interested_programme_ids)
  );

drop policy tasks_select on app.tasks;
create policy tasks_select on app.tasks for select
  using (
    tenant_id = app.tenant_id()
    and app.mfa_ok()
    and app.lead_grants_allow((select app.lead_grants_for('lead.edit')), lead_id)
  );

-- Only the overdue number of api.follow_up_summary(): every staff page shows it beside Follow-ups and needs nothing else, so it does
-- not read every follow-up the person has ever had, nor join them to every lead. It is the same number: a follow-up counts when it
-- is open, past due, the caller may edit the lead it lives under (the tasks policy) and that lead is not deleted. That the caller may
-- read that lead as well, which follow_up_summary also asks, holds because a permission to edit never reaches further than the one to
-- read (lead_grants.test.sql pins it for every kind of grant).
create function api.overdue_follow_ups()
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.is_staff() then
    return null;
  end if;
  return (
    select count(*)::integer
    from app.tasks t
    where t.status = 'open' and t.due_at < now() and app.survivor_live(t.lead_id)
  );
end
$$;

alter function api.overdue_follow_ups() owner to app_owner;
revoke all on function api.overdue_follow_ups() from public;
grant execute on function api.overdue_follow_ups() to authenticated;
