-- R1-M3: who is calling, and what they may do (blueprint 4.5 items 2 and 3).
--
-- Identity comes from the database, not from claims: the JWT supplies only the user id and the
-- authentication level (aal). Staff, account holder, roles and scope are read from staff_users,
-- account_holders, memberships and account_profile_links on every call, with no cache, so a role
-- change takes effect on the next query.
--
-- The helpers read the request's JWT claims from the same setting PostgREST fills, so they do
-- not depend on usage of the auth schema.

create function app.jwt()
returns jsonb
language sql
stable
set search_path = ''
as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb
$$;

create function app.uid()
returns uuid
language sql
stable
set search_path = ''
as $$
  select nullif(coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''), app.jwt() ->> 'sub'), '')::uuid
$$;

create function app.jwt_aal()
returns text
language sql
stable
set search_path = ''
as $$
  select app.jwt() ->> 'aal'
$$;

create function app.tenant_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select s.tenant_id from app.settings s
$$;

create function app.is_staff()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from app.staff_users su
    where su.id = app.uid() and su.status = 'active' and su.tenant_id = app.tenant_id()
  )
$$;

create function app.is_holder()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from app.account_holders ah
    where ah.id = app.uid() and ah.tenant_id = app.tenant_id()
  )
$$;

-- P2 and P3 policies require MFA from staff (4.5 item 4). Account holders sign in by OTP and have
-- no second factor, so the gate does not apply to them.
create function app.mfa_ok()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select not app.is_staff() or app.jwt_aal() = 'aal2'
$$;

-- Can the caller do `perm` on a row described by row_scope? A null row_scope never matches:
-- there is no row to compare, so the answer is no. Scope A and Y match any row.
-- row_scope keys: lead_id, owner_id, team_id, stage, programme_ids (a json array of uuids).
-- A limited grant (one that carries a qualifier in blueprint 4.3) counts only when the caller
-- passes allow_limited, which an api function does when it returns the limited view.
create function app.can(perm text, row_scope jsonb, allow_limited boolean default false)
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
            and row_scope ->> 'stage' = any (m.queue_stages)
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

-- Does the caller hold `perm` with no row restriction (scope A or Y)? For table level gates such as
-- setup.manage. Row scopes (T, O, Q, G, L) never count here.
create function app.can_wide(perm text, allow_limited boolean default false)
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
    where su.id = app.uid()
      and su.status = 'active'
      and su.tenant_id = app.tenant_id()
      and p.code = perm
      and rp.scope in ('A', 'Y')
      and (allow_limited or not rp.limited)
      and m.revoked_at is null
      and m.valid_from <= now()
      and (m.valid_to is null or m.valid_to > now())
  )
  or exists (
    select 1
    from app.account_holders ah
    join app.roles r on r.kind = 'account_holder' and r.holder_kind = ah.kind
    join app.role_permissions rp on rp.role_id = r.id
    join app.permissions p on p.id = rp.permission_id
    where ah.id = app.uid()
      and ah.tenant_id = app.tenant_id()
      and p.code = perm
      and rp.scope = 'Y'
      and (allow_limited or not rp.limited)
  )
$$;

-- Teams of the caller's active memberships.
create function app.my_teams()
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(distinct m.team_id) filter (where m.team_id is not null), '{}'::uuid[])
  from app.staff_users su
  join app.memberships m on m.staff_user_id = su.id and m.tenant_id = su.tenant_id
  where su.id = app.uid()
    and su.status = 'active'
    and su.tenant_id = app.tenant_id()
    and m.revoked_at is null
    and m.valid_from <= now()
    and (m.valid_to is null or m.valid_to > now())
$$;

-- Programmes listed on the caller's active memberships whose role holds `perm` with scope G or Q.
create function app.my_programmes(perm text)
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(distinct pid), '{}'::uuid[])
  from (
    select unnest(m.programme_ids) as pid
    from app.staff_users su
    join app.memberships m on m.staff_user_id = su.id and m.tenant_id = su.tenant_id
    join app.role_permissions rp on rp.role_id = m.role_id
    join app.permissions p on p.id = rp.permission_id
    where su.id = app.uid()
      and su.status = 'active'
      and su.tenant_id = app.tenant_id()
      and p.code = perm
      and rp.scope in ('G', 'Q')
      and m.revoked_at is null
      and m.valid_from <= now()
      and (m.valid_to is null or m.valid_to > now())
  ) x
$$;

-- row_scope of a lead row, for policies on the lead tables.
create function app.lead_row_scope(p_id uuid, p_owner_id uuid, p_team_id uuid, p_stage text, p_programme_ids uuid[])
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'lead_id', p_id,
    'owner_id', p_owner_id,
    'team_id', p_team_id,
    'stage', p_stage,
    'programme_ids', to_jsonb(coalesce(p_programme_ids, '{}'::uuid[]))
  )
$$;

-- row_scope of the lead a child row belongs to. Null when the lead is missing or belongs to another
-- tenant, which app.can() treats as no.
create function app.lead_scope(p_lead_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select app.lead_row_scope(l.id, l.owner_id, l.team_id, l.stage, l.interested_programme_ids)
  from app.leads l
  where l.id = p_lead_id and l.tenant_id = app.tenant_id()
$$;

-- Blueprint 7.0: an adult is someone whose verified date of birth (else the declared one) is at
-- least 18 years before p_on. False when both are null. Evaluated on every call, so it flips on the
-- birthday and the moment a verified date replaces the declared one. p_on exists so a test can
-- pin the day.
create function app.is_adult(p_dob_declared date, p_dob_verified date, p_on date default current_date)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(coalesce(p_dob_verified, p_dob_declared) <= (p_on - interval '18 years')::date, false)
$$;

create function app.is_adult(p_lead_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select app.is_adult(l.dob_declared, l.dob_verified) from app.leads l where l.id = p_lead_id and l.tenant_id = app.tenant_id()),
    false
  )
$$;

-- No client role can call any of these. Only app_owner (policies, api functions) can.
revoke all on function
  app.jwt(), app.uid(), app.jwt_aal(), app.tenant_id(), app.is_staff(), app.is_holder(), app.mfa_ok(),
  app.can(text, jsonb, boolean), app.can_wide(text, boolean), app.my_teams(), app.my_programmes(text),
  app.lead_row_scope(uuid, uuid, uuid, text, uuid[]), app.lead_scope(uuid),
  app.is_adult(date, date, date), app.is_adult(uuid)
from public;

grant execute on function
  app.jwt(), app.uid(), app.jwt_aal(), app.tenant_id(), app.is_staff(), app.is_holder(), app.mfa_ok(),
  app.can(text, jsonb, boolean), app.can_wide(text, boolean), app.my_teams(), app.my_programmes(text),
  app.lead_row_scope(uuid, uuid, uuid, text, uuid[]), app.lead_scope(uuid),
  app.is_adult(date, date, date), app.is_adult(uuid)
to app_owner;
