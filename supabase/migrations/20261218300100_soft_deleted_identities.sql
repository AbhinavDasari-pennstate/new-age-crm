-- R1-M5: a soft-deleted person has no access (closes follow-up 3 of the R1-M3 review).
--
-- The identity helpers checked status only. A staff row or account holder with deleted_at set kept
-- every permission while its status still read 'active'. Every helper that decides who someone is
-- now also requires deleted_at is null, and so do the policies that let a person read their own row.
-- The bodies below are the R1-M3 ones with that one condition added.

create or replace function app.is_staff()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from app.staff_users su
    where su.id = app.uid() and su.status = 'active' and su.deleted_at is null and su.tenant_id = app.tenant_id()
  )
$$;

create or replace function app.is_holder()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from app.account_holders ah
    where ah.id = app.uid() and ah.deleted_at is null and ah.tenant_id = app.tenant_id()
  )
$$;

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

create or replace function app.can_wide(perm text, allow_limited boolean default false)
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
      and su.deleted_at is null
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
      and ah.deleted_at is null
      and ah.tenant_id = app.tenant_id()
      and p.code = perm
      and rp.scope = 'Y'
      and (allow_limited or not rp.limited)
  )
$$;

create or replace function app.my_teams()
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
    and su.deleted_at is null
    and su.tenant_id = app.tenant_id()
    and m.revoked_at is null
    and m.valid_from <= now()
    and (m.valid_to is null or m.valid_to > now())
$$;

create or replace function app.my_programmes(perm text)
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
      and su.deleted_at is null
      and su.tenant_id = app.tenant_id()
      and p.code = perm
      and rp.scope in ('G', 'Q')
      and m.revoked_at is null
      and m.valid_from <= now()
      and (m.valid_to is null or m.valid_to > now())
  ) x
$$;

-- A person reads their own row only while they are not deleted.
alter policy staff_users_select on app.staff_users
  using (tenant_id = app.tenant_id() and ((id = app.uid() and deleted_at is null) or app.can_wide('user.manage')));
alter policy account_holders_select on app.account_holders
  using (tenant_id = app.tenant_id() and ((id = app.uid() and deleted_at is null) or (app.mfa_ok() and app.can_wide('privacy.requests'))));

create or replace function api.whoami()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := app.uid();
  v_staff app.staff_users;
  v_holder app.account_holders;
begin
  if v_uid is null then
    return jsonb_build_object('kind', 'none', 'aal', app.jwt_aal());
  end if;

  select * into v_staff from app.staff_users su
  where su.id = v_uid and su.tenant_id = app.tenant_id() and su.status = 'active' and su.deleted_at is null;
  if found then
    return jsonb_build_object(
      'kind', 'staff',
      'id', v_staff.id,
      'aal', app.jwt_aal(),
      'roles', coalesce((
        select jsonb_agg(distinct r.code order by r.code)
        from app.memberships m
        join app.roles r on r.id = m.role_id
        where m.staff_user_id = v_staff.id
          and m.revoked_at is null
          and m.valid_from <= now()
          and (m.valid_to is null or m.valid_to > now())
      ), '[]'::jsonb),
      'teams', to_jsonb(app.my_teams())
    );
  end if;

  select * into v_holder from app.account_holders ah
  where ah.id = v_uid and ah.tenant_id = app.tenant_id() and ah.deleted_at is null;
  if found then
    return jsonb_build_object(
      'kind', 'account_holder',
      'id', v_holder.id,
      'aal', app.jwt_aal(),
      'roles', jsonb_build_array(case v_holder.kind when 'self' then 'APL' else 'GRD' end)
    );
  end if;

  return jsonb_build_object('kind', 'none', 'id', v_uid, 'aal', app.jwt_aal());
end
$$;
