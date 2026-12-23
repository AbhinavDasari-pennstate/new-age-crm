-- R2-M5: the scrutiny and merit roles are given programme by programme.
-- Each function below is its latest definition with that change; owners and grants stay where the signature does.

-- ---- roles -----------------------------------------------------------------------------------------------------------

-- The queue of a new role. A scrutiny officer (SCR) and a merit and offers officer (MOF) need at least one programme, each
-- a live one of this college, and the database sets their queue whatever the caller sends: scrutiny holds two application
-- statuses, never a lead stage; merit has none (scope G). Every other role is as the caller says.
create function app.staff_queue(p_role_code text, p_programme_ids uuid[], p_queue_stages text[])
returns text[]
language plpgsql
stable
set search_path = ''
as $$
begin
  if p_role_code not in ('SCR', 'MOF') then
    return coalesce(p_queue_stages, '{}');
  end if;
  if coalesce(cardinality(p_programme_ids), 0) = 0
     or exists (
       select 1 from unnest(p_programme_ids) x(id)
       where not exists (select 1 from app.programmes p where p.id = x.id and p.tenant_id = app.tenant_id() and p.deleted_at is null)) then
    raise exception 'programmes required' using errcode = '22023';
  end if;
  return case when p_role_code = 'SCR' then array['fee_paid', 'under_scrutiny'] else '{}'::text[] end;
end
$$;

-- The programmes of a role, for the Users and Roles page. A removed one is still named: the role still holds it.
create function app.programme_names(p_ids uuid[])
returns jsonb
language sql
stable
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name) order by p.name, p.id), '[]'::jsonb)
  from app.programmes p where p.id = any (p_ids)
$$;

revoke all on function app.staff_queue(text, uuid[], text[]), app.programme_names(uuid[]) from public;
grant execute on function app.staff_queue(text, uuid[], text[]), app.programme_names(uuid[]) to app_owner;

create or replace function api.invite_staff(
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
  v_stages text[];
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
  v_stages := app.staff_queue(v_role.code, p_programme_ids, p_queue_stages);
  v_status := case when v_role.second_approval then 'pending' else 'approved' end;
  insert into app.membership_grants (tenant_id, target_email, target_name, role_id, team_id, programme_ids, queue_stages, valid_to,
                                     second_approval_required, requested_by, status)
  values (app.tenant_id(), v_email, nullif(btrim(p_name), ''), v_role.id, p_team_id, coalesce(p_programme_ids, '{}'), v_stages,
          p_valid_to, v_role.second_approval, app.uid(), v_status)
  returning id into v_id;
  return jsonb_build_object('grant_id', v_id, 'status', v_status, 'second_approval_required', v_role.second_approval);
end
$$;
create or replace function api.grant_membership(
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
  v_stages text[];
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
  v_stages := app.staff_queue(v_role.code, p_programme_ids, p_queue_stages);
  insert into app.membership_grants (tenant_id, target_staff_user_id, role_id, team_id, programme_ids, queue_stages, valid_to,
                                     second_approval_required, requested_by, status)
  values (app.tenant_id(), p_staff_user_id, v_role.id, p_team_id, coalesce(p_programme_ids, '{}'), v_stages,
          p_valid_to, v_role.second_approval, app.uid(), case when v_role.second_approval then 'pending' else 'approved' end)
  returning id into v_grant;
  if v_role.second_approval then
    return jsonb_build_object('grant_id', v_grant, 'status', 'pending');
  end if;
  insert into app.memberships (id, tenant_id, staff_user_id, role_id, team_id, programme_ids, queue_stages, valid_to, created_by)
  values (v_mid, app.tenant_id(), p_staff_user_id, v_role.id, p_team_id, coalesce(p_programme_ids, '{}'), v_stages, p_valid_to, app.uid());
  update app.membership_grants set status = 'applied', applied_membership_id = v_mid, decided_at = now(), updated_at = now() where id = v_grant;
  return jsonb_build_object('grant_id', v_grant, 'status', 'applied', 'membership_id', v_mid);
end
$$;
create or replace function api.list_staff()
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
             select jsonb_agg(jsonb_build_object('membership_id', m.id, 'role', r.code, 'team_id', m.team_id, 'valid_to', m.valid_to, 'programmes', app.programme_names(m.programme_ids)) order by r.code, m.id)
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
drop function api.list_membership_grants(integer);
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
  created_at timestamptz,
  programmes jsonb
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
           g.target_name, r.code, g.second_approval_required, g.requested_by, g.approved_by, g.status, g.expires_at, g.created_at,
           app.programme_names(g.programme_ids)
    from app.membership_grants g
    join app.roles r on r.id = g.role_id
    order by g.created_at desc, g.id
    limit least(greatest(coalesce(p_limit, 100), 0), 500);
end
$$;
alter function api.list_membership_grants(integer) owner to app_owner;
revoke all on function api.list_membership_grants(integer) from public;
grant execute on function api.list_membership_grants(integer) to authenticated;

-- Scrutiny roles written by hand until now: every one that can still be used gets the two statuses, and so does an open
-- request, which becomes a role when it is approved or claimed.
update app.memberships m set queue_stages = array['fee_paid', 'under_scrutiny'], updated_at = now()
from app.roles r
where r.id = m.role_id and r.code = 'SCR' and m.revoked_at is null and (m.valid_to is null or m.valid_to > now());
update app.membership_grants g set queue_stages = array['fee_paid', 'under_scrutiny'], updated_at = now()
from app.roles r
where r.id = g.role_id and r.code = 'SCR' and g.status in ('pending', 'approved');
