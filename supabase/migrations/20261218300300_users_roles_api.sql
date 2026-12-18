-- R1-M5: the Users and Roles functions (blueprint 7.33) and the staff sign-in claim (blueprint 1.1).
--
-- Everything in `api` runs as app_owner under the same forced RLS as any other caller, so the policies of
-- 20261218300200_auth_foundation.sql (no self-grant, a second approver for the director role, aal2 for
-- writes) hold for these functions without being repeated. The functions add the checks the policies
-- cannot express: a staff role must exist, the address must be a college address, an expired request
-- cannot be approved. The one function that must write as someone who is not yet staff, the claim after
-- SSO, is the definer function app.claim_staff_access_impl owned by the migration role.

-- One open invitation per address and role.
create unique index membership_grants_open_uniq on app.membership_grants (tenant_id, target_email, role_id)
  where target_email is not null and status in ('pending', 'approved');

create function app.mask_email(p_email text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when p_email is null or position('@' in p_email) < 2 then p_email
              else left(p_email, 1) || '***' || substr(p_email, position('@' in p_email)) end
$$;

-- Is this address at one of the college's domains? Fails closed: with no domain set, nobody qualifies.
create function app.staff_email_domain_ok(p_email text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_email ~ '^[^@[:space:]]+@[^@[:space:]]+$'
    and exists (
      select 1 from app.settings s
      where lower(split_part(p_email, '@', 2)) = any (s.staff_email_domains)
    )
$$;

-- Staff of this college with a finished authenticator enrolment. Reads auth.mfa_factors, which no client role
-- can read, and tells only an administrator.
create function app.mfa_enrolled_ids()
returns setof uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.can_wide('user.manage') then
    raise exception 'user.manage required' using errcode = '42501';
  end if;
  return query
    select distinct f.user_id
    from auth.mfa_factors f
    join app.staff_users su on su.id = f.user_id and su.tenant_id = app.tenant_id()
    where f.factor_type::text = 'totp' and f.status::text = 'verified';
end
$$;

create function api.list_staff()
returns table (
  id uuid,
  name text,
  work_email text,
  status text,
  roles jsonb,
  mfa_enrolled boolean,
  deleted_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.can_wide('user.manage') then
    raise exception 'user.manage required' using errcode = '42501';
  end if;
  return query
    select su.id,
           su.name,
           case when app.mfa_ok() then su.work_email else app.mask_email(su.work_email) end,
           su.status,
           coalesce((
             select jsonb_agg(jsonb_build_object('membership_id', m.id, 'role', r.code, 'team_id', m.team_id, 'valid_to', m.valid_to) order by r.code, m.id)
             from app.memberships m
             join app.roles r on r.id = m.role_id
             where m.staff_user_id = su.id and m.revoked_at is null and m.valid_from <= now()
               and (m.valid_to is null or m.valid_to > now())
           ), '[]'::jsonb),
           su.id in (select e from app.mfa_enrolled_ids() e),
           su.deleted_at
    from app.staff_users su
    order by su.name, su.id;
end
$$;

-- The count on the Users and Roles page: active staff, and how many of them have no authenticator yet.
create function api.staff_mfa_summary()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_active integer;
  v_without integer;
begin
  if not app.can_wide('user.manage') then
    raise exception 'user.manage required' using errcode = '42501';
  end if;
  select count(*), count(*) filter (where su.id not in (select e from app.mfa_enrolled_ids() e))
    into v_active, v_without
  from app.staff_users su
  where su.status = 'active' and su.deleted_at is null;
  return jsonb_build_object('active', v_active, 'without_mfa', v_without);
end
$$;

-- Invite someone who has not signed in yet. They get their staff record and membership the first time they
-- sign in with their college account (api.claim_staff_access). A role that needs a second approver waits
-- as 'pending'.
create function api.invite_staff(
  p_email text,
  p_name text,
  p_role_code text,
  p_team_id uuid default null,
  p_programme_ids uuid[] default '{}',
  p_queue_stages text[] default '{}',
  p_valid_to timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_role app.roles;
  v_id uuid;
  v_status text;
begin
  if not app.can_wide('user.manage') then
    raise exception 'user.manage required' using errcode = '42501';
  end if;
  select * into v_role from app.roles r where r.code = p_role_code and r.kind = 'staff';
  if not found then
    raise exception 'unknown role' using errcode = '22023';
  end if;
  if not app.staff_email_domain_ok(v_email) then
    raise exception 'domain_not_allowed' using errcode = '22023';
  end if;
  v_status := case when v_role.second_approval then 'pending' else 'approved' end;
  insert into app.membership_grants (tenant_id, target_email, target_name, role_id, team_id, programme_ids, queue_stages, valid_to,
                                     second_approval_required, requested_by, status)
  values (app.tenant_id(), v_email, nullif(btrim(p_name), ''), v_role.id, p_team_id, coalesce(p_programme_ids, '{}'), coalesce(p_queue_stages, '{}'),
          p_valid_to, v_role.second_approval, app.uid(), v_status)
  returning id into v_id;
  return jsonb_build_object('grant_id', v_id, 'status', v_status, 'second_approval_required', v_role.second_approval);
end
$$;

-- Give a role to someone who already has a staff record. Applied at once unless the role needs a second approver.
create function api.grant_membership(
  p_staff_user_id uuid,
  p_role_code text,
  p_team_id uuid default null,
  p_programme_ids uuid[] default '{}',
  p_queue_stages text[] default '{}',
  p_valid_to timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role app.roles;
  v_grant uuid;
  v_mid uuid := gen_random_uuid();
begin
  if not app.can_wide('user.manage') then
    raise exception 'user.manage required' using errcode = '42501';
  end if;
  select * into v_role from app.roles r where r.code = p_role_code and r.kind = 'staff';
  if not found then
    raise exception 'unknown role' using errcode = '22023';
  end if;
  if not exists (select 1 from app.staff_users su where su.id = p_staff_user_id and su.status = 'active' and su.deleted_at is null) then
    raise exception 'unknown staff member' using errcode = '22023';
  end if;
  insert into app.membership_grants (tenant_id, target_staff_user_id, role_id, team_id, programme_ids, queue_stages, valid_to,
                                     second_approval_required, requested_by, status)
  values (app.tenant_id(), p_staff_user_id, v_role.id, p_team_id, coalesce(p_programme_ids, '{}'), coalesce(p_queue_stages, '{}'),
          p_valid_to, v_role.second_approval, app.uid(), case when v_role.second_approval then 'pending' else 'approved' end)
  returning id into v_grant;
  if v_role.second_approval then
    return jsonb_build_object('grant_id', v_grant, 'status', 'pending');
  end if;
  insert into app.memberships (id, tenant_id, staff_user_id, role_id, team_id, programme_ids, queue_stages, valid_to, created_by)
  values (v_mid, app.tenant_id(), p_staff_user_id, v_role.id, p_team_id, coalesce(p_programme_ids, '{}'), coalesce(p_queue_stages, '{}'), p_valid_to, app.uid());
  update app.membership_grants set status = 'applied', applied_membership_id = v_mid, decided_at = now(), updated_at = now() where id = v_grant;
  return jsonb_build_object('grant_id', v_grant, 'status', 'applied', 'membership_id', v_mid);
end
$$;

-- The second approver's decision. The table refuses an approver who is the requester or the person who
-- would receive the role; a request past its expiry or already decided is refused here.
create function api.decide_membership_grant(p_grant_id uuid, p_approve boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_grant app.membership_grants;
  v_mid uuid := gen_random_uuid();
begin
  if not app.can_wide('user.manage') then
    raise exception 'user.manage required' using errcode = '42501';
  end if;
  if not app.mfa_ok() then
    raise exception 'second factor required' using errcode = '42501';
  end if;
  select * into v_grant from app.membership_grants g where g.id = p_grant_id for update;
  if not found then
    raise exception 'unknown grant' using errcode = '22023';
  end if;
  if v_grant.status <> 'pending' then
    raise exception 'already decided' using errcode = '22023';
  end if;
  if v_grant.expires_at <= now() then
    raise exception 'expired' using errcode = '22023';
  end if;
  if not coalesce(p_approve, false) then
    update app.membership_grants set status = 'rejected', decided_at = now(), updated_at = now() where id = p_grant_id;
    return jsonb_build_object('grant_id', p_grant_id, 'status', 'rejected');
  end if;
  update app.membership_grants set status = 'approved', approved_by = app.uid(), decided_at = now(), updated_at = now() where id = p_grant_id;
  if v_grant.target_staff_user_id is null then
    -- An invitation: the membership is created when the person signs in.
    return jsonb_build_object('grant_id', p_grant_id, 'status', 'approved');
  end if;
  insert into app.memberships (id, tenant_id, staff_user_id, role_id, team_id, programme_ids, queue_stages, valid_to, created_by)
  values (v_mid, v_grant.tenant_id, v_grant.target_staff_user_id, v_grant.role_id, v_grant.team_id, v_grant.programme_ids, v_grant.queue_stages, v_grant.valid_to, app.uid());
  update app.membership_grants set status = 'applied', applied_membership_id = v_mid, updated_at = now() where id = p_grant_id;
  return jsonb_build_object('grant_id', p_grant_id, 'status', 'applied', 'membership_id', v_mid);
end
$$;

create function api.revoke_membership(p_membership_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_staff uuid;
  v_n integer;
begin
  if not app.can_wide('user.manage') then
    raise exception 'user.manage required' using errcode = '42501';
  end if;
  select m.staff_user_id into v_staff from app.memberships m where m.id = p_membership_id;
  if v_staff = app.uid() then
    raise exception 'no one changes their own access' using errcode = '42501';
  end if;
  update app.memberships set revoked_at = now(), updated_at = now() where id = p_membership_id and revoked_at is null;
  get diagnostics v_n = row_count;
  if v_n = 0 and not app.mfa_ok() then
    raise exception 'second factor required' using errcode = '42501';
  end if;
  return v_n > 0;
end
$$;

-- Someone leaves: marked left and soft-deleted (every identity helper stops recognising them), every
-- membership ended, open requests for them cancelled.
create function api.offboard_staff(p_staff_user_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n integer;
begin
  if not app.can_wide('user.manage') then
    raise exception 'user.manage required' using errcode = '42501';
  end if;
  if p_staff_user_id = app.uid() then
    raise exception 'no one changes their own access' using errcode = '42501';
  end if;
  if not app.mfa_ok() then
    raise exception 'second factor required' using errcode = '42501';
  end if;
  update app.staff_users set status = 'left', deleted_at = now(), updated_at = now() where id = p_staff_user_id and deleted_at is null;
  get diagnostics v_n = row_count;
  if v_n = 0 then
    return false;
  end if;
  update app.memberships set revoked_at = now(), updated_at = now() where staff_user_id = p_staff_user_id and revoked_at is null;
  update app.membership_grants set status = 'cancelled', decided_at = now(), updated_at = now()
    where target_staff_user_id = p_staff_user_id and status in ('pending', 'approved');
  return true;
end
$$;

create function api.list_membership_grants(p_limit integer default 100)
returns table (
  id uuid,
  target_staff_user_id uuid,
  target_email text,
  target_name text,
  role_code text,
  second_approval_required boolean,
  requested_by uuid,
  approved_by uuid,
  status text,
  expires_at timestamptz,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.can_wide('user.manage') then
    raise exception 'user.manage required' using errcode = '42501';
  end if;
  return query
    select g.id, g.target_staff_user_id,
           case when app.mfa_ok() then g.target_email else app.mask_email(g.target_email) end,
           g.target_name, r.code, g.second_approval_required, g.requested_by, g.approved_by, g.status, g.expires_at, g.created_at
    from app.membership_grants g
    join app.roles r on r.id = g.role_id
    order by g.created_at desc, g.id
    limit least(greatest(coalesce(p_limit, 100), 0), 500);
end
$$;

-- The claim, after the SSO sign-in. The caller holds a Supabase session but no staff record yet, so it
-- writes as the migration role. It trusts nothing but the signed token and the invitations an
-- administrator created, and refuses unless every one of these holds: the session came from Google or
-- Microsoft sign-in (not an emailed code), the provider verified the address (read from auth.identities, not from
-- the token's editable user_metadata), the address is at one of
-- the college's domains, and an unexpired, approved invitation names it that the caller neither
-- requested nor approved.
create function app.claim_staff_access_impl()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := app.uid();
  v_jwt jsonb := app.jwt();
  v_email text := lower(btrim(coalesce(v_jwt ->> 'email', '')));
  v_staff app.staff_users;
  v_grant app.membership_grants;
  v_mid uuid;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if coalesce(v_jwt -> 'app_metadata' ->> 'provider', '') not in ('google', 'azure')
     or not exists (select 1 from jsonb_array_elements(case when jsonb_typeof(v_jwt -> 'amr') = 'array' then v_jwt -> 'amr' else '[]'::jsonb end) a where a ->> 'method' = 'oauth') then
    raise exception 'sso_required' using errcode = '42501';
  end if;
  -- The provider's own statement, kept by GoTrue in auth.identities for this user and this provider, for this same
  -- address. The token's user_metadata.email_verified is not used: the user can edit user_metadata.
  if not exists (
    select 1 from auth.identities i
    where i.user_id = v_uid
      and i.provider = v_jwt -> 'app_metadata' ->> 'provider'
      and lower(btrim(coalesce(i.identity_data ->> 'email', ''))) = v_email
      and lower(coalesce(i.identity_data ->> 'email_verified', 'false')) = 'true'
  ) then
    raise exception 'email_not_verified' using errcode = '42501';
  end if;
  if not app.staff_email_domain_ok(v_email) then
    raise exception 'domain_not_allowed' using errcode = '42501';
  end if;

  select * into v_staff from app.staff_users su where su.id = v_uid;
  if found and (v_staff.deleted_at is not null or v_staff.status <> 'active') then
    raise exception 'access_closed' using errcode = '42501';
  end if;

  for v_grant in
    select g.* from app.membership_grants g
    join app.roles r on r.id = g.role_id
    where g.tenant_id = app.tenant_id()
      and g.target_email = v_email
      and g.status = 'approved'
      and g.expires_at > now()
      and (g.valid_to is null or g.valid_to > now())
      and g.requested_by <> v_uid
      and g.approved_by is distinct from v_uid
      and (g.second_approval_required or not r.second_approval)
      and (not r.second_approval or g.approved_by is not null)
    order by g.created_at, g.id
    for update of g
  loop
    if v_staff.id is null then
      insert into app.staff_users (id, tenant_id, name, work_email, status, created_by)
      values (v_uid, app.tenant_id(), coalesce(v_grant.target_name, nullif(v_jwt -> 'user_metadata' ->> 'full_name', ''), v_email), v_email, 'active', v_grant.requested_by)
      returning * into v_staff;
    end if;
    v_mid := gen_random_uuid();
    insert into app.memberships (id, tenant_id, staff_user_id, role_id, team_id, programme_ids, queue_stages, valid_to, created_by)
    values (v_mid, v_grant.tenant_id, v_uid, v_grant.role_id, v_grant.team_id, v_grant.programme_ids, v_grant.queue_stages, v_grant.valid_to, v_grant.requested_by);
    update app.membership_grants set status = 'applied', applied_membership_id = v_mid, target_staff_user_id = v_uid, updated_at = now() where id = v_grant.id;
  end loop;

  if v_staff.id is null then
    raise exception 'no_invitation' using errcode = '42501';
  end if;
  return jsonb_build_object('roles', coalesce((
    select jsonb_agg(distinct r.code order by r.code)
    from app.memberships m join app.roles r on r.id = m.role_id
    where m.staff_user_id = v_uid and m.revoked_at is null and m.valid_from <= now() and (m.valid_to is null or m.valid_to > now())
  ), '[]'::jsonb));
end
$$;

create function api.claim_staff_access()
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select app.claim_staff_access_impl()
$$;

-- Ownership and privileges. Helpers in app are reachable by app_owner only; the api functions by signed-in callers.
revoke all on function app.mask_email(text), app.staff_email_domain_ok(text), app.mfa_enrolled_ids(), app.claim_staff_access_impl() from public;
grant execute on function app.mask_email(text), app.staff_email_domain_ok(text), app.mfa_enrolled_ids(), app.claim_staff_access_impl() to app_owner;

alter function api.list_staff() owner to app_owner;
alter function api.staff_mfa_summary() owner to app_owner;
alter function api.invite_staff(text, text, text, uuid, uuid[], text[], timestamptz) owner to app_owner;
alter function api.grant_membership(uuid, text, uuid, uuid[], text[], timestamptz) owner to app_owner;
alter function api.decide_membership_grant(uuid, boolean) owner to app_owner;
alter function api.revoke_membership(uuid) owner to app_owner;
alter function api.offboard_staff(uuid) owner to app_owner;
alter function api.list_membership_grants(integer) owner to app_owner;
alter function api.claim_staff_access() owner to app_owner;

revoke all on function
  api.list_staff(), api.staff_mfa_summary(),
  api.invite_staff(text, text, text, uuid, uuid[], text[], timestamptz),
  api.grant_membership(uuid, text, uuid, uuid[], text[], timestamptz),
  api.decide_membership_grant(uuid, boolean), api.revoke_membership(uuid), api.offboard_staff(uuid),
  api.list_membership_grants(integer), api.claim_staff_access()
  from public;
grant execute on function
  api.list_staff(), api.staff_mfa_summary(),
  api.invite_staff(text, text, text, uuid, uuid[], text[], timestamptz),
  api.grant_membership(uuid, text, uuid, uuid[], text[], timestamptz),
  api.decide_membership_grant(uuid, boolean), api.revoke_membership(uuid), api.offboard_staff(uuid),
  api.list_membership_grants(integer), api.claim_staff_access()
  to authenticated;
