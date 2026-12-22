-- R2-M1: a programme grant (scope G) is over applications for the programmes on the membership, never over a lead
-- (blueprint 4.2). R1 gave G to no role; the merit and offers officer holds it now, and an enquiry that names one of their
-- programmes is not theirs to read. Each function below is its latest definition with that one change; owners and grants stay.

-- From 20261219200200_lead_work_policies.sql. The G branch also asks that the row scope is an application's: only
-- app.application_row_scope sets that key.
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
            and coalesce((row_scope ->> 'application')::boolean, false)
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

-- From 20261219200500_lead_read_speed.sql. It answers for leads, so programme_ids is always empty.
create or replace function app.lead_grants_for(perm text, allow_limited boolean default false)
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
    '{}'::uuid[],
    coalesce((select array_agg(row(s.queue_stages, s.programme_ids)::app.queue_grant) from s where s.scope = 'Q'), '{}'::app.queue_grant[]),
    coalesce(
      (select array_agg(l.lead_id)
       from h join app.account_profile_links l on l.account_holder_id = h.id and l.tenant_id = h.tenant_id and l.can_view
       where h.scope = 'L'),
      '{}'::uuid[])
  )::app.lead_grants
$$;

-- From 20261219800100_inbox.sql, without the G line.
create or replace function app.staff_can_send_lead(p_staff uuid, l app.leads)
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
    where su.id = p_staff and su.status = 'active' and su.deleted_at is null and su.tenant_id = app.tenant_id() and l.tenant_id = su.tenant_id
      and p.code = 'comm.send' and not rp.limited
      and m.revoked_at is null and m.valid_from <= now() and (m.valid_to is null or m.valid_to > now())
      and (
        rp.scope in ('A', 'Y')
        or (rp.scope = 'T' and m.team_id is not null and l.team_id = m.team_id)
        or (rp.scope = 'O' and l.owner_id = su.id)
        or (rp.scope = 'Q' and l.stage = any (m.queue_stages) and coalesce(l.interested_programme_ids, '{}'::uuid[]) && m.programme_ids)
      )
  )
$$;

-- From 20261220300100_perf_50k.sql, without the G line.
create or replace function app.inbox_scope()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  with send as materialized (
    select rp.scope, su.id, m.team_id, m.queue_stages, m.programme_ids
    from app.staff_users su
    join app.memberships m on m.staff_user_id = su.id and m.tenant_id = su.tenant_id
    join app.role_permissions rp on rp.role_id = m.role_id
    join app.permissions p on p.id = rp.permission_id
    where su.id = (select app.uid()) and su.status = 'active' and su.deleted_at is null and su.tenant_id = (select app.tenant_id())
      and p.code = 'comm.send' and not rp.limited
      and m.revoked_at is null and m.valid_from <= now() and (m.valid_to is null or m.valid_to > now())
  )
  select x.id from app.conversations x
  where (select app.mfa_ok()) is true and x.tenant_id = (select app.tenant_id()) and x.text_purged_at is null
    and (
      x.phone_bidx in (
        select l.phone_bidx from app.leads l
        join send s on s.scope in ('A', 'Y')
          or (s.scope = 'T' and l.team_id = s.team_id)
          or (s.scope = 'O' and l.owner_id = s.id)
          or (s.scope = 'Q' and l.stage = any (s.queue_stages) and l.interested_programme_ids && s.programme_ids)
        where l.tenant_id = (select app.tenant_id()) and l.deleted_at is null and l.duplicate_of is null and l.erasure_state = 'none'
      )
      or (x.hold_until is not null and exists (select 1 from send)
          and (select app.staff_holds(app.uid(), 'lead.create'))
          and not exists (
            select 1 from app.leads l where l.tenant_id = x.tenant_id and l.phone_bidx = x.phone_bidx
              and l.deleted_at is null and l.duplicate_of is null
          ))
    )
$$;
